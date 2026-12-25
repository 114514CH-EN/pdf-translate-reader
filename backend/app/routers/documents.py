"""Document upload / list / delete + extraction pipeline entry."""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import shutil
from pathlib import Path

import pymupdf as fitz
from fastapi import APIRouter, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

from ..config import UPLOAD_DIR
from ..db import get_db, rows_to_dicts
from ..services import carry, ocr, scan, scan_job, translate_worker
from ..services.convert import OFFICE_EXT, SIMPLE, SLIDE_EXT, ConvertError, office_to_pdf
from ..services.courses import guess_week
from ..services.extract import EXTRACT_VER, extract_page, restore_placeholders
from ..services.page_store import insert_blocks, mark_references
from ..services.prompts import TARGET_NAMES
from ..services.glossary_scope import FOR_DOC
from ..services.sentence_split import close_sentences, join_units, sentence_units
from ..services.settings_store import load_settings

router = APIRouter(prefix="/api/documents", tags=["documents"])

ALLOWED_EXT = {".pdf"} | OFFICE_EXT


def _doc_dir(doc_id: int) -> Path:
    return UPLOAD_DIR / str(doc_id)


@router.get("")
def list_documents():
    with get_db() as db:
        rows = db.execute(
            "SELECT d.id, d.title, d.page_count, d.source_lang, d.target_lang, d.domain_guess, d.status,"
            " d.created_at, d.updated_at, d.last_opened_at, d.last_page, d.course_id, d.week,"
            " (d.paper_json IS NOT NULL) AS is_paper,"
            # how far the translation has got (the library cards show it)
            " (SELECT COUNT(*) FROM blocks b WHERE b.doc_id=d.id AND b.type NOT IN ('image','formula')"
            "   AND trim(b.text)!='') AS blocks_total,"
            " (SELECT COUNT(*) FROM blocks b JOIN translations t ON t.block_id=b.id AND t.lang=d.target_lang"
            "   WHERE b.doc_id=d.id AND b.type NOT IN ('image','formula') AND trim(b.text)!='' AND t.text!='')"
            "   AS blocks_done"
            " FROM documents d ORDER BY d.last_opened_at DESC, d.id DESC"
        ).fetchall()
    return rows_to_dicts(rows)


def _same_file(digest: str) -> int | None:
    """The document made from this very file, if there is one (older documents get their
    fingerprint here: from the Word file or slides they came from, else from the PDF)."""
    with get_db() as db:
        for r in db.execute("SELECT id FROM documents WHERE file_hash IS NULL AND status='ready'").fetchall():
            d = _doc_dir(r["id"])
            src = next((p for p in d.glob("source.*")), d / "original.pdf")
            if src.is_file():
                db.execute("UPDATE documents SET file_hash=? WHERE id=?", (hashlib.sha256(src.read_bytes()).hexdigest(), r["id"]))
        row = db.execute("SELECT id FROM documents WHERE file_hash=? ORDER BY id LIMIT 1", (digest,)).fetchone()
    return row["id"] if row else None


@router.post("")
async def upload_document(file: UploadFile, course_id: int | None = Form(None), path: str = Form(""),
                          dedupe: bool = Form(False)):
    """``course_id``: the course it goes into, ``path``: the file's place in a dropped folder (the
    week is read from it), ``dedupe``: a file that is already here is only put into the course."""
    name = file.filename or "untitled.pdf"
    ext = Path(name).suffix.lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(400, "仅支持 PDF、Word 和 PPT 文件（.pdf .docx .doc .rtf .odt .pptx .ppt .odp）")

    title = Path(name).stem
    data = await file.read()
    if not data:
        raise HTTPException(400, "空文件")
    digest = hashlib.sha256(data).hexdigest()
    week = guess_week(f"{path}/{title}") if course_id is not None else None
    if course_id is not None:
        with get_db() as db:
            if db.execute("SELECT 1 FROM courses WHERE id=?", (course_id,)).fetchone() is None:
                raise HTTPException(404, "课程不存在")
    if dedupe:
        known = await run_in_threadpool(_same_file, digest)
        if known is not None:
            if course_id is not None:
                with get_db() as db:
                    db.execute("UPDATE documents SET course_id=?, week=COALESCE(?, week) WHERE id=?", (course_id, week, known))
            return {"doc_id": known, "warning": None, "converted_by": None, "existing": True}
    source = None  # a Word file or slides: kept next to the PDF made from it
    converted_by = None
    if ext in OFFICE_EXT:
        source = data
        try:
            data, converted_by = await run_in_threadpool(office_to_pdf, data, ext, UPLOAD_DIR / "_convert")
        except ConvertError as e:
            raise HTTPException(400, str(e)) from e
    result = await ingest_pdf(data, title, source=source, source_ext=ext)
    with get_db() as db:
        db.execute("UPDATE documents SET file_hash=?, course_id=?, week=? WHERE id=?", (digest, course_id, week, result["doc_id"]))
        if dedupe:  # one of many: it is on the shelf, but nobody has opened it yet
            db.execute("UPDATE documents SET last_opened_at=NULL WHERE id=?", (result["doc_id"],))
    if result.get("warning") is None and converted_by == SIMPLE:
        result["warning"] = (
            "电脑上没找到 PowerPoint、WPS 或 LibreOffice，这份 PPT 用的是内置的简易转换："
            "文字、图片和表格在原位，图表、SmartArt 和部分样式会丢失。装上其中任意一个后重新导入，效果会好很多。"
            if ext in SLIDE_EXT else
            "电脑上没找到 Microsoft Word、WPS 或 LibreOffice，这份 Word 文档用的是内置的简易转换："
            "表格、列表和部分排版可能会丢失。装上其中任意一个后重新导入，效果会好很多。"
        )
    result["converted_by"] = converted_by
    result["existing"] = False
    return result


def clean_title(v) -> str:
    return "".join(ch for ch in str(v or "").strip() if ch not in '\\/:*?"<>|' and ch >= " ")[:120].strip()


def _new_lang() -> str:
    """What a new document is translated into (设置 → 翻译)."""
    lang = load_settings().get("target_lang")
    return lang if lang in TARGET_NAMES else "zh"


async def ingest_pdf(data: bytes, title: str, source: bytes | None = None, source_ext: str = "",
                     paper: dict | None = None) -> dict:
    """A PDF's bytes in, a document out (or an HTTPException saying why not). ``source``: the
    Word file it was made from; ``paper``: what is known about it as a paper."""
    try:
        probe = fitz.open(stream=data, filetype="pdf")
    except Exception as e:
        raise HTTPException(400, "无法打开这个文件：它不是有效的 PDF，或文件已损坏") from e
    try:
        if probe.needs_pass and not probe.authenticate(""):
            raise HTTPException(400, "这个 PDF 设置了打开密码，请先用 PDF 阅读器去除密码后再上传")
        if probe.page_count == 0:
            raise HTTPException(400, "这个 PDF 没有页面")
    finally:
        probe.close()

    with get_db() as db:
        cur = db.execute(
            "INSERT INTO documents (title, file_path, status, paper_json, target_lang) VALUES (?, ?, ?, ?, ?)",
            (title, "", "extracting", json.dumps(paper, ensure_ascii=False) if paper else None, _new_lang()),
        )
        doc_id = cur.lastrowid

    doc_dir = _doc_dir(doc_id)
    doc_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = doc_dir / "original.pdf"
    pdf_path.write_bytes(data)
    if source is not None:
        (doc_dir / f"source{source_ext}").write_bytes(source)

    try:
        # parsing is CPU-bound: keep it off the event loop so the app stays responsive
        await run_in_threadpool(_extract_document, doc_id, pdf_path)
    except Exception as e:
        with get_db() as db:
            db.execute("DELETE FROM documents WHERE id=?", (doc_id,))
        shutil.rmtree(doc_dir, ignore_errors=True)
        if isinstance(e, (fitz.FileDataError, fitz.EmptyFileError)) or "open" in type(e).__name__.lower():
            raise HTTPException(400, "无法打开这个文件：它不是有效的 PDF，或文件已损坏") from e
        raise HTTPException(500, f"PDF 解析失败: {e}") from e

    with get_db() as db:
        db.execute(
            "UPDATE documents SET file_path=?, status='ready', updated_at=datetime('now'),"
            " last_opened_at=datetime('now') WHERE id=?",
            (str(pdf_path), doc_id),
        )
    with get_db() as db:
        n_text = db.execute(
            "SELECT COUNT(*) FROM blocks WHERE doc_id=? AND type!='image' AND trim(text)!=''", (doc_id,)
        ).fetchone()[0]
    scans = await run_in_threadpool(scan.scanned_pages, pdf_path)
    warning = None
    if scans:
        scan_job.look(doc_id, scans, ocr.available())
    if (scans and not ocr.available()) or (n_text == 0 and not scans):
        warning = (
            "这份 PDF 是扫描的图片，而这个安装里没有文字识别模型，所以只能看、不能翻译。"
            if scans else "这份 PDF 里没有找到文字，所以没有可以翻译的内容。"
        )
    return {"doc_id": doc_id, "warning": warning, "scanned": len(scans) if ocr.available() else 0}


PAPER = {"a4": (595.0, 842.0), "letter": (612.0, 792.0), "a4-landscape": (842.0, 595.0)}


@router.post("/blank")
async def create_blank_document(payload: dict | None = None):
    """从零开始: a document of empty pages, to be written in edit mode (text boxes, formulas)."""
    payload = payload or {}
    title = clean_title(payload.get("title")) or "未命名文档"
    w, h = PAPER.get(str(payload.get("paper") or "a4").lower(), PAPER["a4"])
    try:
        n = min(50, max(1, int(payload.get("pages") or 1)))
    except (TypeError, ValueError):
        n = 1
    pdf = fitz.open()
    for _ in range(n):
        pdf.new_page(width=w, height=h)
    data = pdf.tobytes()
    pdf.close()
    with get_db() as db:
        doc_id = db.execute("INSERT INTO documents (title, file_path, status, target_lang) VALUES (?, ?, ?, ?)", (title, "", "extracting", _new_lang())).lastrowid
    doc_dir = _doc_dir(doc_id)
    doc_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = doc_dir / "original.pdf"
    pdf_path.write_bytes(data)
    await run_in_threadpool(_extract_document, doc_id, pdf_path)
    with get_db() as db:
        db.execute(
            "UPDATE documents SET file_path=?, status='ready', updated_at=datetime('now'), last_opened_at=datetime('now') WHERE id=?",
            (str(pdf_path), doc_id),
        )
    return {"doc_id": doc_id}


@router.post("/{doc_id}/pages")
def add_blank_page(doc_id: int):
    """One more empty page at the end (same size as the last one)."""
    with get_db() as db:
        row = db.execute("SELECT file_path, page_count FROM documents WHERE id=?", (doc_id,)).fetchone()
        last = db.execute("SELECT width, height FROM pages WHERE doc_id=? ORDER BY page_no DESC LIMIT 1", (doc_id,)).fetchone()
    if row is None or not row["file_path"] or not Path(row["file_path"]).exists():
        raise HTTPException(404, "文档不存在")
    _not_while_reading(doc_id)
    if (row["page_count"] or 0) >= 500:
        raise HTTPException(400, "页数太多了")
    path = Path(row["file_path"])
    w, h = (last["width"], last["height"]) if last else PAPER["a4"]
    pdf = fitz.open(path)
    try:
        pdf.new_page(width=w, height=h)
        n = pdf.page_count
        tmp = path.with_suffix(".tmp.pdf")
        pdf.save(tmp, garbage=0, deflate=True)
    finally:
        pdf.close()
    tmp.replace(path)
    with get_db() as db:
        db.execute(
            "INSERT INTO pages (doc_id, page_no, width, height, extract_json, status) VALUES (?, ?, ?, ?, ?, 'done')",
            (doc_id, n, w, h, json.dumps({"width": w, "height": h, "blocks": [], "images": []})),
        )
        db.execute("UPDATE documents SET page_count=?, updated_at=datetime('now') WHERE id=?", (n, doc_id))
    return {"page_no": n, "page_count": n}


@router.post("/{doc_id}/pages/{page_no}/blocks")
def add_text_block(doc_id: int, page_no: int, payload: dict):
    """A text box of the reader's own. It is kept like an edit of the original ("__src__"),
    so it shows on the original side, can be moved / restyled / translated like any block,
    and is written into the exported PDFs."""
    import uuid

    text = str(payload.get("text") or "").strip()[:4000]
    if not text:
        raise HTTPException(400, "text 必填")
    try:
        x0, y0, x1, y1 = (round(float(v), 2) for v in payload["bbox"])
        size = min(72.0, max(6.0, float(payload.get("size") or 12)))
    except (KeyError, TypeError, ValueError) as e:
        raise HTTPException(400, "bbox 无效") from e
    with get_db() as db:
        pg = db.execute("SELECT id, width, height FROM pages WHERE doc_id=? AND page_no=?", (doc_id, page_no)).fetchone()
        if pg is None:
            raise HTTPException(404, "页面不存在")
        x0, x1 = max(0.0, min(x0, x1)), min(float(pg["width"]), max(x0, x1))
        y0, y1 = max(0.0, min(y0, y1)), min(float(pg["height"]), max(y0, y1))
        if x1 - x0 < 8 or y1 - y0 < 8:
            raise HTTPException(400, "文本框太小")
        nxt = db.execute("SELECT COALESCE(MAX(order_idx), -1) + 1 FROM blocks WHERE page_id=?", (pg["id"],)).fetchone()[0]
        style = {"size": size, "font": "helv", "bold": False, "italic": False, "color": 0, "align": "left"}
        block_id = db.execute(
            "INSERT INTO blocks (doc_id, page_id, page_no, order_idx, type, level, bbox_json, style_json, meta_json,"
            " text, font_size, bold, list_marker, stable_key) VALUES (?,?,?,?, 'paragraph', 0, ?,?,?,?,?, 0, NULL, ?)",
            (doc_id, pg["id"], page_no, nxt, json.dumps([x0, y0, x1, y1]), json.dumps(style),
             json.dumps({"user": True, "ph": text}, ensure_ascii=False), text, size, f"user-{uuid.uuid4().hex[:12]}"),
        ).lastrowid
        db.execute("INSERT INTO translations (block_id, lang, text, edited) VALUES (?, '__src__', ?, 1)", (block_id, text))
    return {"block_id": block_id}


def _own_block(db, doc_id: int, page_no: int, bbox, meta: dict, min_side: float = 4.0) -> int:
    """A picture or a line the reader put on a page: an image block that is not in the PDF."""
    import uuid

    try:
        x0, y0, x1, y1 = (round(float(v), 2) for v in bbox)
    except (TypeError, ValueError) as e:
        raise HTTPException(400, "bbox 无效") from e
    pg = db.execute("SELECT id, width, height FROM pages WHERE doc_id=? AND page_no=?", (doc_id, page_no)).fetchone()
    if pg is None:
        raise HTTPException(404, "页面不存在")
    x0, x1 = max(0.0, min(x0, x1)), min(float(pg["width"]), max(x0, x1))
    y0, y1 = max(0.0, min(y0, y1)), min(float(pg["height"]), max(y0, y1))
    if x1 - x0 < min_side or y1 - y0 < min_side:
        raise HTTPException(400, "太小了")
    nxt = db.execute("SELECT COALESCE(MAX(order_idx), -1) + 1 FROM blocks WHERE page_id=?", (pg["id"],)).fetchone()[0]
    return db.execute(
        "INSERT INTO blocks (doc_id, page_id, page_no, order_idx, type, level, bbox_json, style_json, meta_json,"
        " text, font_size, bold, list_marker, stable_key) VALUES (?,?,?,?, 'image', 0, ?, '{}', ?, '', NULL, 0, NULL, ?)",
        (doc_id, pg["id"], page_no, nxt, json.dumps([x0, y0, x1, y1]), json.dumps({**meta, "user": True}),
         f"user-{uuid.uuid4().hex[:12]}"),
    ).lastrowid


@router.post("/{doc_id}/pages/{page_no}/images")
async def add_picture(doc_id: int, page_no: int, file: UploadFile, bbox: str = Form(...)):
    """插入图片: the picture is stored as PNG next to the document's own images."""
    import uuid

    data = await file.read()
    if not data or len(data) > 20_000_000:
        raise HTTPException(400, "图片为空或太大（上限 20 MB）")
    try:
        pix = fitz.Pixmap(data)
        if pix.width < 1 or pix.height < 1:
            raise ValueError("empty")
        if pix.colorspace is not None and pix.colorspace.n > 3:  # CMYK → RGB
            pix = fitz.Pixmap(fitz.csRGB, pix)
        while max(pix.width, pix.height) > 3000:
            pix.shrink(1)
        png = pix.tobytes("png")
        w, h = pix.width, pix.height
    except Exception as e:
        raise HTTPException(400, "这个文件不是能识别的图片（支持 PNG、JPG、BMP、GIF 等）") from e
    name = f"user_{uuid.uuid4().hex[:12]}.png"
    img_dir = _doc_dir(doc_id) / "images"
    try:
        box = json.loads(bbox)
    except ValueError as e:
        raise HTTPException(400, "bbox 无效") from e
    with get_db() as db:
        block_id = _own_block(db, doc_id, page_no, box, {"file": name, "width": w, "height": h}, min_side=8)
    img_dir.mkdir(parents=True, exist_ok=True)
    (img_dir / name).write_bytes(png)
    return {"block_id": block_id, "file": name}


@router.post("/{doc_id}/pages/{page_no}/shapes")
def add_shape(doc_id: int, page_no: int, payload: dict):
    """画形状: line / arrow / rect / ellipse.
    A line or an arrow lies in its box along ``dir``: h / v, or d1 (top-left → bottom-right) /
    d2 (bottom-left → top-right); ``rev`` turns it round (an arrow points at its end)."""
    kind = payload.get("kind") if payload.get("kind") in ("line", "arrow", "rect", "ellipse") else "line"
    direction = payload.get("dir") if payload.get("dir") in ("h", "v", "d1", "d2") else "h"
    try:
        width = min(12.0, max(0.25, float(payload.get("width") or 1.5)))
    except (TypeError, ValueError):
        width = 1.5
    with get_db() as db:
        meta = {"shape": kind, "width": width}
        if kind in ("line", "arrow"):
            meta.update({"dir": direction, "rev": bool(payload.get("rev"))})
        block_id = _own_block(db, doc_id, page_no, payload.get("bbox"), meta)
    return {"block_id": block_id}


def _renumber(db, doc_id: int, order: list[int]) -> None:
    """Pages now stand in ``order`` (old page numbers, in their new sequence)."""
    new_of = {old: i + 1 for i, old in enumerate(order)}
    # through negative numbers: (doc_id, page_no) is unique, two pages may not share a number even for a moment
    db.execute("UPDATE pages SET page_no=-page_no WHERE doc_id=?", (doc_id,))
    for old, new in new_of.items():
        db.execute("UPDATE pages SET page_no=? WHERE doc_id=? AND page_no=?", (new, doc_id, -old))
    for table in ("blocks", "notes", "highlights", "cards"):
        db.execute(f"UPDATE {table} SET page_no=-page_no WHERE doc_id=? AND page_no IS NOT NULL", (doc_id,))
        for old, new in new_of.items():
            db.execute(f"UPDATE {table} SET page_no=? WHERE doc_id=? AND page_no=?", (new, doc_id, -old))
    db.execute("UPDATE documents SET page_count=?, last_page=MIN(COALESCE(last_page, 1), ?), updated_at=datetime('now') WHERE id=?",
               (len(order), max(1, len(order)), doc_id))


def _not_while_reading(doc_id: int) -> None:
    if scan_job.busy(doc_id):
        raise HTTPException(409, "正在识别扫描页，等它完成（或先停止识别）再增删、移动页面")


def _rewrite_pages(doc_id: int, order: list[int], drop: int | None = None) -> None:
    """Write the PDF with its pages in ``order`` and move every record that names a page."""
    _not_while_reading(doc_id)
    with get_db() as db:
        row = db.execute("SELECT file_path FROM documents WHERE id=?", (doc_id,)).fetchone()
    path = Path(row["file_path"])
    pdf = fitz.open(path)
    try:
        pdf.select([n - 1 for n in order])
        tmp = path.with_suffix(".tmp.pdf")
        pdf.save(tmp, garbage=3, deflate=True)
    finally:
        pdf.close()
    tmp.replace(path)
    with get_db() as db:
        if drop is not None:
            db.execute("DELETE FROM notes WHERE doc_id=? AND page_no=?", (doc_id, drop))
            db.execute("DELETE FROM highlights WHERE doc_id=? AND page_no=?", (doc_id, drop))
            db.execute("UPDATE cards SET page_no=NULL WHERE doc_id=? AND page_no=?", (doc_id, drop))
            db.execute("DELETE FROM pages WHERE doc_id=? AND page_no=?", (doc_id, drop))  # its blocks go with it
        _renumber(db, doc_id, order)
    # everything cached per page number is stale now
    shutil.rmtree(_doc_dir(doc_id) / "assets", ignore_errors=True)
    shutil.rmtree(_doc_dir(doc_id) / "imgtr", ignore_errors=True)
    scan.renumber(_doc_dir(doc_id), order)


@router.delete("/{doc_id}/pages/{page_no}")
def delete_page(doc_id: int, page_no: int):
    """删除页面 (with everything on it). The last remaining page cannot be deleted."""
    with get_db() as db:
        nums = [r["page_no"] for r in db.execute("SELECT page_no FROM pages WHERE doc_id=? ORDER BY page_no", (doc_id,))]
    if page_no not in nums:
        raise HTTPException(404, "页面不存在")
    if len(nums) <= 1:
        raise HTTPException(400, "只剩一页了，不能再删")
    _rewrite_pages(doc_id, [n for n in nums if n != page_no], drop=page_no)
    return {"page_count": len(nums) - 1}


@router.post("/{doc_id}/pages/{page_no}/move")
def move_page(doc_id: int, page_no: int, payload: dict):
    """调整页序: the page goes to position ``to`` (1-based)."""
    with get_db() as db:
        nums = [r["page_no"] for r in db.execute("SELECT page_no FROM pages WHERE doc_id=? ORDER BY page_no", (doc_id,))]
    try:
        to = int(payload.get("to"))
    except (TypeError, ValueError) as e:
        raise HTTPException(400, "to 无效") from e
    if page_no not in nums or not 1 <= to <= len(nums):
        raise HTTPException(404, "页面不存在")
    if to != page_no:
        order = [n for n in nums if n != page_no]
        order.insert(to - 1, page_no)
        _rewrite_pages(doc_id, order)
    return {"page_no": to, "page_count": len(nums)}


def _extract_document(doc_id: int, pdf_path: Path, db=None) -> None:
    if db is None:
        with get_db() as conn:
            _extract_document(doc_id, pdf_path, conn)
        return
    img_dir = _doc_dir(doc_id) / "images"
    shutil.rmtree(_doc_dir(doc_id) / "assets", ignore_errors=True)  # cached page meta depends on blocks
    can_read = ocr.available()
    doc = fitz.open(pdf_path)
    try:
        db.execute("DELETE FROM pages WHERE doc_id=?", (doc_id,))
        for page_no in range(doc.page_count):
            page = doc.load_page(page_no)
            read = scan.info(_doc_dir(doc_id), page_no + 1)
            if read:
                payload = {**scan.payload(read), "ver": EXTRACT_VER, "width": round(page.rect.width, 2), "height": round(page.rect.height, 2)}
            elif can_read and not scan.was_read(_doc_dir(doc_id), page_no + 1) and scan.is_scan(page):
                payload = {**scan.blank_payload(page), "ver": EXTRACT_VER}  # its text comes later (scan_job)
            else:
                payload = extract_page(page, img_dir)
            cur = db.execute(
                "INSERT INTO pages (doc_id, page_no, width, height, extract_json, status)"
                " VALUES (?, ?, ?, ?, ?, 'done')",
                (
                    doc_id,
                    page_no + 1,
                    payload["width"],
                    payload["height"],
                    json.dumps(payload, ensure_ascii=False),
                ),
            )
            page_id = cur.lastrowid
            insert_blocks(db, doc_id, page_id, page_no + 1, payload)
        mark_references(db, doc_id)
        db.execute(
            "UPDATE documents SET page_count=?, updated_at=datetime('now') WHERE id=?",
            (doc.page_count, doc_id),
        )
    finally:
        doc.close()


def _norm(text: str) -> str:
    from ..services.extract import _MATH_DUP

    return " ".join(_MATH_DUP.sub(r"\1", text or "").translate(carry._SUBS).split()).lower()


def reextract_document(doc_id: int) -> int:
    with scan_job.WRITE:  # not while scanned pages are being put in
        return _reextract_document(doc_id)


def _reextract_document(doc_id: int) -> int:
    """Re-run extraction for an existing document, keeping translations & notes.

    Translations / notes are carried over to the new block with the same page,
    type and (whitespace-normalised) source text. Returns #translations kept.
    """
    with get_db() as db:
        row = db.execute("SELECT file_path FROM documents WHERE id=?", (doc_id,)).fetchone()
        if row is None or not row["file_path"] or not Path(row["file_path"]).exists():
            return 0
        old_rows = db.execute(
            "SELECT id, page_no, type, text FROM blocks WHERE doc_id=? ORDER BY page_no, order_idx", (doc_id,)
        ).fetchall()
        old_blocks = {r["id"]: (r["page_no"], r["type"], _norm(r["text"])) for r in old_rows}
        old_trans = db.execute(
            "SELECT t.* FROM translations t JOIN blocks b ON b.id=t.block_id WHERE b.doc_id=?", (doc_id,)
        ).fetchall()
        old_notes = db.execute(
            "SELECT id, block_id FROM notes WHERE doc_id=? AND block_id IS NOT NULL", (doc_id,)
        ).fetchall()
        old_pairs: dict[int, list[tuple[str, str, int]]] = {}
        for r in db.execute(
            "SELECT s.block_id, s.src_text, s.tgt_text, s.edited FROM sentences s JOIN blocks b ON b.id=s.block_id"
            " WHERE b.doc_id=? ORDER BY s.block_id, s.idx", (doc_id,)
        ):
            old_pairs.setdefault(r["block_id"], []).append((r["src_text"], r["tgt_text"], r["edited"]))
        lang = db.execute("SELECT target_lang FROM documents WHERE id=?", (doc_id,)).fetchone()[0] or "zh"
        old_runs = _page_runs(db, doc_id)
        # text boxes the reader added themselves are not in the PDF: carry them across
        own = [dict(r) for r in db.execute("SELECT * FROM blocks WHERE doc_id=? AND meta_json LIKE '%\"user\"%'", (doc_id,))]

        _extract_document(doc_id, Path(row["file_path"]), db)
        for b in own:
            pg = db.execute("SELECT id FROM pages WHERE doc_id=? AND page_no=?", (doc_id, b["page_no"])).fetchone()
            if pg is None:
                continue
            nxt = db.execute("SELECT COALESCE(MAX(order_idx), -1) + 1 FROM blocks WHERE page_id=?", (pg["id"],)).fetchone()[0]
            db.execute(
                "INSERT INTO blocks (doc_id, page_id, page_no, order_idx, type, level, bbox_json, style_json, meta_json,"
                " text, font_size, bold, list_marker, stable_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (doc_id, pg["id"], b["page_no"], nxt, b["type"], b["level"], b["bbox_json"], b["style_json"], b["meta_json"],
                 b["text"], b["font_size"], b["bold"], b["list_marker"], b["stable_key"]),
            )

        new_ids: dict[tuple, list[int]] = {}
        for r in db.execute("SELECT id, page_no, type, text FROM blocks WHERE doc_id=? ORDER BY page_no, order_idx", (doc_id,)):
            new_ids.setdefault((r["page_no"], r["type"], _norm(r["text"])), []).append(r["id"])
        remap: dict[int, int] = {}
        used: dict[tuple, int] = {}
        for old_id, key in old_blocks.items():
            cands = new_ids.get(key)
            if cands:
                i = used.get(key, 0)
                remap[old_id] = cands[min(i, len(cands) - 1)]
                used[key] = i + 1
        # same text whose kind changed between running text types
        # ("o for example …" was a paragraph, is now a list item)
        prose = ("paragraph", "list", "heading")
        taken = set(remap.values())
        loose: dict[tuple, list[int]] = {}
        for (pg, typ, txt), ids in new_ids.items():
            if typ in prose:
                loose.setdefault((pg, txt), []).extend(i for i in ids if i not in taken)
        for old_id, (pg, typ, txt) in old_blocks.items():
            if old_id in remap or typ not in prose:
                continue
            free = loose.get((pg, txt))
            if free:
                remap[old_id] = free.pop(0)
        kept = 0
        remap_notes: dict[int, int] = {}
        # blocks that are several now: paragraphs told apart, a heading ⇥ "[20 marks]", a formula
        # line and the text around it. Their translation is taken apart the same way.
        new_runs = _page_runs(db, doc_id)
        # block and language → {new block: (text, sentence pairs or None, certain)}
        split_assign: dict[tuple[int, str], dict[int, tuple[str, list | None, bool]]] = {}
        new_rows = db.execute(
            "SELECT id, page_no, type, text, bbox_json, meta_json FROM blocks WHERE doc_id=?", (doc_id,)
        ).fetchall()
        mapped_new = set(remap.values())
        by_page_new: dict[int, list] = {}
        for r in new_rows:
            if r["id"] not in mapped_new:
                bb = json.loads(r["bbox_json"] or "[0,0,0,0]")
                by_page_new.setdefault(r["page_no"], []).append((round(bb[1] / 4), bb[0], r))
        for lst in by_page_new.values():
            lst.sort(key=lambda x: (x[0], x[1]))
        compact = carry.compact

        def with_ph(r) -> str:
            return json.loads(r["meta_json"] or "{}").get("ph") or r["text"]

        for t in old_trans:
            if t["block_id"] in remap:
                continue
            page_no, _typ, old_norm = old_blocks.get(t["block_id"], (None, None, ""))
            cands = [x[2] for x in by_page_new.get(page_no, [])]
            group = _pieces(cands, compact(old_norm))
            if not group:
                continue
            texts = [g for g in group if g["type"] != "formula"]
            if not texts:
                continue
            remap_notes[t["block_id"]] = texts[0]["id"]
            lines = [ln for ln in t["text"].split("\n") if ln.strip()]
            for g in group:  # a formula that stood on a line of its own
                if g["type"] == "formula" and lines and compact(lines[0]) == compact(g["text"]):
                    lines.pop(0)
            out: dict[int, tuple[str, list | None, bool]] = {}
            pairs = old_pairs.get(t["block_id"]) if t["lang"] == lang else None
            if len(texts) == 1:
                out = {texts[0]["id"]: ("\n".join(lines).strip(), None, True)}
            elif pairs:
                cut = carry.by_pairs([with_old_ids(with_ph(g), old_runs, new_runs, page_no) for g in texts],
                                     [(a, b) for a, b, _ in pairs])
                if cut:
                    for g, mine in zip(texts, cut):
                        segs = [seg for seg, _ in sentence_units(with_ph(g))]
                        segs = segs if len(segs) == len(mine) else [0] * len(mine)
                        out[g["id"]] = (join_units(segs, [b for _, b in mine], lang), mine, True)
            if not out and len(lines) == len(texts):
                out = {g["id"]: (ln.strip(), None, True) for g, ln in zip(texts, lines)}
            if not out:
                fit = carry.by_fit([with_old_ids(with_ph(g), old_runs, new_runs, page_no) for g in texts], t["text"])
                if fit:
                    out = {g["id"]: (text, None, fit[1]) for g, text in zip(texts, fit[0])}
            if out and all(v[0] for v in out.values()):
                split_assign[(t["block_id"], t["lang"])] = out
        # blocks the old extractor had split but the new one keeps together
        # (e.g. a mostly-bold body line): join the old translations
        assigned_new = mapped_new | {nb for d in split_assign.values() for nb in d}
        consumed_old = set(remap) | {k[0] for k in split_assign}
        trans_by: dict[int, dict[str, sqlite3.Row]] = {}
        for t in old_trans:
            trans_by.setdefault(t["block_id"], {})[t["lang"]] = t
        old_by_page: dict[int, list] = {}
        for r in old_rows:
            old_by_page.setdefault(r["page_no"], []).append(r)
        merge_rows: list[tuple] = []
        for r in new_rows:
            if r["id"] in assigned_new or r["type"] in ("formula", "image", "table", "code"):
                continue
            target = compact(r["text"])
            cands = [o for o in old_by_page.get(r["page_no"], []) if o["id"] not in consumed_old]
            done_merge = False
            for i in range(len(cands)):
                if not target.startswith(compact(cands[i]["text"])) or not compact(cands[i]["text"]):
                    continue
                acc = ""
                for k in range(i, min(i + 4, len(cands))):
                    acc += compact(cands[k]["text"])
                    if acc == target and k > i:
                        group = cands[i:k + 1]
                        langs = {lg for g in group for lg in trans_by.get(g["id"], {})}
                        for lg in langs:
                            parts = [trans_by[g["id"]][lg] for g in group if lg in trans_by.get(g["id"], {})]
                            sep = "" if lg.lower().startswith(("zh", "ja", "ko")) else " "
                            text = parts[0]["text"].strip()
                            for p in parts[1:]:  # (Chinese needs no space, but a word or number after it does)
                                more = p["text"].strip()
                                text += (sep or (" " if re.match(r"[A-Za-z0-9]", more) else "")) + more
                            merge_rows.append((r["id"], lg, parts[0]["model"], parts[0]["prompt_ver"], text,
                                               max(p["edited"] for p in parts),
                                               carry.STALE if any(p["cache_key"] == carry.STALE for p in parts) else None))
                        for g in group:  # notes follow the merged block
                            consumed_old.add(g["id"])
                            remap_notes[g["id"]] = r["id"]
                        done_merge = True
                        break
                    if not target.startswith(acc):
                        break
                if done_merge:
                    break
        for row in merge_rows:
            db.execute(
                "INSERT OR IGNORE INTO translations (block_id, lang, model, prompt_ver, text, edited, cache_key)"
                " VALUES (?,?,?,?,?,?,?)",
                row,
            )
            kept += 1
        # a part of a translation that was up to date is up to date
        rev = int(load_settings().get("glossary_rev") or 0)
        old_text = {r["id"]: r["text"] for r in old_rows}
        new_text = {r["id"]: r["text"] for r in new_rows}

        def key_of(t, nb: int) -> str | None:
            mine = translate_worker.cache_key(old_text.get(t["block_id"], ""), t["lang"], t["model"] or "", rev)
            return translate_worker.cache_key(new_text[nb], t["lang"], t["model"] or "", rev) if t["cache_key"] == mine else None

        new_pairs: dict[int, list[tuple[str, str, int]]] = {}
        for t in old_trans:
            for nb, (text, mine, sure) in split_assign.get((t["block_id"], t["lang"]), {}).items():
                db.execute(
                    "INSERT OR IGNORE INTO translations (block_id, lang, model, prompt_ver, text, edited, cache_key)"
                    " VALUES (?,?,?,?,?,?,?)",
                    (nb, t["lang"], t["model"], t["prompt_ver"], text, t["edited"],
                     key_of(t, nb) if sure or t["edited"] else carry.STALE),
                )
                if mine:
                    new_pairs[nb] = [(a, b, 0) for a, b in mine]
                kept += 1
        for t in old_trans:
            nb = remap.get(t["block_id"])
            if nb is None:
                continue
            db.execute(
                "INSERT OR IGNORE INTO translations (block_id, lang, model, prompt_ver, text, edited, cache_key,"
                " created_at, updated_at, layout_json) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (nb, t["lang"], t["model"], t["prompt_ver"], t["text"], t["edited"], t["cache_key"],
                 t["created_at"], t["updated_at"], t["layout_json"]),
            )
            kept += 1
        for old_id, pairs in old_pairs.items():
            if old_id in remap:
                new_pairs.setdefault(remap[old_id], pairs)
        for n in old_notes:
            nb = remap.get(n["block_id"]) or remap_notes.get(n["block_id"])
            db.execute("UPDATE notes SET block_id=? WHERE id=?", (nb, n["id"]))
        _renumber_placeholders(db, doc_id, old_runs, new_runs, new_pairs)
        _fix_absorbed_brackets(db, doc_id)
        _fix_private_use(db, doc_id)
        _keep_as_printed(db, doc_id, lang)
        had = {t["block_id"] for t in old_trans if t["lang"] == lang}
        words = [r["id"] for r in old_rows if r["type"] not in ("image", "formula") and (r["text"] or "").strip()]
        if words and sum(i in had for i in words) >= 0.5 * len(words):
            _mark_lost(db, doc_id, lang)
        for nb, pairs in new_pairs.items():
            row = db.execute("SELECT text FROM translations WHERE block_id=? AND lang=?", (nb, lang)).fetchone()
            # (only while they still are the sentences of that translation)
            if row and compact("".join(p[1] for p in pairs)) == compact(row["text"]):
                db.execute("DELETE FROM sentences WHERE block_id=?", (nb,))
                for i, (a, b, edited) in enumerate(pairs):
                    db.execute("INSERT INTO sentences (block_id, idx, src_text, tgt_text, edited) VALUES (?,?,?,?,?)",
                               (nb, i, a, b, edited))
        _mend_translations(db, doc_id)
    return kept


def _mend_translations(db, doc_id: int) -> None:
    """What earlier versions put together wrongly and can be put right without the model: the
    full stop missing between two sentences, the note of a glossary entry in the translation."""
    notes = [dict(r) for r in db.execute(
        f"SELECT tgt_term, note FROM glossary WHERE {FOR_DOC} AND trim(coalesce(note, ''))!=''", (doc_id, doc_id))]
    for r in db.execute(
        "SELECT t.id, t.block_id, t.lang, t.text, b.type, b.text AS src, b.meta_json FROM translations t JOIN blocks b ON b.id=t.block_id"
        " WHERE b.doc_id=? AND t.edited=0 AND t.lang NOT LIKE '\\_\\_%' ESCAPE '\\' AND b.type NOT IN ('code', 'table')"
        " AND instr(coalesce(b.meta_json, ''), '\"keep\"')=0", (doc_id,)
    ).fetchall():
        src = json.loads(r["meta_json"] or "{}").get("ph") or r["src"]
        rows = db.execute("SELECT id, src_text, tgt_text, edited FROM sentences WHERE block_id=? ORDER BY idx", (r["block_id"],)).fetchall()
        units = sentence_units(src)
        text = r["text"]
        tgts = [s["tgt_text"] for s in rows]
        if len(rows) == len(units) > 1 and not any(s["edited"] for s in rows):
            segs = [s for s, _ in units]
            if join_units(segs, tgts, r["lang"]) == text:
                tgts = close_sentences([u for _, u in units], segs, tgts, r["lang"])
                text = join_units(segs, tgts, r["lang"])
        text = translate_worker.tidy(translate_worker.without_notes(text, src, notes), r["lang"])
        if r["type"] == "heading":
            text = translate_worker.same_dash(text, src)
        if text == r["text"]:
            continue
        db.execute("UPDATE translations SET text=? WHERE id=?", (text, r["id"]))
        for s, new in zip(rows, tgts):
            db.execute("UPDATE sentences SET tgt_text=? WHERE id=?",
                       (translate_worker.tidy(translate_worker.without_notes(new, s["src_text"], notes), r["lang"]), s["id"]))


def _pieces(cands: list, target: str) -> list | None:
    """The blocks (in reading order) that together are what one block used to be."""
    plain = [carry.compact(_norm(c["text"])) for c in cands]
    for i in range(len(cands)):
        acc = ""
        if not plain[i] or not target.startswith(plain[i]):
            continue
        for k in range(i, min(i + 24, len(cands))):
            acc += plain[k]
            if acc == target and k > i:
                return list(cands[i:k + 1])
            if not target.startswith(acc):
                break
    return None


def with_old_ids(ph: str, old_runs: dict, new_runs: dict, page_no: int) -> str:
    """The text with its formulas numbered as they were before the page was read again (a formula
    that is one now and was several, or plain text, keeps what it was where that is known)."""
    olds, news = old_runs.get(page_no, []), {m["id"]: m for m in new_runs.get(page_no, [])}

    def sub(mt):
        run = news.get(mt.group(1))
        if run is None:
            return ""
        x0, y0, x1, y1 = run["bbox"]
        inside = [o["id"] for o in olds
                  if x0 - 1 <= (o["bbox"][0] + o["bbox"][2]) / 2 <= x1 + 1 and y0 - 1 <= (o["bbox"][1] + o["bbox"][3]) / 2 <= y1 + 1]
        return "".join("{{" + i + "}}" for i in inside) or (run.get("text") or "")

    return re.sub(r"\{\{(m\d+)\}\}", sub, ph)


def _mark_lost(db, doc_id: int, lang: str) -> None:
    """In a document that was translated: the blocks no translation could be carried over to
    (a table that is text now). The reader is offered to have just these done again."""
    for r in db.execute(
        "SELECT b.id, b.meta_json FROM blocks b LEFT JOIN translations t ON t.block_id=b.id AND t.lang=?"
        " WHERE b.doc_id=? AND t.id IS NULL AND b.type NOT IN ('image', 'formula') AND trim(b.text)!=''", (lang, doc_id)
    ).fetchall():
        meta = {**json.loads(r["meta_json"] or "{}"), "lost": True}
        db.execute("UPDATE blocks SET meta_json=? WHERE id=?", (json.dumps(meta, ensure_ascii=False), r["id"]))


def _keep_as_printed(db, doc_id: int, lang: str) -> None:
    """The list of references is shown as printed now; an earlier translation of it goes.
    In a translated document what is shown as printed counts as done."""
    if db.execute("SELECT 1 FROM translations t JOIN blocks b ON b.id=t.block_id WHERE b.doc_id=? AND t.lang=? LIMIT 1",
                  (doc_id, lang)).fetchone():
        db.execute(
            "INSERT OR IGNORE INTO translations (block_id, lang, text) SELECT id, ?, text FROM blocks"
            " WHERE doc_id=? AND meta_json LIKE '%\"keep\"%'", (lang, doc_id))
    for r in db.execute(
        "SELECT t.id, b.text FROM translations t JOIN blocks b ON b.id=t.block_id WHERE b.doc_id=? AND t.edited=0"
        " AND t.lang NOT LIKE '\\_\\_%' ESCAPE '\\' AND b.meta_json LIKE '%\"keep\"%'", (doc_id,)
    ).fetchall():
        db.execute("UPDATE translations SET text=?, cache_key=NULL WHERE id=?", (r["text"], r["id"]))


_PUA_RE = re.compile("[\uE000-\uF8FF\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")  # drawn by no font


def _fix_private_use(db, doc_id: int) -> None:
    """Blocks with private-use characters (math letters some fonts map there, v22): an
    older extractor passed them on as text, which no font can draw, so the translation
    shows boxes or lost the letter. Now they are formulas. Put the placeholders in where
    the copied characters can still be found; otherwise clear the translation so the
    next "translate all" redoes just this block. Hand-edited translations are kept, and so is
    one that only names other formulas than the block has now (marked to be made again)."""
    rows = db.execute(
        "SELECT t.id, t.text, t.edited, b.meta_json, b.page_no FROM translations t JOIN blocks b ON b.id=t.block_id"
        " WHERE b.doc_id=? AND t.lang NOT LIKE '\\_\\_%' ESCAPE '\\'", (doc_id,)  # not the original side's own edits
    ).fetchall()
    runs = None
    for r in rows:
        try:
            meta = json.loads(r["meta_json"] or "{}")
        except Exception:
            continue
        ph = meta.get("ph") or ""
        want = sorted(re.findall(r"\{\{(m\d+)\}\}", ph))
        if not want or not _PUA_RE.search(r["text"]) and sorted(re.findall(r"\{\{(m\d+)\}\}", r["text"])) == want:
            continue
        if runs is None:
            runs = _page_runs(db, doc_id)
        mine = [m for m in runs.get(r["page_no"], []) if m["id"] in want]
        if not any(_PUA_RE.search(m.get("text") or "") for m in mine):
            continue  # not a block this change is about
        text = r["text"]
        have = re.findall(r"\{\{(m\d+)\}\}", text)
        todo = [m for m in mine if m["id"] not in have]
        # repairable only where the copied characters are still there to be swapped for
        # their placeholders; a translation made from the old reading of the block
        # otherwise (a letter dropped, formulas renumbered onto its end) is redone
        good = False
        if todo and _PUA_RE.search(text):
            text = restore_placeholders(text, todo) or text
            good = not _PUA_RE.search(text) and sorted(re.findall(r"\{\{(m\d+)\}\}", text)) == want
        if good:
            if text != r["text"]:
                db.execute("UPDATE translations SET text=? WHERE id=?", (text, r["id"]))
        elif r["edited"]:
            # keep the reader's own words; only the characters no font can draw go
            db.execute("UPDATE translations SET text=? WHERE id=?", (_PUA_RE.sub("", text), r["id"]))
        elif have and not _PUA_RE.search(text):
            db.execute("UPDATE translations SET cache_key=? WHERE id=?", (carry.STALE, r["id"]))
        else:
            db.execute("DELETE FROM translations WHERE id=?", (r["id"],))


def _page_runs(db, doc_id: int) -> dict[int, list[dict]]:
    """page_no → math runs of the stored extraction."""
    out: dict[int, list[dict]] = {}
    for pg in db.execute("SELECT page_no, extract_json FROM pages WHERE doc_id=?", (doc_id,)):
        try:
            out[pg["page_no"]] = json.loads(pg["extract_json"] or "{}").get("math_runs", []) or []
        except Exception:
            out[pg["page_no"]] = []
    return out


def _run_map(old: list[dict], new: list[dict]) -> dict[str, str]:
    """Old formula id → the new formula at the same place (several old pieces of
    one formula can now be one run). ``new``: the candidates (e.g. the runs of one block)."""
    out: dict[str, str] = {}
    for o in old:
        ob = o.get("bbox") or [0, 0, 0, 0]
        cx, cy = (ob[0] + ob[2]) / 2, (ob[1] + ob[3]) / 2
        best = None
        for n in new:
            nb = n.get("bbox") or [0, 0, 0, 0]
            inside = nb[0] - 1 <= cx <= nb[2] + 1 and nb[1] - 1 <= cy <= nb[3] + 1
            ncx, ncy = (nb[0] + nb[2]) / 2, (nb[1] + nb[3]) / 2
            # inside a box first (smallest box wins), else the nearest box
            key = (0, (nb[2] - nb[0]) * (nb[3] - nb[1])) if inside else (1, (ncx - cx) ** 2 + (ncy - cy) ** 2)
            if best is None or key < best[0]:
                best = (key, n["id"])
        if best and (best[0][0] == 0 or best[0][1] < 60 ** 2):
            out[o["id"]] = best[1]
    return out


def _renumber_placeholders(db, doc_id: int, old_runs: dict, new_runs: dict, pairs: dict | None = None) -> None:
    """Kept translations still name the formulas by their old ids ({{m18}}) and hold as plain text
    what is a formula now. Each is matched against the formulas of its *own* block; one that
    does not come out right is kept, but marked to be made again (carry.STALE)."""
    pairs = pairs if pairs is not None else {}
    changed = {
        pg for pg in set(new_runs) | set(old_runs)
        if [(r["id"], r.get("bbox"), r.get("text")) for r in old_runs.get(pg, [])]
        != [(r["id"], r.get("bbox"), r.get("text")) for r in new_runs.get(pg, [])]
    }
    if not changed:
        return
    rows = db.execute(
        "SELECT t.id, t.text, t.lang, t.edited, t.block_id, b.page_no, b.type, b.meta_json FROM translations t"
        " JOIN blocks b ON b.id=t.block_id WHERE b.doc_id=? AND (t.text LIKE '%{{m%' OR b.meta_json LIKE '%\"ph\"%')", (doc_id,)
    ).fetchall()
    for r in rows:
        if r["page_no"] not in changed or not (r["text"] or "").strip():
            continue
        try:
            meta = json.loads(r["meta_json"] or "{}")
        except Exception:
            meta = {}
        ph = meta.get("ph") or ""
        want = re.findall(r"\{\{(m\d+)\}\}", ph)
        olds = {o["id"]: o for o in old_runs.get(r["page_no"], [])}
        by_id = {n["id"]: n for n in new_runs.get(r["page_no"], [])}

        def fit(text: str, ids: list[str]) -> tuple[str, bool]:
            news = [by_id[i] for i in ids if i in by_id]
            have = [h for h in re.findall(r"\{\{(m\d+)\}\}", text) if h in olds]
            place = _run_map([olds[h] for h in have], news)
            if len(have) == len(ids) and len(set(place.get(h) for h in have)) < len(ids):
                place = dict(zip(have, ids))  # same count, ambiguous places: keep the order
            return carry.refit(text, olds, news, place)

        mine = pairs.get(r["block_id"]) if not r["lang"].startswith("__") else None
        units = sentence_units(ph) if mine and ph else []
        if mine and len(units) == len(mine) and carry.compact("".join(p[1] for p in mine)) == carry.compact(r["text"]):
            fitted = [fit(p[1], re.findall(r"\{\{(m\d+)\}\}", u)) for p, (_, u) in zip(mine, units)]
            if all(ok for _, ok in fitted):
                pairs[r["block_id"]] = [(u, t, p[2]) for (t, _), (_, u), p in zip(fitted, units, mine)]
                new = join_units([seg for seg, _ in units], [t for t, _ in fitted], r["lang"])
                if new != r["text"]:
                    db.execute("UPDATE translations SET text=? WHERE id=?", (new, r["id"]))
                continue
        new, ok = fit(r["text"], want)
        if new != r["text"]:
            db.execute("UPDATE translations SET text=? WHERE id=?", (new, r["id"]))
        if not ok and not r["edited"] and not r["lang"].startswith("__"):
            db.execute("UPDATE translations SET cache_key=? WHERE id=?", (carry.STALE, r["id"]))


def _fix_absorbed_brackets(db, doc_id: int) -> None:
    """A bracket that now belongs to a formula ("[1 1 0 1" + "]") must not stay
    next to its placeholder in a kept translation, or it shows twice."""
    rows = db.execute(
        "SELECT t.id, t.text, b.meta_json, b.page_id FROM translations t JOIN blocks b ON b.id=t.block_id"
        " WHERE b.doc_id=? AND t.text LIKE '%{{m%'", (doc_id,)
    ).fetchall()
    run_text: dict[int, dict[str, str]] = {}
    for r in rows:
        if r["page_id"] not in run_text:
            pg = db.execute("SELECT extract_json FROM pages WHERE id=?", (r["page_id"],)).fetchone()
            try:
                runs = json.loads(pg["extract_json"] or "{}").get("math_runs", []) if pg else []
            except Exception:
                runs = []
            run_text[r["page_id"]] = {m["id"]: m.get("text") or "" for m in runs}
        texts = run_text[r["page_id"]]
        new = r["text"]
        for rid in set(re.findall(r"\{\{(m\d+)\}\}", new)):
            t = texts.get(rid, "").strip()
            if not t:
                continue  # a placeholder of a run that no longer exists ("" is in every string)
            ph = "{{" + rid + "}}"
            if t[-1:] in ")]}|" and ph + t[-1] in new:
                new = new.replace(ph + t[-1], ph)
            if t[:1] in "([{|" and t[0] + ph in new:
                new = new.replace(t[0] + ph, ph)
        if new != r["text"]:
            db.execute("UPDATE translations SET text=? WHERE id=?", (new, r["id"]))


UPGRADE = {"left": 0}  # documents still waiting for the new extractor (shown by /api/health)
UPGRADE_PENDING: set[int] = set()  # their ids: a translation of one of them waits (wait_upgraded)


def wait_upgraded(doc_id: int, limit: float = 120.0) -> None:
    """A translation started while the update re-reads this document would pick blocks that
    are about to be replaced (and then store results for blocks that no longer exist):
    wait for that document first. Re-reading one document takes seconds."""
    import time

    waited = 0.0  # (the endpoints calling this are plain functions, run in a worker thread)
    while int(doc_id) in UPGRADE_PENDING and waited < limit:
        time.sleep(0.25)
        waited += 0.25


def stale_documents() -> list[int]:
    """Documents extracted by an older extractor version."""
    with get_db() as db:
        docs = db.execute("SELECT id FROM documents WHERE status='ready'").fetchall()
        stale = []
        for d in docs:
            pg = db.execute(
                "SELECT extract_json FROM pages WHERE doc_id=? ORDER BY page_no LIMIT 1", (d["id"],)
            ).fetchone()
            try:
                ver = json.loads(pg["extract_json"] or "{}").get("ver", 1) if pg else EXTRACT_VER
            except Exception:
                ver = 1
            if ver < EXTRACT_VER:
                stale.append(d["id"])
    return stale


def upgrade_old_documents(background: bool = False) -> None:
    """Startup: re-parse docs extracted by an older extractor version.

    ``background``: in a thread, so a big library does not hold up the start of the
    app after an update — the page shows a notice until ``UPGRADE["left"]`` is 0.
    """
    stale = stale_documents()
    UPGRADE["left"] = len(stale)
    UPGRADE_PENDING.update(stale)

    def run() -> None:
        for doc_id in stale:
            try:
                kept = reextract_document(doc_id)
                print(f"[upgrade] re-extracted document {doc_id} (kept {kept} translations)")
            except Exception as e:  # never block startup
                print(f"[upgrade] document {doc_id} failed: {e}")
            UPGRADE_PENDING.discard(doc_id)
            UPGRADE["left"] = max(0, UPGRADE["left"] - 1)
        try:
            _mend_once()
        except Exception as e:  # noqa: BLE001 — never block startup
            print(f"[upgrade] mending translations failed: {e}")
        try:
            migrate_formula_placeholders()
        except Exception as e:
            print(f"[upgrade] placeholder migration failed: {e}")
        UPGRADE_PENDING.clear()
        UPGRADE["left"] = 0

    if background and stale:
        import threading

        threading.Thread(target=run, name="upgrade-documents", daemon=True).start()
    else:
        run()


MEND_VER = 1  # raise it when _mend_translations learns something new


def _mend_once() -> None:
    """Startup: small repairs of translations made by earlier versions, once for each new kind."""
    with get_db() as db:
        row = db.execute("SELECT value_json FROM settings WHERE key='mend_ver'").fetchone()
        if row and int(json.loads(row["value_json"] or "0")) >= MEND_VER:
            return
        for d in db.execute("SELECT id FROM documents").fetchall():
            _mend_translations(db, d["id"])
        db.execute("INSERT OR REPLACE INTO settings (key, value_json) VALUES ('mend_ver', ?)", (json.dumps(MEND_VER),))


def migrate_formula_placeholders() -> int:
    """Startup: give pre-placeholder translations their formula placeholders back."""
    fixed = 0
    with get_db() as db:
        rows = db.execute(
            "SELECT t.id, t.text, b.meta_json, b.page_id FROM translations t JOIN blocks b ON b.id=t.block_id"
            " WHERE b.meta_json LIKE '%\"ph\"%' AND t.text NOT LIKE '%{{m%'"
        ).fetchall()
        runs_by_page: dict[int, dict] = {}
        for r in rows:
            meta = json.loads(r["meta_json"] or "{}")
            ids = [m["id"] for m in meta.get("math", [])]
            if not ids:
                continue
            if r["page_id"] not in runs_by_page:  # run texts live in the page payload
                pg = db.execute("SELECT extract_json FROM pages WHERE id=?", (r["page_id"],)).fetchone()
                payload = json.loads(pg["extract_json"] or "{}") if pg else {}
                runs_by_page[r["page_id"]] = {m["id"]: m for m in payload.get("math_runs", [])}
            runs = [runs_by_page[r["page_id"]][i] for i in ids if i in runs_by_page[r["page_id"]]]
            new = restore_placeholders(r["text"], runs)
            if new and new != r["text"]:
                db.execute("UPDATE translations SET text=? WHERE id=?", (new, r["id"]))
                fixed += 1
        # headings that used to be split over two PDF lines (Word tab stops) are one
        # line now — old translations still carry the line break and get squeezed
        heads = db.execute(
            "SELECT t.id, t.text FROM translations t JOIN blocks b ON b.id=t.block_id"
            " WHERE b.type NOT IN ('table','formula') AND instr(b.text, char(10))=0 AND instr(t.text, char(10))>0"
        ).fetchall()
        for h in heads:
            db.execute("UPDATE translations SET text=? WHERE id=?", ("  ".join(x.strip() for x in h["text"].split("\n")), h["id"]))
    if fixed:
        print(f"[upgrade] restored formula placeholders in {fixed} translations")
    return fixed


@router.post("/{doc_id}/reextract")
def reextract(doc_id: int):
    with get_db() as db:
        if db.execute("SELECT id FROM documents WHERE id=?", (doc_id,)).fetchone() is None:
            raise HTTPException(404, "文档不存在")
        busy = db.execute(
            "SELECT id FROM jobs WHERE doc_id=? AND status IN ('pending','running')", (doc_id,)
        ).fetchone()
    if busy:
        raise HTTPException(409, "该文档有正在进行的任务，请稍后再试")
    return {"ok": True, "kept_translations": reextract_document(doc_id)}


@router.get("/{doc_id}")
def get_document(doc_id: int):
    with get_db() as db:
        row = db.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "文档不存在")
        edits = db.execute(
            "SELECT COUNT(*) AS n FROM translations t JOIN blocks b ON b.id=t.block_id"
            " WHERE b.doc_id=? AND t.lang='__src__' AND (t.text != '' OR t.layout_json IS NOT NULL)", (doc_id,)
        ).fetchone()
    try:
        # only bookkeeping: opening a document must never fail because something else is writing
        with get_db() as db:
            db.execute("PRAGMA busy_timeout=1500")
            db.execute("UPDATE documents SET last_opened_at=datetime('now') WHERE id=?", (doc_id,))
    except Exception:
        pass
    try:
        paper = json.loads(row["paper_json"]) if row["paper_json"] else None
    except ValueError:
        paper = None
    # src_edits: blocks of the original the reader has edited; paper: title, authors, DOI… if known
    return {**dict(row), "src_edits": edits["n"], "paper": paper, "scan_number": scan_job.number(doc_id)}


@router.get("/{doc_id}/file")
def get_document_file(doc_id: int):
    from fastapi.responses import FileResponse

    with get_db() as db:
        row = db.execute("SELECT file_path, title FROM documents WHERE id=?", (doc_id,)).fetchone()
    if row is None or not row["file_path"] or not Path(row["file_path"]).exists():
        raise HTTPException(404, "文件不存在")
    return FileResponse(row["file_path"], media_type="application/pdf", filename=row["title"] + ".pdf")


@router.get("/{doc_id}/images/{fname}")
def get_document_image(doc_id: int, fname: str):
    from fastapi.responses import FileResponse

    safe = Path(fname).name
    path = _doc_dir(doc_id) / "images" / safe
    if not path.exists():
        raise HTTPException(404, "图片不存在")
    return FileResponse(path)


@router.post("/{doc_id}/extract-terms")
def extract_terms(doc_id: int):
    from ..services.glossary_extract import start_extract_terms

    with get_db() as db:
        doc = db.execute("SELECT id FROM documents WHERE id=?", (doc_id,)).fetchone()
    if doc is None:
        raise HTTPException(404, "文档不存在")
    return {"job_id": start_extract_terms(doc_id)}


@router.put("/{doc_id}")
def change_document(doc_id: int, payload: dict):
    """Another name, or another language to translate it into. The translations into the old
    language are kept: going back shows them again."""
    with get_db() as db:
        row = db.execute("SELECT title, target_lang FROM documents WHERE id=?", (doc_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "文档不存在")
        title, lang = row["title"], row["target_lang"]
        if "title" in payload:
            title = clean_title(payload["title"])
            if not title:
                raise HTTPException(400, "名称不能为空")
        if "target_lang" in payload:
            lang = str(payload["target_lang"])
            if lang not in TARGET_NAMES:
                raise HTTPException(400, "不支持翻译成这种语言")
            if db.execute("SELECT 1 FROM jobs WHERE doc_id=? AND status IN ('pending','running')", (doc_id,)).fetchone():
                raise HTTPException(409, "这份文档正在翻译，等它完成或取消后再换语言")
        db.execute("UPDATE documents SET title=?, target_lang=? WHERE id=?", (title, lang, doc_id))
        if lang != row["target_lang"]:
            # the pairs of sentences belong to one translation; they are matched again from the text
            db.execute("DELETE FROM sentences WHERE block_id IN (SELECT id FROM blocks WHERE doc_id=?)", (doc_id,))
    return {"id": doc_id, "title": title, "target_lang": lang}


@router.delete("/{doc_id}")
def delete_document(doc_id: int):
    with get_db() as db:
        row = db.execute("SELECT id FROM documents WHERE id=?", (doc_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "文档不存在")
        db.execute("DELETE FROM documents WHERE id=?", (doc_id,))
    scan_job.forget(doc_id)
    with scan_job.WRITE:
        shutil.rmtree(_doc_dir(doc_id), ignore_errors=True)
    return {"ok": True}


# ------------------------------------------------------------------ scanned pages
@router.get("/{doc_id}/scan")
def scan_status(doc_id: int, page: int | None = None, since: int = 0):
    with get_db() as db:
        if db.execute("SELECT 1 FROM documents WHERE id=?", (doc_id,)).fetchone() is None:
            raise HTTPException(404, "文档不存在")
    return scan_job.status(doc_id, page, since)


@router.post("/{doc_id}/scan")
def scan_start(doc_id: int, page: int = 1):
    if not ocr.available():
        raise HTTPException(503, "这个安装里没有文字识别模型")
    if not scan_job.start(doc_id, page):
        raise HTTPException(400, "没有需要识别的扫描页")
    return scan_job.status(doc_id, page)


@router.delete("/{doc_id}/scan")
def scan_stop(doc_id: int):
    scan_job.stop(doc_id)
    return scan_job.status(doc_id)
