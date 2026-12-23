"""课程: the handouts of a course together — placing them, searching and asking across them,
and taking a week's notes away."""
from __future__ import annotations

import json
import tempfile
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse

from ..db import get_db
from ..services import course_chat, course_export, courses, textsearch
from ..services.assistant import AssistantNotConfigured, assistant_settings
from ..services.llm_client import explain_error

router = APIRouter(prefix="/api", tags=["courses"])


def _course(db, course_id: int) -> dict:
    row = db.execute("SELECT * FROM courses WHERE id=?", (course_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "课程不存在")
    return dict(row)


def _fields(payload: dict) -> dict:
    out = {}
    if "name" in payload:
        out["name"] = " ".join(str(payload["name"] or "").split())[:80]
        if not out["name"]:
            raise HTTPException(400, "请给课程起个名字")
    if "start_on" in payload:
        try:
            out["start_on"] = courses.monday(payload["start_on"])
        except ValueError as e:
            raise HTTPException(400, "日期无效") from e
    return out


@router.get("/courses")
def list_courses():
    with get_db() as db:
        return [dict(r) for r in db.execute(
            "SELECT c.*, (SELECT COUNT(*) FROM documents d WHERE d.course_id=c.id) AS docs,"
            " (SELECT COUNT(*) FROM glossary g WHERE g.course_id=c.id AND g.doc_id IS NULL) AS terms"
            " FROM courses c ORDER BY c.name COLLATE NOCASE")]


@router.post("/courses")
def create_course(payload: dict):
    f = {"name": None, "start_on": None, **_fields({"name": "", **payload})}
    with get_db() as db:
        same = db.execute("SELECT id FROM courses WHERE lower(name)=lower(?)", (f["name"],)).fetchone()
        if same:
            raise HTTPException(409, f"已经有一门叫「{f['name']}」的课程了")
        cid = db.execute("INSERT INTO courses (name, start_on) VALUES (?, ?)", (f["name"], f["start_on"])).lastrowid
        return {**_course(db, cid), "docs": 0, "terms": 0}


@router.put("/courses/{course_id}")
def update_course(course_id: int, payload: dict):
    f = _fields(payload)
    with get_db() as db:
        _course(db, course_id)
        if f:
            db.execute(f"UPDATE courses SET {', '.join(f'{k}=?' for k in f)} WHERE id=?", (*f.values(), course_id))
        return _course(db, course_id)


@router.delete("/courses/{course_id}")
def delete_course(course_id: int):
    """The documents stay, without a course; terms the course shared become global ones."""
    with get_db() as db:
        _course(db, course_id)
        db.execute("UPDATE documents SET course_id=NULL, week=NULL WHERE course_id=?", (course_id,))
        db.execute("UPDATE glossary SET course_id=NULL WHERE course_id=?", (course_id,))
        db.execute("DELETE FROM courses WHERE id=?", (course_id,))
    return {"ok": True}


@router.post("/courses/place")
def place(payload: dict):
    """{ids, course_id?, week?}: week a number, null, or "auto" (read from the titles)."""
    try:
        ids = [int(i) for i in payload.get("ids") or []]
    except (TypeError, ValueError) as e:
        raise HTTPException(400, "ids 无效") from e
    if not ids:
        raise HTTPException(400, "没有选中文档")
    week = payload.get("week")
    if week not in (None, "auto") and not (isinstance(week, int) and 1 <= week <= 60):
        raise HTTPException(400, "周数应在 1 到 60 之间")
    with get_db() as db:
        if payload.get("course_id") is not None:
            _course(db, int(payload["course_id"]))
        marks = ",".join("?" * len(ids))
        for r in db.execute(f"SELECT id, title, course_id, week FROM documents WHERE id IN ({marks})", ids).fetchall():
            cid = payload["course_id"] if "course_id" in payload else r["course_id"]
            w = r["week"]
            if week == "auto":
                w = courses.guess_week(r["title"]) or w
            elif "week" in payload:
                w = week
            elif cid != r["course_id"]:
                w = courses.guess_week(r["title"])  # another course: its old week says nothing
            db.execute("UPDATE documents SET course_id=?, week=? WHERE id=?", (cid, w if cid is not None else None, r["id"]))
        return [dict(r) for r in db.execute(f"SELECT id, course_id, week FROM documents WHERE id IN ({marks})", ids)]


@router.post("/courses/guess-weeks")
def guess_weeks(payload: dict):
    return [courses.guess_week(str(n)) for n in (payload.get("names") or [])[:2000]]


# ------------------------------------------------------------------ search and questions
@router.get("/library/search")
def search(q: str, course_id: int | None = None):
    with get_db() as db:
        return textsearch.search_library(db, q, course_id)


@router.get("/library/chat")
def history(course_id: int | None = None):
    with get_db() as db:
        rows = db.execute("SELECT id, role, content, meta_json, created_at FROM course_messages WHERE course_id IS ? ORDER BY id",
                          (course_id,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d.update({k: v for k, v in json.loads(d.pop("meta_json") or "{}").items() if k in ("sources", "words")})
        out.append(d)
    return out


@router.delete("/library/chat")
def clear(course_id: int | None = None):
    with get_db() as db:
        db.execute("DELETE FROM course_messages WHERE course_id IS ?", (course_id,))
    return {"ok": True}


@router.post("/library/chat")
async def ask(payload: dict):
    message = str(payload.get("message") or "").strip()[:4000]
    if not message:
        raise HTTPException(400, "message 必填")
    course_id = payload.get("course_id")
    course_id = int(course_id) if course_id is not None else None
    try:
        assistant_settings(None)
    except AssistantNotConfigured as e:
        raise HTTPException(400, str(e)) from e
    if course_id is not None:
        with get_db() as db:
            _course(db, course_id)

    def event(name: str, data) -> str:
        return f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"

    async def gen():
        try:
            async for c in course_chat.stream_answer(course_id, message):
                if isinstance(c, str):
                    yield event("token", {"text": c})
                elif "reasoning" in c:
                    yield event("reasoning", {"text": c["reasoning"]})
                elif "sources" in c:
                    yield event("sources", c)
                else:
                    yield event("words", c)
            yield event("done", {})
        except Exception as e:  # noqa: BLE001 — said to the reader in the stream
            text = str(e) if isinstance(e, ValueError) else f"阅读助手调用失败：{explain_error(e)}"
            yield event("error", {"error": text})

    return StreamingResponse(gen(), media_type="text/event-stream")


# ------------------------------------------------------------------ notes of a week
@router.post("/courses/{course_id}/notes")
def notes(course_id: int, payload: dict):
    """{week, base, zip, notion, text}: a .md file, a zip with the source files, or plain text."""
    week = payload.get("week")
    if week is not None and not (isinstance(week, int) and 0 <= week <= 60):
        raise HTTPException(400, "周数无效")
    base = str(payload.get("base") or "")
    if base and not base.startswith(("http://", "https://")):
        base = ""
    zipped = bool(payload.get("zip"))
    try:
        title, out = course_export.build(course_id, week, base, zipped, bool(payload.get("notion")))
    except LookupError as e:
        raise HTTPException(404, str(e).strip("'\"")) from e
    text = "\n".join(out.lines)
    if payload.get("text"):
        return PlainTextResponse(text, headers={"X-Kept": str(out.kept)})
    folder = Path(tempfile.gettempdir()) / "pdf_translate_exports" / uuid.uuid4().hex[:8]
    folder.mkdir(parents=True, exist_ok=True)
    name = course_export._safe(title) + (".zip" if zipped else ".md")
    path = folder / name
    if zipped:
        course_export.write_zip(path, title, out)
    else:
        path.write_text(text, encoding="utf-8")
    return FileResponse(path, media_type="application/zip" if zipped else "text/markdown", filename=name)
