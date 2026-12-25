"""What a translation job does with answers that are not quite what was asked for."""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

import pymupdf as fitz
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from app.db import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import carry, prompts, translate_worker as tw  # noqa: E402
from app.services.sentence_split import join_units  # noqa: E402

PARAS = ["Alpha is the first made-up paragraph of this sheet.", "Beta is the second one of them all.",
         "Gamma follows as the third of the group.", "Delta closes the page as number four."]
ZH = {"Alpha": "阿尔法是第一段。", "Beta": "贝塔是第二段。", "Gamma": "伽马是第三段。", "Delta": "德尔塔是第四段。"}


@pytest.fixture()
def doc():
    d = fitz.open()
    p = d.new_page()
    for i, t in enumerate(PARAS):
        p.insert_text((72, 100 + 40 * i), t, fontsize=11)
    client = TestClient(app)
    doc_id = client.post("/api/documents", files={"file": ("made-up.pdf", d.tobytes(), "application/pdf")}).json()["doc_id"]
    yield doc_id
    client.delete(f"/api/documents/{doc_id}")


def asked(messages) -> list[tuple[int, str]]:
    return [(int(i), t.split()[0]) for i, t in re.findall(r"<<<id=(\d+)[^>]*>>>\n(.*)", messages[1]["content"])]


def answer(items) -> str:
    return json.dumps({"translations": [{"id": i, "translation": ZH[w]} for i, w in items]}, ensure_ascii=False)


def run(monkeypatch, doc_id: int, model, **params) -> dict:
    monkeypatch.setattr(tw, "chat_completion", model)
    job = tw.start_translate_job(doc_id, {"scope": "doc", **params})
    end = time.time() + 20
    while time.time() < end:
        with get_db() as db:
            row = dict(db.execute("SELECT * FROM jobs WHERE id=?", (job,)).fetchone())
        if row["status"] != "running":
            break
        time.sleep(0.03)
    return row


def translations(doc_id: int) -> list[str | None]:
    with get_db() as db:
        return [r[0] for r in db.execute("SELECT t.text FROM blocks b LEFT JOIN translations t ON t.block_id=b.id AND t.lang='zh'"
                                         " WHERE b.doc_id=? ORDER BY b.order_idx", (doc_id,))]


def test_a_forgotten_entry_is_asked_for_again(monkeypatch, doc):
    calls = []

    async def forgets(cfg, messages, **kw):
        items = asked(messages)
        calls.append([w for _, w in items])
        return answer([x for x in items if x[1] != "Gamma"] if len(items) > 1 else items)

    row = run(monkeypatch, doc, forgets)
    assert row["status"] == "done" and calls == [["Alpha", "Beta", "Gamma", "Delta"], ["Gamma"]]
    assert translations(doc) == list(ZH.values())


def test_an_answer_that_broke_off_keeps_what_is_there(monkeypatch, doc):
    calls = []

    async def breaks_off(cfg, messages, **kw):
        items = asked(messages)
        calls.append(len(items))
        text = answer(items)
        return text[: text.index("伽马") + 1] if len(calls) == 1 else text

    assert run(monkeypatch, doc, breaks_off)["status"] == "done"
    assert calls == [4, 2] and translations(doc) == list(ZH.values())


def test_a_batch_it_cannot_answer_is_tried_in_halves(monkeypatch, doc):
    async def small_only(cfg, messages, **kw):
        items = asked(messages)
        return answer(items) if len(items) <= 2 else "Here you go: the translations are"

    assert run(monkeypatch, doc, small_only)["status"] == "done"
    assert translations(doc) == list(ZH.values())


def test_only_what_is_missing(monkeypatch, doc):
    seen = []

    async def good(cfg, messages, **kw):
        seen.extend(w for _, w in asked(messages))
        return answer(asked(messages))

    with get_db() as db:
        ids = [r["id"] for r in db.execute("SELECT id FROM blocks WHERE doc_id=? ORDER BY order_idx", (doc,))]
        for i, key in ((ids[0], "of an older model"), (ids[1], carry.STALE)):
            db.execute("INSERT INTO translations (block_id, lang, text, cache_key) VALUES (?, 'zh', '旧的译文', ?)", (i, key))
        db.execute("UPDATE blocks SET meta_json=? WHERE id=?", (json.dumps({"keep": "refs"}), ids[3]))
    client = TestClient(app)
    est = client.get(f"/api/documents/{doc}/translate-estimate?missing=true").json()
    assert (est["blocks"], est["stale"], est["translated"], est["first_page"]) == (2, 1, 2, 1)
    assert client.get(f"/api/documents/{doc}/translate-estimate").json()["blocks"] == 3
    assert run(monkeypatch, doc, good, only_missing=True)["status"] == "done"
    assert seen == ["Beta", "Gamma"]
    # what is shown as printed is stored as it is, without asking the model
    assert translations(doc) == ["旧的译文", ZH["Beta"], ZH["Gamma"], PARAS[3]]
    assert client.get(f"/api/documents/{doc}/translate-estimate?missing=true").json()["blocks"] == 0
    # asked for by itself, it is translated
    seen.clear()
    run(monkeypatch, doc, good, scope="blocks", block_ids=[ids[3]], force=True)
    assert seen == ["Delta"] and translations(doc)[3] == ZH["Delta"]


def test_a_summary_is_no_translation():
    src = " ".join(["The river runs faster when the snow melts, because the water in the little streams grows as well."] * 3)
    assert tw.cut_short(src, "雪化的时候河水流得更快。", "zh")
    assert not tw.cut_short(src, "雪化的时候河水流得更快，因为小溪里的水也跟着多了起来。" * 3, "zh")
    assert not tw.cut_short("See Table 2.", "见表 2。", "zh")
    b = {"src": "One is here. Two is there.", "type": "paragraph", "units": ["One is here.", "Two is there."]}
    assert tw._item_cut_short(b, {"sentences": ["一在这里。", ""]}, "zh")


def test_labels_citations_and_spaces():
    reply = json.dumps({"translations": [{"id": 5, "sentences": ["[1] 第一句。", "[38] 的方法更好。", "第三句。"]}]}, ensure_ascii=False)
    assert prompts.parse_translation_items(reply, [5])[5]["sentences"] == ["第一句。", "[38] 的方法更好。", "第三句。"]
    assert join_units([0, 0, 0], ["Demo Institute.", "In Proc. of DEMO.", "第三句。"], "zh") == "Demo Institute. In Proc. of DEMO.第三句。"
    assert join_units([0, 0], ["第一句。", "第二句。"], "zh") == "第一句。第二句。"
    assert tw.tidy("设 X1，X2，。. . ，Xn", "zh") == "设 X1，X2，……，Xn" and tw.tidy("1, 2, . . . , n", "zh") == "1, 2, . . . , n"
