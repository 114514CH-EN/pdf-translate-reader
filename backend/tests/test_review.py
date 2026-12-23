"""复习: scheduling, which cards join by themselves, formula cards, questions kept from a page."""
from __future__ import annotations

import json
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.db import get_db
from app.services import review, srs, study
from app.services.texjson import loads

DAY = date.today().isoformat()


def later(n: int) -> str:
    return (date.today() + timedelta(days=n)).isoformat()


# ------------------------------------------------------------------ pieces
def test_waits_grow_and_a_lapse_brings_it_back():
    s, d = srs.first(srs.GOOD)
    waits = []
    for _ in range(5):
        w = srs.wait_days(s, srs.GOOD)
        waits.append(w)
        s, d = srs.after(s, d, w, srs.GOOD)
    assert waits == sorted(waits) and waits[0] <= 4 and waits[-1] > 60
    low, harder = srs.after(s, d, waits[-1], srs.AGAIN)
    assert low < s and harder > d and srs.wait_days(low, srs.AGAIN) == 1
    # answered the same day again: nothing is learned from that
    assert srs.after(10, 5, 0, srs.GOOD)[0] == pytest.approx(10)
    assert srs.recall(10, 10) == pytest.approx(0.9)


def test_latex_in_model_json():
    raw = '```json\n{"tex": "\\frac{a}{b} \\sigma \\theta \\times 2 \\neq \\{x\\}", "say": "一行\\n两行 \\"引\\" $\\nu$", "ok": "\\\\beta"}\n```'
    d = loads(raw)
    assert d["tex"] == r"\frac{a}{b} \sigma \theta \times 2 \neq \{x\}"
    assert d["say"] == '一行\n两行 "引" $\\nu$' and d["ok"] == r"\beta"
    assert loads("no json here") is None


def test_terms_are_found_as_words():
    assert review.term_re("sampling rate").search("Two Sampling\nrates are used")
    assert not review.term_re("rate").search("a moderate value")
    assert review.term_re("带宽").search("信号的带宽是")


def test_question_cleaning():
    q = study.clean_question({"q": "问", "options": ["A. 一", "B. 二", "C. 三"], "answer": "B", "why": "因为"})
    assert q["options"][q["answer"]] == "二" and sorted(q["options"]) == sorted(["一", "二", "三"])
    assert study.clean_question({"q": "问", "options": ["一", "二"], "answer": 7}) is None
    assert study.clean_question({"q": "问", "options": [], "answer": "开放"})["answer"] == "开放"
    assert study.clean_question({"q": "", "options": ["一", "二"], "answer": 0}) is None


# ------------------------------------------------------------------ through the API
def _pdf() -> bytes:
    d = fitz.open()
    pg = d.new_page()
    pg.insert_text((72, 72), "Sampling", fontsize=18)
    pg.insert_textbox(fitz.Rect(72, 100, 520, 300), (
        "The sampling rate is the number of samples taken every second. A Hann window reduces spectral leakage "
        "at the price of a wider main lobe."), fontsize=11)
    pg2 = d.new_page()
    pg2.insert_textbox(fitz.Rect(72, 72, 520, 300), "The bandwidth of a pulse grows when the pulse gets shorter.", fontsize=11)
    return d.tobytes()


FORMULA = {"cards": [{"name": "奈奎斯特条件", "tex": "$f_s \\\\ge 2B$", "why": "知道要采多快", "how": "$B$ 越大，$f_s$ 越大",
                      "parts": [{"sym": "f_s", "name": "采样率", "means": "每秒取几个点", "unit": "Hz"},
                                {"sym": "B", "name": "带宽", "means": "信号里最快的变化", "unit": "Hz"}]}]}
QUIZ = {"questions": [
    {"q": "采样率加倍，频谱副本的间隔怎样变？", "options": ["加倍", "减半", "不变", "消失"], "answer": 0, "why": "间隔就是采样率"},
    {"q": "汉宁窗的代价是什么？", "options": [], "answer": "主瓣变宽", "why": ""}]}


CALLS: list[int] = []


@pytest.fixture()
def client(monkeypatch):
    from app.main import app

    async def fake(cfg, messages, **kw):
        CALLS.append(1)
        return json.dumps(QUIZ if "self-test" in messages[0]["content"] else FORMULA, ensure_ascii=False).replace("\\\\\\\\", "\\\\")

    CALLS.clear()
    monkeypatch.setattr(study, "chat_completion", fake)
    with TestClient(app) as c:
        with get_db() as db:
            for t in ("documents", "glossary", "cards", "review_log"):
                db.execute(f"DELETE FROM {t}")
        c.put("/api/settings", json={"assistant": {"provider": "custom", "base_url": "http://x/v1", "api_key": "sk-a", "model": "m"}})
        doc = c.post("/api/documents", files={"file": ("d.pdf", _pdf(), "application/pdf")}).json()["doc_id"]
        yield c, doc
        c.delete(f"/api/documents/{doc}")


def _term(c, doc, src, tgt, **kw):
    return c.post("/api/glossary", json={"doc_id": doc, "src_term": src, "tgt_term": tgt, **kw}).json()


def test_terms_join_by_themselves(client):
    c, doc = client
    _term(c, doc, "bandwidth", "带宽")
    _term(c, doc, "sampling rate", "采样率", status="proposed")
    _term(c, doc, "impedance", "阻抗")  # not in this document
    _term(c, doc, "main lobe", "主瓣", status="rejected")
    r = c.get("/api/review/today", params={"day": DAY}).json()
    assert {x["front"] for x in r["cards"]} == {"bandwidth", "sampling rate"}
    rate = next(x for x in r["cards"] if x["front"] == "sampling rate")
    assert rate["context"].startswith("The sampling rate is") and rate["page_no"] == 1 and rate["back"] == "采样率"
    assert rate["next"] == {"1": 1, "2": 1, "3": 4}
    # asked twice on one day it is the same round, not a new one
    assert [x["id"] for x in c.get("/api/review/today", params={"day": DAY}).json()["cards"]] == [x["id"] for x in r["cards"]]

    g = c.post(f"/api/review/cards/{rate['id']}/grade", json={"grade": 3, "day": DAY}).json()
    assert g["days"] == 4 and g["due_on"] == later(4)
    now = c.get("/api/review/today", params={"day": DAY}).json()
    assert now["done"] == 1 and now["streak"] == 1 and [x["front"] for x in now["cards"]] == ["bandwidth"]
    assert now["ahead"][3] == {"day": later(4), "n": 1}
    # undo
    assert c.post("/api/review/undo", json={"log_id": g["log_id"]}).status_code == 200
    assert c.get("/api/review/today", params={"day": DAY}).json()["done"] == 0
    assert c.post("/api/review/undo", json={"log_id": g["log_id"]}).status_code == 400


def test_an_edited_or_deleted_term_is_followed(client):
    c, doc = client
    t = _term(c, doc, "bandwidth", "带宽")
    card = c.get("/api/review/today").json()["cards"][0]
    c.put(f"/api/glossary/{t['id']}", json={"tgt_term": "频带宽度"})
    assert c.get("/api/review/today").json()["cards"][0]["back"] == "频带宽度"
    c.delete(f"/api/glossary/{t['id']}")
    assert c.get("/api/review/today").json()["cards"] == []
    assert c.post(f"/api/review/cards/{card['id']}/grade", json={"grade": 3}).status_code == 404


def test_daily_limits(client):
    c, doc = client
    for w in ("samples", "second", "window", "spectral leakage", "price", "pulse", "bandwidth", "number"):
        _term(c, doc, w, f"译{w}")
    assert c.put("/api/review/prefs", json={"new_per_day": 3, "per_day": 5}).json() == {"per_day": 5, "new_per_day": 3}
    r = c.get("/api/review/today").json()
    assert len(r["cards"]) == 3
    for x in r["cards"]:
        c.post(f"/api/review/cards/{x['id']}/grade", json={"grade": 1})
    r = c.get("/api/review/today").json()
    assert r["cards"] == [] and r["done"] == 3
    assert len(c.get("/api/review/today", params={"more": 4}).json()["cards"]) == 4  # 再来几张
    c.put("/api/review/prefs", json={"new_per_day": 6, "per_day": 20})


def test_highlights(client):
    c, doc = client
    _term(c, doc, "spectral leakage", "频谱泄漏")
    mk = lambda **k: c.post("/api/highlights", json={"doc_id": doc, "page_no": 1, "pane": "src", "rects": [[72, 100, 300, 112]], **k}).json()
    a = mk(text="A Hann window reduces spectral leakage")
    b = mk(text="at the price of a wider main lobe.", note="窗函数的代价")
    mk(text="The sampling rate is the number")  # no term, no note, not translated: nothing to ask
    cards = {x["front"]: x for x in c.get("/api/review/today").json()["cards"] if x["kind"] == "highlight"}
    assert set(cards) == {"A Hann window reduces ____", "at the price of a wider main lobe."}
    gap = cards["A Hann window reduces ____"]
    assert gap["back"] == "spectral leakage" and gap["hint"] == "频谱泄漏" and gap["full"].endswith("leakage")
    assert cards["at the price of a wider main lobe."]["back"] == "窗函数的代价"
    c.delete(f"/api/highlights/{a['id']}")
    left = [x["front"] for x in c.get("/api/review/today").json()["cards"] if x["kind"] == "highlight"]
    assert left == ["at the price of a wider main lobe."]
    assert b["id"]


def test_formula_card(client):
    c, doc = client
    r = c.post(f"/api/documents/{doc}/formula-cards", json={"page_no": 1, "text": "f s ≥ 2 B", "bbox": [72, 100, 200, 114]})
    assert r.status_code == 200, r.text
    card = r.json()["cards"][0]
    assert card["tex"] == r"f_s \ge 2B" and len(card["parts"]) == 2 and card["image"]
    assert c.get(f"/api/review/cards/{card['id']}/image.png").headers["content-type"] == "image/png"
    assert c.get("/api/review/today").json()["cards"][0]["id"] == card["id"]  # made on purpose: asked first
    assert len(CALLS) == 1
    e = c.put(f"/api/review/cards/{card['id']}", json={"data": {"why": "改过"}}).json()
    assert e["why"] == "改过" and e["image"] and e["tex"] == card["tex"]
    assert c.put(f"/api/review/cards/{card['id']}", json={"data": {"tex": ""}}).status_code == 400
    c.put(f"/api/review/cards/{card['id']}", json={"state": "off"})
    assert c.get("/api/review/today").json()["cards"] == []
    assert c.get("/api/review/cards").json()[0]["state"] == "off"
    c.delete(f"/api/review/cards/{card['id']}")
    assert c.get("/api/review/cards").json() == []
    assert c.post(f"/api/documents/{doc}/formula-cards", json={"page_no": 99}).status_code == 400


def test_page_questions_are_kept(client):
    c, doc = client
    assert c.get(f"/api/documents/{doc}/quiz", params={"page_no": 1}).json() == {"cards": []}
    made = c.post(f"/api/documents/{doc}/quiz", json={"page_no": 1}).json()["cards"]
    assert len(made) == 2 and made[0]["options"][made[0]["answer"]] == "加倍" and made[1]["options"] == []
    assert [x["id"] for x in c.get(f"/api/documents/{doc}/quiz", params={"page_no": 1}).json()["cards"]] == [x["id"] for x in made]
    assert len(CALLS) == 1
    # right: kept with the page. Wrong: comes back tomorrow
    assert c.post(f"/api/review/cards/{made[0]['id']}/grade", json={"grade": 3, "day": DAY}).json()["due_on"] is None
    assert c.post(f"/api/review/cards/{made[1]['id']}/grade", json={"grade": 1, "day": DAY}).json()["due_on"] == later(1)
    assert c.get("/api/review/today", params={"day": DAY}).json()["cards"] == []
    tomorrow = c.get("/api/review/today", params={"day": later(1)}).json()
    assert [x["id"] for x in tomorrow["cards"]] == [made[1]["id"]]


def test_the_pets_quiz_reports_here(client):
    c, doc = client
    _term(c, doc, "bandwidth", "带宽")
    r = c.post("/api/review/terms", json={"doc_id": doc, "day": DAY, "items": [
        {"src": "Bandwidth", "right": False}, {"src": "unknown", "right": False}, {"src": "sampling rate", "right": True}]})
    assert r.json() == {"changed": 1} and c.get("/api/review/weak-terms").json() == ["bandwidth"]
    c.post("/api/review/terms", json={"doc_id": doc, "day": later(1), "items": [{"src": "bandwidth", "right": True}]})
    assert c.get("/api/review/weak-terms").json() == []


def test_deleting_a_page_or_document(client):
    c, doc = client
    made = c.post(f"/api/documents/{doc}/quiz", json={"page_no": 2}).json()["cards"]
    c.delete(f"/api/documents/{doc}/pages/1")
    with get_db() as db:
        assert db.execute("SELECT page_no FROM cards WHERE id=?", (made[0]["id"],)).fetchone()[0] == 1
    c.delete(f"/api/documents/{doc}/pages/1")  # the last page cannot go
    c.delete(f"/api/documents/{doc}")
    with get_db() as db:
        assert db.execute("SELECT COUNT(*) FROM cards").fetchone()[0] == 0
