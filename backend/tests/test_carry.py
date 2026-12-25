"""Translations stay when a document is read again by a newer version (made-up documents)."""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

import pymupdf as fitz

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from app.db import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.routers.documents import _reextract_document  # noqa: E402
from app.services import carry  # noqa: E402
from app.services.sentence_split import split_sentences  # noqa: E402

LINES = [
    (100, "Task 1:"),
    (122, "1.1: The first hedge was planted with 30 bushes and is now 3 metres high. It was then"),
    (136, "cut on the whole length."),
    (158, "1.2: Both hedges were measured. The heights agree."),
]


def upload(client, lines=LINES):
    d = fitz.open()
    p = d.new_page()
    for y, t in lines:
        p.insert_text((72, y), t, fontsize=11)
    r = client.post("/api/documents", files={"file": ("made-up.pdf", d.tobytes(), "application/pdf")})
    return r.json()["doc_id"]


def as_one_block(doc_id: int, text: str, translation: str, pairs=(), edited=0) -> int:
    """The state an older version left: one block for the whole page."""
    with get_db() as db:
        rows = db.execute("SELECT id FROM blocks WHERE doc_id=? ORDER BY order_idx", (doc_id,)).fetchall()
        first = rows[0]["id"]
        for r in rows[1:]:
            db.execute("DELETE FROM blocks WHERE id=?", (r["id"],))
        db.execute("UPDATE blocks SET text=?, type='paragraph', meta_json='{}' WHERE id=?", (text, first))
        db.execute("INSERT INTO translations (block_id, lang, model, prompt_ver, text, edited, cache_key) VALUES (?, 'zh', 'demo', 'v2', ?, ?, 'k')",
                   (first, translation, edited))
        for i, (a, b) in enumerate(pairs):
            db.execute("INSERT INTO sentences (block_id, idx, src_text, tgt_text) VALUES (?,?,?,?)", (first, i, a, b))
        db.execute("INSERT INTO notes (doc_id, block_id, content) VALUES (?,?, 'mine')", (doc_id, first))
    return first


def after(doc_id: int):
    with get_db() as db:
        return [(r["text"].split("\n")[0][:8], r["t"], r["cache_key"]) for r in db.execute(
            "SELECT b.text, t.text AS t, t.cache_key FROM blocks b LEFT JOIN translations t ON t.block_id=b.id AND t.lang='zh'"
            " WHERE b.doc_id=? ORDER BY b.order_idx", (doc_id,))]


OLD = "\n".join(t for _, t in LINES)
WHOLE = "任务 1：1.1：第一道树篱种了 30 丛灌木，现在有 3 米高。随后整条都修剪过。1.2：两道树篱都量过。高度一致。"


def test_one_translation_for_three_paragraphs_is_taken_apart():
    client = TestClient(app)
    doc = upload(client)
    try:
        as_one_block(doc, OLD, WHOLE)
        _reextract_document(doc)
        assert after(doc) == [
            ("Task 1:", "任务 1：", None),
            ("1.1: The", "1.1：第一道树篱种了 30 丛灌木，现在有 3 米高。随后整条都修剪过。", None),
            ("1.2: Bot", "1.2：两道树篱都量过。高度一致。", None),
        ]
        with get_db() as db:  # the note stays with the text it was written on
            assert db.execute("SELECT b.text FROM notes n JOIN blocks b ON b.id=n.block_id WHERE n.doc_id=?", (doc,)).fetchone()[0] == "Task 1:"
    finally:
        client.delete(f"/api/documents/{doc}")


def test_sentence_pairs_go_to_their_paragraphs():
    client = TestClient(app)
    doc = upload(client)
    pairs = [("Task 1:", "任务一："),
             ("1.1: The first hedge was planted with 30 bushes and is now 3 metres high.", "1.1：第一道树篱。"),
             ("It was then cut on the whole length.", "然后修剪。"),
             ("1.2: Both hedges were measured.", "1.2：都量过了。"), ("The heights agree.", "高度一致。")]
    try:
        as_one_block(doc, OLD, "任务一：1.1：第一道树篱。然后修剪。1.2：都量过了。高度一致。", pairs)
        _reextract_document(doc)
        assert [t for _, t, _ in after(doc)] == ["任务一：", "1.1：第一道树篱。然后修剪。", "1.2：都量过了。高度一致。"]
        with get_db() as db:
            got = [(r[0][:8], r[1]) for r in db.execute(
                "SELECT s.src_text, s.tgt_text FROM sentences s JOIN blocks b ON b.id=s.block_id WHERE b.doc_id=? ORDER BY b.order_idx, s.idx", (doc,))]
        assert got == [(a[:8], b) for a, b in pairs]
    finally:
        client.delete(f"/api/documents/{doc}")


def test_what_no_translation_fits_is_offered_for_translation():
    client = TestClient(app)
    doc = upload(client)
    try:
        with get_db() as db:
            for r in db.execute("SELECT id, text FROM blocks WHERE doc_id=?", (doc,)).fetchall():
                db.execute("INSERT INTO translations (block_id, lang, text) VALUES (?, 'zh', '译文')", (r["id"],))
            db.execute("UPDATE blocks SET text='| something | else |' WHERE doc_id=? AND text LIKE '1.2%'", (doc,))
        _reextract_document(doc)
        est = client.get(f"/api/documents/{doc}/translate-estimate?missing=true").json()
        assert (est["blocks"], est["lost"], est["translated"]) == (1, 1, 2)
    finally:
        client.delete(f"/api/documents/{doc}")


def test_an_uncertain_cut_is_marked_and_an_edited_one_is_not():
    parts = ["The first paragraph of this page says a lot about the hedge and its row of 30 bushes.", "Short end."]
    texts, sure = carry.by_fit(parts, "短。这一段说了很多关于树篱的内容，它一共有 30 丛灌木。")
    assert not sure and len(texts) == 2 and all(texts)
    assert carry.by_fit(parts, "只有一句。") is None


def test_formulas_of_a_kept_translation_follow_the_new_reading():
    old = {"m1": {"id": "m1", "text": "x", "bbox": [10, 10, 16, 20]}, "m2": {"id": "m2", "text": "2", "bbox": [16, 6, 20, 12]},
           "m3": {"id": "m3", "text": ".", "bbox": [105, 10, 107, 20]}}
    new = [{"id": "m1", "text": "x2", "bbox": [10, 6, 20, 20]}]
    text, ok = carry.refit("其中 {{m1}}{{m2}} 等于 0{{m3}}1。", old, new, {"m1": "m1", "m2": "m1", "m3": "m1"})
    assert ok and text == "其中 {{m1}} 等于 0.1。"  # the decimal point is text again, not lost


def test_numbers_and_brackets_do_not_cut_sentences():
    assert split_sentences("（顺便说一句，门开着。）如果下雨，就把它关上。") == ["（顺便说一句，门开着。）", "如果下雨，就把它关上。"]
    assert split_sentences("The sum is a, b, . . . , z for all. In Proc. of the meeting it was new.") == [
        "The sum is a, b, . . . , z for all.", "In Proc. of the meeting it was new."]
    assert split_sentences("For each of these we use 64. The cost is small. See Section 2. It is short.") == [
        "For each of these we use 64.", "The cost is small.", "See Section 2.", "It is short."]
    assert split_sentences("Figure 1. Output against time. 2.1. The next item. 3. And one more.") == [
        "Figure 1. Output against time.", "2.1. The next item.", "3. And one more."]


def test_references_are_kept_as_printed():
    client = TestClient(app)
    refs = [f"[{i}] Anna Sample and Ben Example. Made-up paper number {i}. Demo Journal, 20{10 + i}." for i in range(1, 6)]
    doc = upload(client, [(100, "References")] + [(130 + 24 * i, t) for i, t in enumerate(refs)])
    try:
        with get_db() as db:
            rows = db.execute("SELECT id, text, meta_json FROM blocks WHERE doc_id=? ORDER BY order_idx", (doc,)).fetchall()
            assert [json.loads(r["meta_json"] or "{}").get("keep") for r in rows] == [None] + ["refs"] * 5
            for r in rows:
                db.execute("INSERT INTO translations (block_id, lang, text, edited) VALUES (?, 'zh', '一篇译文', ?)", (r["id"], r["text"].startswith("[3]")))
        _reextract_document(doc)
        got = [t for _, t, _ in after(doc)]
        assert got[1] == refs[0] and got[3] == "一篇译文"  # what the reader wrote stays
        # in the translated PDF they are the ones of the page, not a copy laid over it
        from app.services.export_pdf_inplace import export_translated_pdf

        out = export_translated_pdf(doc, Path(tempfile.mkdtemp()) / "zh.pdf", "zh")
        with fitz.open(out) as pdf:
            fonts = {sp["font"] for b in pdf[0].get_text("dict")["blocks"] for ln in b.get("lines", []) for sp in ln["spans"] if "[1]" in sp["text"]}
            assert fonts == {"Helvetica"}
    finally:
        client.delete(f"/api/documents/{doc}")
