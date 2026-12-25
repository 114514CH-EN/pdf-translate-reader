"""One rendering for each term, sentences that keep their full stop, notes that stay out of the
translation, and jobs that are found again. All texts are made up."""
from __future__ import annotations

import json
import threading

from test_translate_worker import app, doc, run  # noqa: F401 — `doc` is a fixture

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.db import get_db
from app.routers.documents import _mend_translations
from app.services import key_terms, prompts, translate_worker as tw
from app.services.sentence_split import close_sentences, join_units, sentence_units


def joined(src: str, tgts: list[str], lang: str = "zh") -> str:
    units = sentence_units(src)
    assert len(units) == len(tgts), units
    segs = [s for s, _ in units]
    return join_units(segs, close_sentences([u for _, u in units], segs, tgts, lang), lang)


def test_a_title_in_front_of_a_text_keeps_its_full_stop():
    assert joined("1.1.  Water level. Read the gauge every day.", ["1.1. 水位", "每天读一次水位表。"]) == "1.1. 水位。每天读一次水位表。"
    assert joined("See the plan (Sheet 2). Then start.", ["参见平面图（第 2 张）", "然后开始。"]) == "参见平面图（第 2 张）。然后开始。"
    assert joined("It holds {{m1}}. Then it is full.", ["它能装 {{m1}}", "然后就满了。"]) == "它能装 {{m1}}。然后就满了。"
    # nothing is added where a sentence is closed, or is the last
    assert joined("Stop! Is it on? Yes.", ["停！", "开着吗？", "是"]) == "停！开着吗？是"
    assert joined("The water. Read the gauge.", ["The water", "Read it."], "en") == "The water. Read it."


def test_an_abbreviation_with_a_space_before_its_dot_ends_nothing():
    assert len(sentence_units("Draw the two beds side by side (Fig . 4). Say which is larger.")) == 2


TEXTS = [
    "The drain valve sits below the tank. Close the drain valve before you fill it.",
    "A worn drain valve drips, and the rain gauge then shows too much.",
    "Read the rain gauge at noon. The drain valves are checked in spring.",
    "The rain gauge stands in the open. You must not move it, and you must not paint it.",
    "Nobody must not listen. Water the bean row.",
]


def test_phrases_that_come_back_are_found():
    assert key_terms.candidates(TEXTS) == ["drain valve", "rain gauge"]
    assert key_terms.candidates(TEXTS, {"rain gauge"}) == ["drain valve"]
    # a longer phrase stands for the shorter one inside it, unless that has a life of its own
    texts = [f"The slow water pump number {n} hums." for n in "abc"]
    assert key_terms.candidates(texts) == ["slow water pump number"]


def test_answers_about_terms_are_read_with_care():
    reply = json.dumps({"terms": [{"src": "Drain valve", "tgt": "排水阀（阀门）"}, {"src": "rain gauge", "tgt": "雨量计 / 雨量筒"},
                                  {"src": "never asked", "tgt": "没问过"}]}, ensure_ascii=False)
    assert key_terms.parse(reply, ["drain valve", "rain gauge"]) == [{"src": "drain valve", "tgt": "排水阀"}]


@pytest.fixture()
def long_doc():
    d = fitz.open()
    for pg in range(3):
        p = d.new_page()
        for i in range(9):
            p.insert_text((72, 80 + 60 * i), f"On day {pg * 9 + i + 1} the drain valve of the tank is opened by hand.", fontsize=11)
    client = TestClient(app)
    doc_id = client.post("/api/documents", files={"file": ("tank.pdf", d.tobytes(), "application/pdf")}).json()["doc_id"]
    yield doc_id
    client.delete(f"/api/documents/{doc_id}")


def model_that(asked: list, terms: dict):
    async def model(cfg, messages, **kw):
        asked.append(messages)
        if "terminology first" in messages[0]["content"]:
            return json.dumps({"terms": [{"src": k, "tgt": v} for k, v in terms.items()]}, ensure_ascii=False)
        import re
        ids = re.findall(r"<<<id=(\d+)", messages[1]["content"])
        return json.dumps({"translations": [{"id": int(i), "translation": "这一天用手打开水箱的排水阀。"} for i in ids]}, ensure_ascii=False)
    return model


def test_terms_are_settled_once_and_every_batch_is_told(monkeypatch, long_doc):
    asked: list = []
    row = run(monkeypatch, long_doc, model_that(asked, {"drain valve": "排水阀"}))
    assert row["status"] == "done"
    first, *batches = asked
    assert "- drain valve" in first[1]["content"] and len(batches) >= 3
    assert all("- drain valve = 排水阀" in m[1]["content"] for m in batches)
    # a passage done again later is told the same, without asking anew
    asked.clear()
    with get_db() as db:
        block = db.execute("SELECT id FROM blocks WHERE doc_id=? LIMIT 1", (long_doc,)).fetchone()["id"]
    run(monkeypatch, long_doc, model_that(asked, {}), scope="blocks", block_ids=[block], force=True)
    assert len(asked) == 1 and "drain valve = 排水阀" in asked[0][1]["content"]


def test_a_document_is_translated_without_settled_terms_if_that_fails(monkeypatch, long_doc):
    good = model_that([], {})

    async def model(cfg, messages, **kw):
        if "terminology first" in messages[0]["content"]:
            raise RuntimeError("no answer")
        return await good(cfg, messages, **kw)

    assert run(monkeypatch, long_doc, model)["status"] == "done"


def test_a_running_job_is_found_and_not_started_twice(monkeypatch, long_doc):
    go = threading.Event()
    good = model_that([], {})

    async def model(cfg, messages, **kw):
        import asyncio
        while not go.is_set():
            await asyncio.sleep(0.02)
        return await good(cfg, messages, **kw)

    monkeypatch.setattr(tw, "chat_completion", model)
    client = TestClient(app)
    ask = lambda **kw: client.post("/api/translate", json={"doc_id": long_doc, "scope": "doc", **kw}).json()["job_id"]  # noqa: E731
    job = ask()
    try:
        mine = [j for j in client.get("/api/jobs").json() if j["doc_id"] == long_doc]
        assert [j["id"] for j in mine] == [job] and mine[0]["status"] == "running"
        assert ask() == job and ask(only_missing=True) == job
        assert ask(force=True) != job  # everything anew is another matter
    finally:
        go.set()
    import time
    for _ in range(200):
        if not client.get("/api/jobs").json():
            break
        time.sleep(0.05)
    assert client.get("/api/jobs").json() == []


def test_the_note_of_a_glossary_entry_stays_out_of_the_translation():
    terms = [{"src_term": "Aims", "tgt_term": "目标", "note": "学习目的"}]
    text = prompts.build_translation_messages(
        batch=[{"id": 1, "text": "Aims", "type": "heading"}], domain_guess=None, doc_title="x", target_lang="zh", style="academic",
        glossary_terms=terms, summary=None, heading_trail=[], prev_digests=[])[1]["content"]
    assert "- Aims = 目标   [about the term: 学习目的]" in text and "目标 (学习目的)" not in text
    assert tw.without_notes("目标（学习目的）", "Aims", terms) == "目标"
    assert tw.without_notes("目标（见第 2 页）", "Aims (see page 2)", terms) == "目标（见第 2 页）"


def test_earlier_translations_are_mended(doc):  # noqa: F811
    with get_db() as db:
        a, b, c = [r["id"] for r in db.execute("SELECT id FROM blocks WHERE doc_id=? ORDER BY order_idx LIMIT 3", (doc,))]
        db.execute("UPDATE blocks SET text='Water level. Read the gauge.' WHERE id IN (?, ?)", (a, b))
        db.execute("UPDATE blocks SET text='Aims' WHERE id=?", (c,))
        db.execute("INSERT INTO glossary (doc_id, src_term, tgt_term, note, status) VALUES (?, 'Aims', '目标', '学习目的', 'proposed')", (doc,))
        for block, text, edited in ((a, "水位读水位表。", 0), (b, "水位读水位表。", 1), (c, "目标（学习目的）", 0)):
            db.execute("INSERT INTO translations (block_id, lang, text, edited) VALUES (?, 'zh', ?, ?)", (block, text, edited))
        for block in (a, b):
            tw.store_sentences(db, block, [("Water level.", "水位"), ("Read the gauge.", "读水位表。")])
        _mend_translations(db, doc)
        got = {r["block_id"]: r["text"] for r in db.execute("SELECT block_id, text FROM translations WHERE block_id IN (?, ?, ?)", (a, b, c))}
        assert got == {a: "水位。读水位表。", b: "水位读水位表。", c: "目标"}  # (the reader's own words are left alone)
        assert [r["tgt_text"] for r in db.execute("SELECT tgt_text FROM sentences WHERE block_id=? ORDER BY idx", (a,))] == ["水位。", "读水位表。"]
        db.execute("DELETE FROM glossary WHERE doc_id=?", (doc,))


def test_exported_table_text_stands_on_the_line_of_the_original():
    from pathlib import Path

    client = TestClient(app)
    plan = (Path(__file__).parent / "data" / "garden-plan.pdf").read_bytes()
    doc_id = client.post("/api/documents", files={"file": ("plan.pdf", plan, "application/pdf")}).json()["doc_id"]
    try:
        with get_db() as db:
            t = db.execute("SELECT id, text, meta_json FROM blocks WHERE doc_id=? AND type='table'", (doc_id,)).fetchone()
            rows = ["| 水位 | 水位 |", "| --- | --- |"] + ["| 水位 | 水位 |"] * 4
            db.execute("INSERT INTO translations (block_id, lang, text) VALUES (?, 'zh', ?)", (t["id"], "\n".join(rows)))
        out = client.post(f"/api/documents/{doc_id}/export", json={"format": "pdf_translated"})
        page = fitz.open("pdf", out.content)[0]
        at = sorted(s["origin"][1] for b in page.get_text("dict")["blocks"] for ln in b.get("lines", []) for s in ln["spans"] if "水位" in s["text"])
        want = sorted(c["bbox"][1] + c["base"] for c in json.loads(t["meta_json"])["cells"])
        assert len(at) == len(want) == 10 and max(abs(a - b) for a, b in zip(at, want)) < 0.6
    finally:
        client.delete(f"/api/documents/{doc_id}")


def test_dots_of_a_sequence_in_chinese():
    assert tw.tidy("因为 {{m1}}，.。。，{{m2}} 是", "zh") == "因为 {{m1}}，……，{{m2}} 是"
    assert tw.tidy("水桶 1，. . .，水桶 9", "zh").replace(" ", "") == "水桶1，……，水桶9"
    assert tw.tidy("range(1...9) 和 1.2.3", "zh") == "range(1...9) 和 1.2.3"


def test_a_table_cut_by_a_page_break_is_told_what_it_finishes(monkeypatch):
    def grid(p, y, rows):
        for i, r in enumerate(rows):
            for x, t in zip((78, 278), r):
                p.insert_text((x, y + 18 + 27 * i), t, fontsize=11)
        for i in range(len(rows) + 1):
            p.draw_line((72, y + 27 * i), (472, y + 27 * i))
        for x in (72, 272, 472):
            p.draw_line((x, y), (x, y + 27 * len(rows)))

    d = fitz.open()
    grid(d.new_page(), 640, [("Good", "Fair"), ("Every bed is watered.", "The beds are watered but are")])
    grid(d.new_page(), 60, [("", "only slightly too dry."), ("No weeds.", "Few weeds.")])
    client = TestClient(app)
    doc_id = client.post("/api/documents", files={"file": ("beds.pdf", d.tobytes(), "application/pdf")}).json()["doc_id"]
    asked: list = []

    async def model(cfg, messages, **kw):
        asked.append(messages[1]["content"])
        return '{"translations": []}'

    try:
        run(monkeypatch, doc_id, model)
        assert "cut by a page break" in asked[0] and "| Every bed is watered. | The beds are watered but are |" in asked[0].split("Blocks to translate")[0]
    finally:
        client.delete(f"/api/documents/{doc_id}")


def test_figures_and_titles_are_called_the_same_everywhere():
    assert tw.tidy("画出两块花圃（Fig. 2），再看 Figure 3 和 Table 1。", "zh") == "画出两块花圃（图 2），再看图 3 和表 1。"
    assert tw.tidy("把图存成 Fig 2.png，标题写 Fig. n。", "zh") == "把图存成 Fig 2.png，标题写 Fig. n。"
    assert tw.tidy("See Fig. 2.", "zh") == "See Fig. 2." and tw.tidy("Voir la Fig. 2 du jardin", "fr") == "Voir la Fig. 2 du jardin"
    assert tw.same_dash("练习 2：种花", "Exercise 2 – Planting") == "练习 2 – 种花"
    assert tw.same_dash("练习 2 – 种花", "Exercise 2 – Planting") == "练习 2 – 种花"
    assert tw.same_dash("注意：先浇水", "Note: water first") == "注意：先浇水" and tw.same_dash("练习 2：种花", "Exercise 2: Planting") == "练习 2：种花"


def test_repairs_run_once(doc):  # noqa: F811
    from app.routers import documents

    def put(text):
        with get_db() as db:
            b = db.execute("SELECT id FROM blocks WHERE doc_id=? ORDER BY order_idx LIMIT 1", (doc,)).fetchone()["id"]
            db.execute("INSERT OR REPLACE INTO translations (block_id, lang, text) VALUES (?, 'zh', ?)", (b, text))
        return b

    def now(b):
        with get_db() as db:
            return db.execute("SELECT text FROM translations WHERE block_id=? AND lang='zh'", (b,)).fetchone()["text"]

    with get_db() as db:
        db.execute("DELETE FROM settings WHERE key='mend_ver'")
    b = put("先看一下 Fig. 2。")
    documents._mend_once()
    assert now(b) == "先看一下图 2。"
    put("先看一下 Fig. 2。")
    documents._mend_once()
    assert now(b) == "先看一下 Fig. 2。"
