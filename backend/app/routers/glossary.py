"""Glossary CRUD + CSV import/export."""
from __future__ import annotations

import csv
import io

from fastapi import APIRouter, HTTPException, UploadFile
from fastapi.responses import Response

from ..db import get_db, rows_to_dicts
from ..services.glossary_scope import FOR_DOC, RANK, scope_of
from ..services.settings_store import bump_glossary_rev

router = APIRouter(prefix="/api/glossary", tags=["glossary"])


@router.get("")
def list_glossary(doc_id: int | None = None):
    with get_db() as db:
        if doc_id is None:
            rows = db.execute("SELECT * FROM glossary ORDER BY doc_id, id").fetchall()
        else:
            rows = db.execute(
                f"SELECT * FROM glossary WHERE {FOR_DOC} ORDER BY {RANK}, id", (doc_id, doc_id)
            ).fetchall()
    out = rows_to_dicts(rows)
    for r in out:
        r["scope"] = scope_of(r)
    return out


def _place(db, scope: str | None, doc_id) -> dict:
    """The columns that put a term into a scope: this document, its course, or everything."""
    if scope == "global":
        return {"doc_id": None, "course_id": None}
    if doc_id is None:
        raise HTTPException(400, "需要 doc_id")
    if scope == "doc":
        return {"doc_id": int(doc_id), "course_id": None}
    row = db.execute("SELECT course_id FROM documents WHERE id=?", (int(doc_id),)).fetchone()
    if row is None or row["course_id"] is None:
        raise HTTPException(400, "这份文档还没有归到课程里")
    return {"doc_id": None, "course_id": row["course_id"]}


SCOPES = ("doc", "course", "global")


@router.post("")
def create_term(payload: dict):
    src = (payload.get("src_term") or "").strip()
    if not src:
        raise HTTPException(400, "src_term 必填")
    with get_db() as db:
        cur = db.execute(
            "INSERT INTO glossary (doc_id, course_id, src_term, tgt_term, note, origin, status, frequency)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                *(_place(db, payload["scope"], payload.get("doc_id")).values() if payload.get("scope") in SCOPES
                  else (payload.get("doc_id"), payload.get("course_id") if payload.get("doc_id") is None else None)),
                src,
                (payload.get("tgt_term") or "").strip(),
                (payload.get("note") or "").strip(),
                payload.get("origin") or "manual",
                payload.get("status") or "approved",
                int(payload.get("frequency") or 0),
            ),
        )
        row = db.execute("SELECT * FROM glossary WHERE id=?", (cur.lastrowid,)).fetchone()
    bump_glossary_rev()
    return dict(row)


STATUSES = ("proposed", "approved", "rejected")


@router.post("/batch")
def batch_terms(payload: dict):
    """Several terms at once (the glossary panel's 全选): set their status, make them
    global or document-only, or delete them — in one transaction, one cache bump."""
    try:
        ids = sorted({int(i) for i in payload.get("ids") or []})
    except (TypeError, ValueError):
        raise HTTPException(400, "ids 必须是术语编号列表")
    if not ids:
        raise HTTPException(400, "没有选中术语")
    marks = ", ".join("?" for _ in ids)
    with get_db() as db:
        if payload.get("delete") is True:
            n = db.execute(f"DELETE FROM glossary WHERE id IN ({marks})", ids).rowcount
        else:
            fields: dict = {}
            if "status" in payload:
                if payload["status"] not in STATUSES:
                    raise HTTPException(400, "未知状态")
                fields["status"] = payload["status"]
            if payload.get("scope") in SCOPES:
                fields.update(_place(db, payload["scope"], payload.get("doc_id")))
            if not fields:
                raise HTTPException(400, "无更新字段")
            cols = ", ".join(f"{k}=?" for k in fields)
            n = db.execute(f"UPDATE glossary SET {cols} WHERE id IN ({marks})", (*fields.values(), *ids)).rowcount
    bump_glossary_rev()
    return {"changed": n}


@router.put("/{term_id}")
def update_term(term_id: int, payload: dict):
    fields = {}
    for key in ("src_term", "tgt_term", "note", "status", "frequency", "origin"):
        if key in payload:
            fields[key] = payload[key]
    # scope: "global" → every document; "course" → the course of doc_id; "doc" → doc_id alone
    if payload.get("scope") in SCOPES:
        with get_db() as db:
            fields.update(_place(db, payload["scope"], payload.get("doc_id")))
    if not fields:
        raise HTTPException(400, "无更新字段")
    cols = ", ".join(f"{k}=?" for k in fields)
    with get_db() as db:
        db.execute(f"UPDATE glossary SET {cols} WHERE id=?", (*fields.values(), term_id))
        row = db.execute("SELECT * FROM glossary WHERE id=?", (term_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "术语不存在")
    bump_glossary_rev()
    return dict(row)


@router.delete("/{term_id}")
def delete_term(term_id: int):
    with get_db() as db:
        db.execute("DELETE FROM glossary WHERE id=?", (term_id,))
    bump_glossary_rev()
    return {"ok": True}


@router.post("/import")
async def import_csv(file: UploadFile, doc_id: int | None = None, scope: str = "doc"):
    if scope == "global":
        doc_id = None
    raw = (await file.read()).decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(raw))
    rows = list(reader)
    if not rows:
        return {"imported": 0}
    start = 1 if rows and rows[0] and "src" in rows[0][0].lower() else 0
    imported = 0
    with get_db() as db:
        for r in rows[start:]:
            if len(r) < 2 or not r[0].strip():
                continue
            db.execute(
                "INSERT INTO glossary (doc_id, src_term, tgt_term, note, origin, status) VALUES (?, ?, ?, ?, 'import', 'approved')",
                (doc_id, r[0].strip(), r[1].strip(), r[2].strip() if len(r) > 2 else ""),
            )
            imported += 1
    bump_glossary_rev()
    return {"imported": imported}


@router.get("/export")
def export_csv(doc_id: int | None = None):
    with get_db() as db:
        if doc_id is None:
            rows = db.execute("SELECT * FROM glossary ORDER BY id").fetchall()
        else:
            rows = db.execute(f"SELECT * FROM glossary WHERE {FOR_DOC} ORDER BY id", (doc_id, doc_id)).fetchall()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["src", "tgt", "note", "status", "origin"])
    for r in rows:
        w.writerow([r["src_term"], r["tgt_term"], r["note"] or "", r["status"], r["origin"]])
    return Response(
        buf.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=glossary.csv"},
    )


@router.post("/extract-terms")
def extract_terms(doc_id: int):
    from ..services.glossary_extract import start_extract_terms

    with get_db() as db:
        doc = db.execute("SELECT id FROM documents WHERE id=?", (doc_id,)).fetchone()
    if doc is None:
        raise HTTPException(404, "文档不存在")
    return {"job_id": start_extract_terms(doc_id)}
