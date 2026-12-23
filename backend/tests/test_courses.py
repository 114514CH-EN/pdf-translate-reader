"""课程: placing handouts, a course's own glossary, searching and asking across documents,
a week's notes, slides."""
from __future__ import annotations

import io
import json
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient

from app.db import get_db
from app.services import convert, course_chat, courses, pptx_simple


def _pdf(*pages: str) -> bytes:
    d = fitz.open()
    for t in pages:
        d.new_page().insert_textbox(fitz.Rect(72, 72, 520, 700), t, fontsize=11)
    return d.tobytes()


SENT: list[list[dict]] = []


@pytest.fixture()
def client(monkeypatch):
    from app.main import app

    async def words(cfg, messages, **kw):
        SENT.append(messages)
        return '{"words": ["aliasing", "混叠"]}'

    async def answer(cfg, messages, **kw):
        SENT.append(messages)
        for t in ("在 [1 p2] ", "首次出现，", "[3 p1] 再用到。"):
            yield t

    SENT.clear()
    monkeypatch.setattr(course_chat, "chat_completion", words)
    monkeypatch.setattr(course_chat, "chat_completion_stream", answer)
    with TestClient(app) as c:
        with get_db() as db:
            for t in ("documents", "courses", "course_messages", "glossary", "cards"):
                db.execute(f"DELETE FROM {t}")
        c.put("/api/settings", json={"assistant": {"provider": "custom", "base_url": "http://x/v1", "api_key": "sk-a", "model": "m"}})
        yield c


def _up(c, name: str, data: bytes, **form):
    r = c.post("/api/documents", files={"file": (name, data, "application/octet-stream")}, data=form)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("name,week", [
    ("Week 3 Tutorial", 3), ("EE201_wk03_notes", 3), ("W12 lab", 12), ("第三周/讲义", 3), ("第 11 周", 11), ("第十二周", 12),
    ("Lecture 5", None), ("sw2 board", None), ("Week 2/Week 4 recap", 4), ("2026 exam", None), ("weekly plan", None)])
def test_week_from_the_name(name, week):
    assert courses.guess_week(name) == week


def test_week_one_starts_on_a_monday():
    assert courses.monday("2026-10-01") == "2026-09-28"
    assert courses.week_dates("2026-09-28", 3) == ("2026-10-12", "2026-10-18")
    assert sorted(["Lecture 10", "Lecture 2"], key=courses.natural) == ["Lecture 2", "Lecture 10"]


@pytest.fixture()
def course(client):
    c = client
    cid = c.post("/api/courses", json={"name": "Signals", "start_on": "2026-10-01"}).json()["id"]
    a = _up(c, "Week 1 Sampling.pdf", _pdf("Sampling takes numbers at equal steps.", "Too slow a rate causes aliasing. Aliasing folds high tones down."), course_id=cid)
    b = _up(c, "Week 2 Filters.pdf", _pdf("A low-pass filter keeps slow changes."), course_id=cid)
    d = _up(c, "Week 3 Converters.pdf", _pdf("The filter in front of the converter prevents aliasing."), course_id=cid)
    other = _up(c, "Bread.pdf", _pdf("Aliasing is not a word bakers use."))
    return c, cid, [x["doc_id"] for x in (a, b, d, other)]


def test_placing_and_removing(course):
    c, cid, (a, b, d, other) = course
    rows = {r["id"]: r for r in c.get("/api/documents").json()}
    assert [(rows[i]["course_id"], rows[i]["week"]) for i in (a, b, d, other)] == [(cid, 1), (cid, 2), (cid, 3), (None, None)]
    assert c.get("/api/courses").json()[0] | {"created_at": ""} == {
        "id": cid, "name": "Signals", "start_on": "2026-09-28", "created_at": "", "docs": 3, "terms": 0}
    assert c.post("/api/courses", json={"name": "signals"}).status_code == 409
    assert c.post("/api/courses", json={"name": "  "}).status_code == 400
    assert c.post("/api/courses/place", json={"ids": [other], "course_id": cid, "week": 5}).json() == [{"id": other, "course_id": cid, "week": 5}]
    assert c.post("/api/courses/place", json={"ids": [b], "week": None}).json()[0]["week"] is None
    assert c.post("/api/courses/place", json={"ids": [b], "week": "auto"}).json()[0]["week"] == 2
    assert c.post("/api/courses/place", json={"ids": [b], "week": 99}).status_code == 400
    assert c.post("/api/courses/place", json={"ids": [other], "course_id": None}).json()[0] == {"id": other, "course_id": None, "week": None}
    c.delete(f"/api/courses/{cid}")
    assert all(r["course_id"] is None for r in c.get("/api/documents").json()) and len(c.get("/api/documents").json()) == 4


def test_the_same_file_twice(client):
    c = client
    cid = c.post("/api/courses", json={"name": "A"}).json()["id"]
    data = _pdf("one")
    first = _up(c, "x.pdf", data)
    with get_db() as db:
        db.execute("UPDATE documents SET file_hash=NULL")  # as imported by an older version
    again = _up(c, "x copy.pdf", data, course_id=cid, path="A/Week 4/x copy.pdf", dedupe="true")
    assert again["existing"] and again["doc_id"] == first["doc_id"]
    row = c.get("/api/documents").json()
    assert len(row) == 1 and (row[0]["course_id"], row[0]["week"]) == (cid, 4)
    assert not _up(c, "x.pdf", data)["existing"]  # asked for on purpose: a second copy
    many = _up(c, "y.pdf", _pdf("two"), course_id=cid, path="A/y.pdf", dedupe="true")["doc_id"]
    assert next(r for r in c.get("/api/documents").json() if r["id"] == many)["last_opened_at"] is None


def test_a_courses_glossary(course):
    c, cid, (a, b, d, other) = course
    t = c.post("/api/glossary", json={"doc_id": a, "scope": "course", "src_term": "aliasing", "tgt_term": "混叠"}).json()
    assert (t["doc_id"], t["course_id"]) == (None, cid)
    c.post("/api/glossary", json={"doc_id": b, "scope": "doc", "src_term": "filter", "tgt_term": "滤波器"})
    c.post("/api/glossary", json={"doc_id": b, "scope": "global", "src_term": "signal", "tgt_term": "信号"})
    names = lambda i: [(x["src_term"], x["scope"]) for x in c.get("/api/glossary", params={"doc_id": i}).json()]
    assert names(d) == [("aliasing", "course"), ("signal", "global")]
    assert names(b) == [("filter", "doc"), ("aliasing", "course"), ("signal", "global")]
    assert names(other) == [("signal", "global")]
    assert c.post("/api/glossary", json={"doc_id": other, "scope": "course", "src_term": "x", "tgt_term": "y"}).status_code == 400
    from app.services.translate_worker import _glossary_for_batch
    assert {x["src_term"] for x in _glossary_for_batch(d, "aliasing")} == {"aliasing", "signal"}
    assert {x["src_term"] for x in _glossary_for_batch(other, "aliasing")} == {"signal"}
    # one document's own entry wins over the course's
    c.post("/api/glossary", json={"doc_id": d, "scope": "doc", "src_term": "Aliasing", "tgt_term": "混淆"})
    assert [x["tgt_term"] for x in _glossary_for_batch(d, "aliasing") if x["src_term"].lower() == "aliasing"] == ["混淆"]
    r = c.post("/api/glossary/batch", json={"ids": [t["id"]], "scope": "doc", "doc_id": a}).json()
    assert r == {"changed": 1} and names(d)[-1] == ("signal", "global") and ("aliasing", "course") not in names(d)
    c.post("/api/glossary/batch", json={"ids": [t["id"]], "scope": "course", "doc_id": a})
    c.delete(f"/api/courses/{cid}")
    assert ("aliasing", "global") in names(other)


def test_search_across_documents(course):
    c, cid, (a, b, d, other) = course
    r = c.get("/api/library/search", params={"q": "aliasing", "course_id": cid}).json()
    assert [(x["doc_id"], x["total"], x["pages"]) for x in r["docs"]] == [(a, 2, [2]), (d, 1, [1])] and len(r["docs"][0]["hits"]) == 1
    assert r["docs"][0]["hits"][0]["match"] == "aliasing" and r["how"] == "phrase"
    assert {x["doc_id"] for x in c.get("/api/library/search", params={"q": "aliasing"}).json()["docs"]} == {a, d, other}
    scattered = c.get("/api/library/search", params={"q": "converter prevents filter", "course_id": cid}).json()
    assert scattered["how"] == "words" and [x["doc_id"] for x in scattered["docs"]] == [d]
    c.post("/api/notes", json={"doc_id": b, "page_no": 1, "content": "记得和 aliasing 对比"})
    mine = c.get("/api/library/search", params={"q": "aliasing", "course_id": cid}).json()["docs"]
    assert [h["field"] for x in mine if x["doc_id"] == b for h in x["hits"]] == ["note"]
    assert c.get("/api/library/search", params={"q": " "}).json()["docs"] == []


def test_asking_a_course(course):
    c, cid, (a, b, d, other) = course
    r = c.post("/api/library/chat", json={"message": "混叠在哪几讲出现过？", "course_id": cid})
    events = [x.split("\n") for x in r.text.strip().split("\n\n")]
    kinds = [e[0][7:] for e in events]
    assert kinds == ["words", "sources", "token", "token", "token", "done"]
    src = json.loads(events[1][1][6:])["sources"]
    assert [(s["n"], s["doc_id"], s["pages"]) for s in src] == [(1, a, [2]), (2, b, []), (3, d, [1])]
    prompt = SENT[-1][-1]["content"]
    assert "- aliasing: [1] pages 2 (2×); [3] pages 1 (1×)" in prompt and "bakers" not in prompt
    h = c.get("/api/library/chat", params={"course_id": cid}).json()
    assert [m["role"] for m in h] == ["user", "assistant"] and [s["doc_id"] for s in h[1]["sources"]] == [a, d]
    assert c.get("/api/library/chat").json() == []
    c.delete("/api/library/chat", params={"course_id": cid})
    assert c.get("/api/library/chat", params={"course_id": cid}).json() == []
    empty = c.post("/api/courses", json={"name": "Empty"}).json()["id"]
    assert "还没有文档" in c.post("/api/library/chat", json={"message": "x", "course_id": empty}).text


def test_notes_of_a_week(course):
    c, cid, (a, b, d, other) = course
    c.post("/api/highlights", json={"doc_id": a, "page_no": 2, "pane": "src", "rects": [[72, 72, 200, 84]], "text": "Aliasing folds high tones down", "note": "回不去"})
    c.post("/api/glossary", json={"doc_id": a, "src_term": "tone | pitch", "tgt_term": "音"})
    with get_db() as db:
        db.execute("INSERT INTO cards (kind, doc_id, page_no, data_json) VALUES ('formula', ?, 1, ?)", (a, json.dumps(
            {"name": "条件", "tex": "f_s \\ge 2B", "parts": [{"sym": "B", "name": "带宽", "means": "最快的变化", "unit": "Hz"}], "why": "要知道 $f_s$ 多大"})))
    r = c.post(f"/api/courses/{cid}/notes", json={"week": 1, "base": "http://127.0.0.1:8765", "text": True, "notion": True})
    md = r.text
    assert r.headers["x-kept"] == "2" and md.startswith("# Signals 第 1 周\n\n2026-09-28 至 2026-10-04")
    assert f"- “Aliasing folds high tones down”（[第 2 页](http://127.0.0.1:8765/?doc={a}&page=2)）\n  - 回不去" in md
    assert "$$f_s \\ge 2B$$" in md and "- $$B$$ 带宽（Hz）：最快的变化" in md and "要知道 $$f_s$$ 多大" in md
    assert "| tone \\| pitch | 音 |" in md and md.rstrip().endswith(f"- [Week 1 Sampling](http://127.0.0.1:8765/?doc={a})")
    whole = c.post(f"/api/courses/{cid}/notes", json={"week": None, "text": True}).text
    assert "**第 1 周**" in whole and "要知道 $f_s$ 多大" in whole
    assert "第 2 周" not in whole and "Week 2 Filters" in whole  # nothing kept from it: only its source is listed
    z = c.post(f"/api/courses/{cid}/notes", json={"week": 1, "zip": True})
    with zipfile.ZipFile(io.BytesIO(z.content)) as f:
        assert f.namelist() == ["Signals 第 1 周.md", "原文件/Week 1 Sampling.pdf"]
        assert "(原文件/Week%201%20Sampling.pdf)" in f.read("Signals 第 1 周.md").decode()
    assert c.post(f"/api/courses/{cid}/notes", json={"week": 9}).status_code == 404


# ------------------------------------------------------------------ slides
def make_pptx() -> bytes:
    """Two slides, written by hand: a title and bullets placed by the layout, a text box of its own."""
    ns = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
          ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"')
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

    def sp(ph: str, text: str, box: str = "") -> str:
        paras = "".join(f'<a:p><a:pPr lvl="{len(t) - len(t.lstrip(">"))}"/><a:r><a:t>{t.lstrip(">")}</a:t></a:r></a:p>' for t in text.split("|"))
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr>{box}</p:spPr>'
                f'<p:txBody><a:bodyPr/>{paras}</p:txBody></p:sp>')

    def xf(x, y, w, h):
        return f'<a:xfrm><a:off x="{x * 12700}" y="{y * 12700}"/><a:ext cx="{w * 12700}" cy="{h * 12700}"/></a:xfrm>'

    def part(tag, inner):
        return f'<?xml version="1.0"?><p:{tag} {ns}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>{inner}</p:spTree></p:cSld></p:{tag}>'

    def rels(*items):
        return ('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                + "".join(f'<Relationship Id="{i}" Type="{rel}/{t}" Target="{p}"/>' for i, t, p in items) + "</Relationships>")

    title, body = '<p:ph type="title"/>', '<p:ph idx="1"/>'
    files = {
        "ppt/presentation.xml": f'<?xml version="1.0"?><p:presentation {ns}><p:sldIdLst><p:sldId id="256" r:id="r1"/><p:sldId id="257" r:id="r2"/></p:sldIdLst>'
                                f'<p:sldSz cx="{960 * 12700}" cy="{540 * 12700}"/></p:presentation>',
        "ppt/_rels/presentation.xml.rels": rels(("r1", "slide", "slides/slide1.xml"), ("r2", "slide", "slides/slide2.xml")),
        "ppt/slides/slide1.xml": part("sld", sp(title, "Why a filter comes first") + sp(body, "Aliasing cannot be undone|>So it is stopped in time")),
        "ppt/slides/slide2.xml": part("sld", sp("", "A box of its own", xf(500, 300, 300, 60))),
        "ppt/slides/_rels/slide1.xml.rels": rels(("r1", "slideLayout", "../slideLayouts/slideLayout1.xml")),
        "ppt/slides/_rels/slide2.xml.rels": rels(("r1", "slideLayout", "../slideLayouts/slideLayout1.xml")),
        "ppt/slideLayouts/slideLayout1.xml": part("sldLayout", sp(title, "t", xf(40, 30, 800, 70)) + sp(body, "b", xf(40, 130, 800, 300))),
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        for k, v in files.items():
            z.writestr(k, v)
    return buf.getvalue()


def test_slides_without_an_office_program(client, monkeypatch):
    monkeypatch.setattr(convert, "find_soffice", lambda: None)
    monkeypatch.setattr(convert.sys, "platform", "linux")
    r = _up(client, "Week 2 slides.pptx", make_pptx())
    assert r["converted_by"] == convert.SIMPLE and "PPT" in r["warning"]
    with fitz.open(stream=pptx_simple.render(make_pptx())) as d:
        assert d.page_count == 2 and (d[0].rect.width, d[0].rect.height) == (960, 540)
        at = {b[4].strip(): b[:2] for b in d[0].get_text("blocks")}
        text = " ".join(at)
        assert "Aliasing cannot be undone" in text and "So it is stopped in time" in text
        assert next(v for k, v in at.items() if k.startswith("Why"))[1] < 60  # where the layout puts the title
        x, y = d[1].get_text("blocks")[0][:2]
        assert 495 < x < 515 and 295 < y < 325
    assert client.post("/api/documents", files={"file": ("a.pptx", b"not a deck", "")}).status_code == 400
    broken = client.post("/api/documents", files={"file": ("a.pptx", b"PK\x03\x04 nothing", "")})
    assert broken.status_code == 400 and "PPT" in broken.json()["detail"]
    assert "PowerPoint" in client.post("/api/documents", files={"file": ("a.ppt", b"\xd0\xcf\x11\xe0 old", "")}).json()["detail"]
