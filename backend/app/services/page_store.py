"""Writing what was extracted from one page into the database."""
from __future__ import annotations

import json

from .structure import build_blocks


def insert_blocks(db, doc_id: int, page_id: int, page_no: int, payload: dict) -> int:
    blocks = build_blocks(payload, page_no)
    for b in blocks:
        db.execute(
            "INSERT INTO blocks (doc_id, page_id, page_no, order_idx, type, level,"
            " bbox_json, style_json, meta_json, text, font_size, bold, list_marker, stable_key)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                doc_id,
                page_id,
                b["page_no"],
                b["order_idx"],
                b["type"],
                b["level"],
                json.dumps(b["bbox"]),
                json.dumps(b["style"], ensure_ascii=False),
                json.dumps(b["meta"], ensure_ascii=False),
                b["text"],
                b["font_size"],
                b["bold"],
                b["list_marker"],
                b["stable_key"],
            ),
        )
    return len(blocks)


def mark_references(db, doc_id: int) -> int:
    """The list of references stays as it is printed: names, titles and journals are looked up in
    the original wording, and set anew its entries lost their numbers and ran into each other.
    Its blocks get meta.keep; a reader who wants one translated can still ask for that block."""
    from .paper_index import reference_list

    rows = db.execute(
        "SELECT id, page_no, order_idx, type, level, text, bbox_json, meta_json FROM blocks WHERE doc_id=?"
        " ORDER BY page_no, order_idx", (doc_id,)).fetchall()
    blocks = [{**dict(r), "bbox": json.loads(r["bbox_json"] or "[0,0,0,0]")} for r in rows]
    keep = {b["id"] for b in reference_list(blocks)}
    for b in blocks:
        meta = json.loads(b["meta_json"] or "{}")
        if (b["id"] in keep) == (meta.get("keep") == "refs"):
            continue
        if b["id"] in keep:
            meta["keep"] = "refs"
        else:
            meta.pop("keep")
        db.execute("UPDATE blocks SET meta_json=? WHERE id=?", (json.dumps(meta, ensure_ascii=False), b["id"]))
    return len(keep)
