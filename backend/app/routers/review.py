"""复习: today's cards, answering them, formula cards and questions kept from a page."""
from __future__ import annotations

import json
from pathlib import Path

import pymupdf as fitz
from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from ..config import UPLOAD_DIR
from ..db import get_db
from ..services import page_assets, review, study
from ..services.assistant import AssistantNotConfigured
from ..services.llm_client import explain_error

router = APIRouter(tags=["review"])


@router.get("/api/review/today")
def get_today(day: str | None = None, more: int = 0):
    d = review.day_of(day)
    with get_db() as db:
        out = review.today(db, d, min(max(more, 0), 60))
        ids = [c["id"] for c in out["cards"]]
        rows = {r["id"]: dict(r) for r in db.execute(
            f"SELECT * FROM cards WHERE id IN ({','.join('?' * len(ids))})", ids)} if ids else {}
        for c in out["cards"]:
            c["next"] = review.outlook(rows[c["id"]], d)
    return out


@router.put("/api/review/prefs")
def put_prefs(payload: dict):
    try:
        with get_db() as db:
            return review.save_prefs(db, payload)
    except (TypeError, ValueError) as e:
        raise HTTPException(400, "数量无效") from e


@router.post("/api/review/cards/{card_id}/grade")
def grade_card(card_id: int, payload: dict):
    g = payload.get("grade")
    if g not in (1, 2, 3):
        raise HTTPException(400, "grade 只能是 1、2、3")
    with get_db() as db:
        out = review.grade(db, card_id, g, review.day_of(payload.get("day")))
    if out is None:
        raise HTTPException(404, "这张卡片已经不在了")
    return out


@router.post("/api/review/undo")
def undo(payload: dict):
    with get_db() as db:
        if not review.undo(db, int(payload.get("log_id") or 0)):
            raise HTTPException(400, "这一步已经不能撤销了")
    return {"ok": True}


# ------------------------------------------------------------------ all cards
@router.get("/api/review/cards")
def list_cards(kind: str | None = None, doc_id: int | None = None, q: str = ""):
    where, args = ["c.state!='new' OR c.kind IN ('formula','quiz')"], []
    if kind in review.KINDS:
        where.append("c.kind=?")
        args.append(kind)
    if doc_id is not None:
        where.append("c.doc_id=?")
        args.append(doc_id)
    needle = q.strip().lower()
    with get_db() as db:
        rows = review._load(db, " AND ".join(f"({w})" for w in where) + " ORDER BY c.id DESC LIMIT 2000", tuple(args))
        out = []
        for c in rows:
            f = review.face(db, c)
            if f is None or (needle and needle not in json.dumps(f, ensure_ascii=False).lower()):
                continue
            out.append(f)
    return out


def _own(db, card_id: int):
    row = db.execute("SELECT * FROM cards WHERE id=?", (card_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "这张卡片已经不在了")
    return row


@router.put("/api/review/cards/{card_id}")
def update_card(card_id: int, payload: dict):
    """``state``: off (stop asking) / on (ask again); ``data``: a formula card rewritten by hand."""
    with get_db() as db:
        row = _own(db, card_id)
        if payload.get("state") == "off":
            db.execute("UPDATE cards SET state='off' WHERE id=?", (card_id,))
        elif payload.get("state") == "on":
            if row["stability"] is None:
                db.execute("UPDATE cards SET state='new' WHERE id=?", (card_id,))
            else:
                db.execute("UPDATE cards SET state='on', due_on=COALESCE(due_on, ?) WHERE id=?",
                           (review.day_of(payload.get("day")), card_id))
        if "data" in payload:
            if row["kind"] != "formula":
                raise HTTPException(400, "只有公式卡可以改内容")
            old = json.loads(row["data_json"] or "{}")
            data = study.clean_formula({**old, **(payload["data"] or {})})
            if data is None:
                raise HTTPException(400, "公式卡至少要有名称、公式，以及一个量的解释")
            data = {**{k: v for k, v in old.items() if k == "image"}, **data}
            db.execute("UPDATE cards SET data_json=? WHERE id=?", (json.dumps(data, ensure_ascii=False), card_id))
        c = review._load(db, "c.id=?", (card_id,))[0]
        return review.face(db, c)


@router.delete("/api/review/cards/{card_id}")
def delete_card(card_id: int):
    with get_db() as db:
        row = _own(db, card_id)
        if row["kind"] in ("term", "highlight"):
            # its text is still in the glossary / notes: deleted here it would only join again
            db.execute("UPDATE cards SET state='off' WHERE id=?", (card_id,))
        else:
            db.execute("DELETE FROM cards WHERE id=?", (card_id,))
            if row["doc_id"]:
                _picture(row["doc_id"], card_id).unlink(missing_ok=True)
    return {"ok": True}


# ------------------------------------------------------------------ terms from the pet's quiz
@router.post("/api/review/terms")
def terms_answered(payload: dict):
    """{items: [{src, right}], doc_id, day}: what was asked in 考术语 (also: missed terms an
    older version kept in the browser)."""
    day = review.day_of(payload.get("day"))
    doc_id = payload.get("doc_id")
    n = 0
    with get_db() as db:
        for it in (payload.get("items") or [])[:400]:
            if isinstance(it, dict) and str(it.get("src") or "").strip():
                n += review.term_answered(db, str(it["src"]), bool(it.get("right")), day,
                                          int(doc_id) if str(doc_id or "").isdigit() else None)
    return {"changed": n}


@router.get("/api/review/weak-terms")
def weak_terms():
    with get_db() as db:
        return review.weak_terms(db)


# ------------------------------------------------------------------ made with the assistant
def _picture(doc_id: int, card_id: int) -> Path:
    return UPLOAD_DIR / str(doc_id) / "cards" / f"{card_id}.png"


def _doc_page(doc_id: int, page_no) -> int:
    with get_db() as db:
        row = db.execute("SELECT page_count FROM documents WHERE id=?", (doc_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "文档不存在")
    if not str(page_no).isdigit() or not 1 <= int(page_no) <= (row["page_count"] or 0):
        raise HTTPException(400, "页码无效")
    return int(page_no)


def _faces(ids: list[int]) -> list[dict]:
    with get_db() as db:
        rows = review._load(db, f"c.id IN ({','.join('?' * len(ids))}) ORDER BY c.id", tuple(ids)) if ids else []
        return [f for f in (review.face(db, c) for c in rows) if f]


def _crop(doc_id: int, page_no: int, bbox, card_id: int) -> bool:
    """The formula as it is printed, kept with the card: the model's reading can be checked."""
    with get_db() as db:
        path = db.execute("SELECT file_path FROM documents WHERE id=?", (doc_id,)).fetchone()["file_path"]
    out = _picture(doc_id, card_id)
    with fitz.open(path) as pdf:
        page = pdf.load_page(page_no - 1)
        r = fitz.Rect(bbox) + (-5, -4, 5, 4)
        if (r & page.rect).is_empty or r.width < 6 or r.height < 5:
            return False
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(page_assets.math_png_bytes(page, r, 3.0))
    return True


@router.post("/api/documents/{doc_id}/formula-cards")
async def make_formula_cards(doc_id: int, payload: dict):
    """公式卡: from a selected formula ({text, bbox}), a formula block ({block_id}), or the page."""
    page_no = _doc_page(doc_id, payload.get("page_no"))
    text = str(payload.get("text") or "").strip() or None
    bbox = payload.get("bbox")
    if payload.get("block_id"):
        with get_db() as db:
            b = db.execute("SELECT text, bbox_json, meta_json FROM blocks WHERE id=? AND doc_id=?",
                           (payload["block_id"], doc_id)).fetchone()
        if b is None:
            raise HTTPException(404, "公式不存在")
        text = text or b["text"] or "(formula without readable text)"
        bbox = json.loads(b["meta_json"] or "{}").get("crop") or json.loads(b["bbox_json"])
    try:
        items = await study.write_formula_cards(doc_id, page_no, text)
    except AssistantNotConfigured as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:  # noqa: BLE001 — the reader sees why
        raise HTTPException(502, f"公式卡没有做成：{explain_error(e)}") from e
    if not items:
        raise HTTPException(422, "没有认出公式，换一处再试" if text else "这一页没有需要记的公式")
    ids = study.store_cards(doc_id, page_no, "formula", items)
    if text and isinstance(bbox, list) and len(bbox) == 4:
        try:
            if await run_in_threadpool(_crop, doc_id, page_no, [float(v) for v in bbox], ids[0]):
                with get_db() as db:
                    db.execute("UPDATE cards SET data_json=? WHERE id=?",
                               (json.dumps({**items[0], "image": True}, ensure_ascii=False), ids[0]))
        except Exception:  # noqa: BLE001 — the card works without the picture
            pass
    return {"cards": _faces(ids)}


@router.get("/api/review/cards/{card_id}/image.png")
def card_picture(card_id: int):
    with get_db() as db:
        row = _own(db, card_id)
    p = _picture(row["doc_id"] or 0, card_id)
    if not p.exists():
        raise HTTPException(404, "没有图片")
    return FileResponse(p, media_type="image/png", headers={"Cache-Control": "max-age=86400"})


@router.get("/api/documents/{doc_id}/quiz")
def page_questions(doc_id: int, page_no: int):
    """The questions already written for a page: doing them again costs nothing."""
    with get_db() as db:
        rows = review._load(db, "c.kind='quiz' AND c.doc_id=? AND c.page_no=? AND c.state!='off' ORDER BY c.id",
                            (doc_id, page_no))
        return {"cards": [f for f in (review.face(db, c) for c in rows) if f]}


@router.post("/api/documents/{doc_id}/quiz")
async def new_questions(doc_id: int, payload: dict):
    page_no = _doc_page(doc_id, payload.get("page_no"))
    with get_db() as db:
        old = [json.loads(r["data_json"] or "{}").get("q", "") for r in db.execute(
            "SELECT data_json FROM cards WHERE kind='quiz' AND doc_id=? AND page_no=? ORDER BY id", (doc_id, page_no))]
    try:
        items = await study.write_questions(doc_id, page_no, [q for q in old if q])
    except (AssistantNotConfigured, ValueError) as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"没有出成题目：{explain_error(e)}") from e
    ids = study.store_cards(doc_id, page_no, "quiz", items)
    with get_db() as db:  # waiting questions are not pushed into the daily review: only missed ones are
        db.execute(f"UPDATE cards SET state='kept' WHERE id IN ({','.join('?' * len(ids))})", ids)
    return {"cards": _faces(ids)}
