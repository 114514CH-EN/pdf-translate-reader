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
