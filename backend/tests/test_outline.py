"""The outline of a document that has bookmarks of its own (Word and LaTeX write them): each
leads to its heading, not to the top of the page, and has the translation. Texts are made up."""
from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import get_db
from app.main import app
from app.services import paper_index


def block(id, page, y, text, type="heading", x=54.0, w=300.0, h=20.0):
    return {"id": id, "page_no": page, "order_idx": id, "type": type, "level": 1, "font_size": 14, "text": text, "bbox": [x, y, x + w, y + h]}


def outline(toc, blocks, tr=None, sizes=None):
    return paper_index.build(blocks, toc, tr or {}, sizes)["outline"]


def test_bookmarks_lead_to_their_headings():
    blocks = [block(1, 1, 90, "Before you start"), block(2, 1, 200, "2.1  Tools and\ngloves"), block(3, 1, 300, "Exercise 1 – Digging"),
              block(4, 1, 302, "[25 points]", x=470, w=80), block(5, 1, 330, "Before you start you should read this.", "paragraph")]
    got = outline([[1, "Before you start", 1, None], [2, "Tools and gloves", 1, None], [1, "Exercise 1 - Digging     [25 points]", 1, None]],
                  blocks, {1: "开始之前", 2: "工具和手套", 3: "练习 1：翻地", 4: "[25 分]"})
    assert [(o["block_id"], o["y"], o["title_zh"]) for o in got] == [
        (1, 90, "开始之前"), (2, 200, "工具和手套"), (3, 300, "练习 1：翻地 [25 分]")]
    assert got[2]["title"] == "Exercise 1 - Digging [25 points]"


def test_two_sections_of_one_name_and_a_page_break():
    blocks = [block(1, 1, 90, "Notes"), block(2, 1, 500, "Notes"), block(3, 2, 60, "Eﬃcient watering")]
    got = outline([[1, "Notes", 1, None], [1, "Notes", 1, None], [1, "Efficient watering", 1, None]], blocks)
    assert [(o["block_id"], o["page"]) for o in got] == [(1, 1), (2, 1), (3, 2)]


def test_a_bookmark_without_its_heading_uses_its_own_height():
    blocks = [block(1, 1, 100, "Roses"), block(2, 1, 600, "Beans")]
    toc = lambda f: [[1, "Roses", 1, f(98)], [1, "A title set as a picture", 1, f(400)], [1, "Beans", 1, f(598)]]  # noqa: E731
    sizes = {1: [595, 842]}
    assert [o["y"] for o in outline(toc(lambda y: y), blocks, None, sizes)] == [100, 400, 600]  # measured from the top
    assert [o["y"] for o in outline(toc(lambda y: 842 - y), blocks, None, sizes)] == [100, 400, 600]  # or from the bottom
    assert [o["y"] for o in outline(toc(lambda y: None), blocks, None, sizes)] == [100, 0, 600]


def test_a_title_that_runs_into_its_text_takes_no_translation():
    got = outline([[2, "Dominant weeds", 1, None]], [block(1, 1, 90, "Dominant weeds. Find them and pull them out.", "paragraph")], {1: "主要杂草。找到并拔掉它们。"})
    assert got[0]["block_id"] == 1 and got[0]["title_zh"] == ""


@pytest.fixture()
def book():
    client = TestClient(app)
    pdf = (Path(__file__).parent / "data" / "garden-book.pdf").read_bytes()
    doc_id = client.post("/api/documents", files={"file": ("book.pdf", pdf, "application/pdf")}).json()["doc_id"]
    yield client, doc_id
    client.delete(f"/api/documents/{doc_id}")


def test_a_document_with_bookmarks(book):
    client, doc_id = book
    with get_db() as db:
        for r in db.execute("SELECT id, text FROM blocks WHERE doc_id=? AND type='heading'", (doc_id,)).fetchall():
            db.execute("INSERT INTO translations (block_id, lang, text) VALUES (?, 'zh', ?)", (r["id"], "中文 " + r["text"]))
    got = client.get(f"/api/documents/{doc_id}/paper-index").json()["outline"]
    assert len(got) == 12 and all(o["block_id"] and o["title_zh"].startswith("中文") for o in got)
    assert [o["page"] for o in got] == [1, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5]
    first = [o["y"] for o in got if o["page"] == 1]
    assert first == sorted(first) and len(set(first)) == 5 and first[0] > 60
