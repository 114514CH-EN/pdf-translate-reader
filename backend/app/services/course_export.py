"""按周导出: what was kept from a week's handouts as one Markdown file, with links back.

For each document its summary, highlights and notes in page order, formula cards, terms and the
questions that were missed; the source files are listed at the end. Links of the form
``…/?doc=12&page=3`` open the app at that page while it is running.
"""
from __future__ import annotations

import json
import re
import zipfile
from pathlib import Path

from ..config import UPLOAD_DIR
from ..db import get_db
from .courses import natural, week_dates
from .review import flat

MAX_TERMS = 60


def _safe(name: str) -> str:
    return re.sub(r"\s+", " ", "".join(ch if ch not in '\\/:*?"<>|#%' else " " for ch in name)).strip(" .")[:110] or "document"


def source_file(doc_id: int) -> Path | None:
    """The file as it was given: the Word file or slides if it came from one, else the PDF."""
    d = UPLOAD_DIR / str(doc_id)
    for p in sorted(d.glob("source.*")):
        return p
    p = d / "original.pdf"
    return p if p.is_file() else None


def _notion_math(md: str) -> str:
    """Inline $…$ → $$…$$, which is how Notion writes formulas inside a line."""
    return re.sub(r"(?<!\$)\$(?!\$|\s)((?:[^$\\\n]|\\.)+?)(?<!\s)\$(?!\$|\d)", r"$$\1$$", md)


def _cell(s: str) -> str:
    return flat(s).replace("|", "\\|")


class Notes:
    """The Markdown, and the files that go with it in a zip."""

    def __init__(self, base: str, zipped: bool, notion: bool):
        self.base = base.rstrip("/")
        self.zipped, self.notion = zipped, notion
        self.lines: list[str] = []
        self.files: dict[str, Path] = {}
        self.kept = 0  # things the reader made (highlights, notes, cards, missed questions)

    def link(self, doc_id: int, page: int | None) -> str:
        if not page:
            return ""
        return f"[第 {page} 页]({self.base}/?doc={doc_id}&page={page})" if self.base else f"第 {page} 页"

    def add(self, *lines: str) -> None:
        self.lines += [_notion_math(x) if self.notion and not x.startswith("$$") else x for x in lines]

    def attach(self, folder: str, name: str, path: Path) -> str:
        """The relative address a file gets inside the zip (never two of one name)."""
        stem, ext = Path(name).stem, Path(name).suffix
        rel, k = f"{folder}/{stem}{ext}", 2
        while rel in self.files and self.files[rel] != path:
            rel, k = f"{folder}/{stem} {k}{ext}", k + 1
        self.files[rel] = path
        return rel.replace(" ", "%20")


def _document(db, out: Notes, doc: dict) -> None:
    did = doc["id"]
    out.add(f"## {doc['title']}", "")
    if doc["summary_md"]:
        out.add(doc["summary_md"].strip(), "")

    marks = [(h["page_no"] or 0, 0, h["id"], h) for h in db.execute(
        "SELECT id, page_no, text, note FROM highlights WHERE doc_id=?", (did,))]
    marks += [(n["page_no"] or 0, 1, n["id"], n) for n in db.execute(
        "SELECT id, page_no, content FROM notes WHERE doc_id=?", (did,))]
    if marks:
        out.add("### 划线和笔记", "")
        for page, kind, _, it in sorted(marks, key=lambda x: x[:3]):
            where = out.link(did, page)
            if kind == 0:
                out.add(f"- “{flat(it['text'])}”" + (f"（{where}）" if where else ""))
                if flat(it["note"]):
                    out.add(f"  - {flat(it['note'])}")
            else:
                text = (it["content"] or "").strip().replace("\n", "\n  ")
                out.add(f"- {text}" + (f"（{where}）" if where else ""))
            out.kept += 1
        out.add("")

    cards = [dict(r) for r in db.execute(
        "SELECT id, page_no, data_json FROM cards WHERE doc_id=? AND kind='formula' AND state!='off' ORDER BY page_no, id", (did,))]
    if cards:
        out.add("### 公式", "")
        for c in cards:
            d = json.loads(c["data_json"] or "{}")
            where = out.link(did, c["page_no"])
            out.add(f"**{d.get('name', '')}**" + (f"（{where}）" if where else ""), "")
            out.add(f"$${d.get('tex', '')}$$", "")
            for p in d.get("parts") or []:
                unit = f"（{p['unit']}）" if p.get("unit") else ""
                out.add(f"- ${p.get('sym', '')}$ {p.get('name', '')}{unit}：{p.get('means', '')}")
            if d.get("parts"):
                out.add("")
            for label, key in (("为什么需要它", "why"), ("为什么是这个样子", "how"), ("什么时候用", "when"), ("容易错在", "slip")):
                if d.get(key):
                    out.add(f"**{label}**：{d[key]}", "")
            png = UPLOAD_DIR / str(did) / "cards" / f"{c['id']}.png"
            if out.zipped and d.get("image") and png.is_file():
                rel = out.attach("图", f"公式 {did}-{c['id']}.png", png)
                out.add(f"![{d.get('name', '')}]({rel})", "")
            out.kept += 1

    terms = db.execute(
        "SELECT g.* FROM glossary g WHERE g.doc_id=? AND g.status!='rejected' AND g.tgt_term!='' AND (g.status='approved'"
        " OR EXISTS (SELECT 1 FROM cards c WHERE c.kind='term' AND c.ref_id=g.id AND c.state='on')) ORDER BY g.id LIMIT ?",
        (did, MAX_TERMS)).fetchall()
    if terms:
        noted = any(flat(t["note"]) for t in terms)
        out.add("### 术语", "", "| 原文 | 译法 |" + (" 说明 |" if noted else ""), "|---|---|" + ("---|" if noted else ""))
        for t in terms:
            out.add(f"| {_cell(t['src_term'])} | {_cell(t['tgt_term'])} |" + (f" {_cell(t['note'])} |" if noted else ""))
        out.add("")

    missed = db.execute("SELECT page_no, data_json FROM cards WHERE doc_id=? AND kind='quiz' AND lapses>0 ORDER BY page_no, id", (did,)).fetchall()
    if missed:
        out.add("### 答错过的题", "")
        for m in missed:
            d = json.loads(m["data_json"] or "{}")
            a = d["options"][d["answer"]] if d.get("options") else d.get("answer", "")
            where = out.link(did, m["page_no"])
            out.add(f"- {flat(d.get('q'))}" + (f"（{where}）" if where else ""), f"  - 答案：{flat(str(a))}")
            if d.get("why"):
                out.add(f"  - {flat(d['why'])}")
            out.kept += 1
        out.add("")


def build(course_id: int, week: int | None, base: str = "", zipped: bool = False, notion: bool = False) -> tuple[str, Notes]:
    """(title, notes) of one week, or of the whole course (``week`` None; 0: documents without a week)."""
    with get_db() as db:
        course = db.execute("SELECT * FROM courses WHERE id=?", (course_id,)).fetchone()
        if course is None:
            raise LookupError("课程不存在")
        docs = [dict(r) for r in db.execute("SELECT id, title, week, summary_md FROM documents WHERE course_id=?", (course_id,))]
        if week is not None:
            docs = [d for d in docs if (d["week"] or 0) == week]
        if not docs:
            raise LookupError("这里还没有文档")
        docs.sort(key=lambda d: (d["week"] is None, d["week"] or 0, natural(d["title"])))
        name = course["name"]
        title = name if week is None else f"{name} 第 {week} 周" if week else f"{name} 其他资料"
        out = Notes(base, zipped, notion)
        out.add(f"# {title}", "")
        span = week_dates(course["start_on"], week)
        if span:
            out.add(f"{span[0]} 至 {span[1]}", "")
        last = object()
        some = False
        for d in docs:
            before = len(out.lines)
            _document(db, out, d)
            if len(out.lines) - before <= 2:  # only its title: it is listed at the end
                del out.lines[before:]
                continue
            some = True
            if week is None and d["week"] != last:
                last = d["week"]
                head = f"第 {last} 周" if last else "没有标周的"
                out.lines[before:before] = ["---", "", f"**{head}**", ""]
        if not some:
            out.add("还没有划线、笔记、公式卡或采用的术语。", "")
        shared = db.execute("SELECT * FROM glossary WHERE course_id=? AND doc_id IS NULL AND status='approved' AND tgt_term!='' ORDER BY id LIMIT 200",
                            (course_id,)).fetchall() if week is None else []
        if shared:
            out.add("## 课程共用的术语", "", "| 原文 | 译法 |", "|---|---|", *(f"| {_cell(t['src_term'])} | {_cell(t['tgt_term'])} |" for t in shared), "")
        out.add("## 原文件", "")
        for d in docs:
            src = source_file(d["id"])
            if src is None:
                continue
            if zipped:
                rel = out.attach("原文件", _safe(d["title"]) + src.suffix, src)
                out.add(f"- [{d['title']}]({rel})")
            elif out.base:
                out.add(f"- [{d['title']}]({out.base}/?doc={d['id']})")
            else:
                out.add(f"- {d['title']}")
        out.add("")
    return title, out


def write_zip(path: Path, title: str, notes: Notes) -> None:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"{_safe(title)}.md", "\n".join(notes.lines))
        for rel, p in notes.files.items():
            z.write(p, rel)
