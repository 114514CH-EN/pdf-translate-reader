"""扫描版 PDF: pages that are only pictures are read on this computer, then behave like any other."""
from __future__ import annotations

import io
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np
import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.config import UPLOAD_DIR
from app.db import get_db
from app.services import ocr, page_assets, scan, scan_job
from app.services.structure import build_blocks

pytestmark = pytest.mark.skipif(not ocr.available(), reason="no text recognition models")

W, H = 420, 480
BODY = ("A narrow pulse has a wide spectrum, and a wide\npulse has a narrow one. The product of both\n"
        "widths can never be smaller than a constant.")


def _sheet(kind: str = "plain", page: int = 1) -> fitz.Document:
    d = fitz.open()
    p = d.new_page(width=W, height=H)
    p.insert_text((40, 60), f"{page} Pulses and spectra", fontsize=17, fontname="hebo")
    p.insert_text((40, 92), BODY, fontsize=11.5, fontname="tiro", lineheight=1.3)
    if kind == "table":
        for y in (170, 192, 214):
            p.draw_line((60, y), (340, y), width=0.8)
        for x in (60, 200, 340):
            p.draw_line((x, 170), (x, 214), width=0.8)
        for x, y, t in ((66, 185, "Material"), (206, 185, "Colour"), (66, 207, "Copper"), (206, 207, "Reddish brown")):
            p.insert_text((x, y), t, fontsize=10)
    if kind == "figure":
        p.draw_line((80, 200), (80, 330), width=1.5)
        p.draw_line((80, 330), (320, 330), width=1.5)
        p.draw_bezier((80, 210), (130, 300), (200, 322), (318, 326), color=(0.7, 0.1, 0.1), width=2)
        p.insert_text((120, 366), "Figure 1: The voltage falls quickly at first.", fontsize=10)
    p.insert_text((40, 420), "Keep this rule in mind when a filter is designed.", fontsize=11.5, fontname="tiro")
    return d


def _picture(d: fitz.Document, lean: float = 0.0, turn: int = 0, paper=(248, 244, 234), n: int = 0) -> Image.Image:
    px = d[n].get_pixmap(dpi=170, alpha=False)
    a = np.asarray(Image.frombytes("RGB", (px.width, px.height), px.samples)).astype(np.float32) * np.array(paper) / 255
    a += np.random.default_rng(1).normal(0, 4, (*a.shape[:2], 1))
    img = Image.fromarray(a.clip(0, 255).astype(np.uint8))
    if lean:
        img = img.rotate(-lean, resample=Image.BICUBIC, fillcolor=paper)
    return img.rotate(turn, expand=True) if turn else img


def _pdf(*pictures: Image.Image) -> bytes:
    d = fitz.open()
    for img in pictures:
        k = 72 / 170
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=85)
        p = d.new_page(width=img.width * k, height=img.height * k)
        p.insert_image(p.rect, stream=buf.getvalue())
    return d.tobytes()


def _read(img: Image.Image) -> dict:
    return scan.read_page(fitz.open(stream=_pdf(img), filetype="pdf")[0])


def _blocks(d: dict) -> list[dict]:
    return build_blocks(scan.payload(d), 1)


def test_what_is_a_scan():
    text = _sheet()
    assert not scan.is_scan(text[0])
    pdf = fitz.open(stream=_pdf(_picture(text)), filetype="pdf")
    assert scan.is_scan(pdf[0])
    pdf[0].insert_text((40, 60), "Words a scanner has put under its picture, not to be seen", render_mode=3)
    assert scan.is_scan(pdf[0])  # the hidden text of a scanner is no text
    pdf[0].insert_text((40, 60), "but a slide with a picture behind it and words on top is one")
    assert not scan.is_scan(pdf[0])
    stamped = fitz.open(stream=_pdf(_picture(text)), filetype="pdf")
    stamped[0].insert_text((200, 474), "Page 12 of 340, library copy", fontsize=7)
    assert scan.is_scan(stamped[0])  # small print in the margin does not make it a text page
    titled = fitz.open(stream=_pdf(_picture(text)), filetype="pdf")
    titled[0].insert_text((60, 200), "Thank you", fontsize=40)
    assert not scan.is_scan(titled[0])  # a slide: a photo with its title on top
    empty = fitz.open()
    assert not scan.is_scan(empty.new_page())


def test_reads_a_page_with_its_structure():
    b = _blocks(_read(_picture(_sheet())))
    assert [x["type"] for x in b] == ["heading", "paragraph", "paragraph"]
    assert b[0]["text"] == "1 Pulses and spectra" and b[0]["bold"]
    assert b[1]["text"] == BODY
    assert abs(b[1]["font_size"] - 11.5) <= 1 and abs(b[0]["font_size"] - 17) <= 1.5
    x0, y0, x1, _ = b[1]["bbox"]
    assert abs(x0 - 40) < 2 and 78 < y0 < 86 and x1 < 300


@pytest.mark.parametrize("lean,turn", [(1.6, 0), (-0.9, 0), (0, 90), (0, 180), (0, 270)])
def test_straightens_pages(lean, turn):
    d = _read(_picture(_sheet(), lean, turn))
    assert abs(d["lean"] - lean) <= 0.15
    assert d["turn"] == (360 - turn) % 360
    assert _blocks(d)[1]["text"] == BODY
    # and so is the page of the PDF, with the words where they are seen
    pdf = fitz.open(stream=_pdf(_picture(_sheet(), lean, turn)), filetype="pdf")
    scan.apply(pdf, 1, d)
    page = pdf[0]
    assert abs(page.rect.width - W) < 3 and abs(page.rect.height - H) < 3
    hit = page.search_for("wide spectrum")[0]
    assert abs(hit.y1 - 95) < 4 and 100 < hit.x0 < 180
    again = scan.read_page(page)
    assert again["turn"] == 0 and abs(again["lean"]) <= 0.15


def test_table_and_figure():
    d = _read(_picture(_sheet("table")))
    t = next(x for x in _blocks(d) if x["type"] == "table")
    assert d["figures"] == [] and t["meta"]["n_rows"] == t["meta"]["n_cols"] == 2
    assert [c["text"] for c in t["meta"]["cells"]] == ["Material", "Colour", "Copper", "Reddish brown"]
    assert all(abs(a - b) < 2.5 for a, b in zip(t["bbox"], (60, 170, 340, 214)))
    lines = [ln for ln in d["lines"] if ln["box"][1] < 168 or ln["box"][1] > 214] + [
        {**d["lines"][0], "text": "across both columns", "words": [], "box": [90, 177, 310, 186], "base": 185}]
    merged = _blocks({**d, "lines": lines})  # a cell that spans two columns: no table is better than a wrong one
    assert not any(x["type"] == "table" for x in merged) and any(x["text"] == "across both columns" for x in merged)
    d = _read(_picture(_sheet("figure")))
    assert len(d["figures"]) == 1
    x0, y0, x1, y1 = d["figures"][0]
    assert x0 <= 82 and y0 <= 204 and x1 >= 314 and 326 < y1 < 352
    assert any(x["text"].startswith("Figure 1: The voltage") for x in _blocks(d))


LEFT = ("Every signal can be seen in", "two ways. Over time it shows", "when something happens. Over", "frequency it shows how fast",
        "things change. Nothing is lost", "between the two views.")
RIGHT = ("Filters are easier to describe", "over frequency. A low-pass", "filter keeps the slow parts of", "a signal and removes the fast",
         "ones, whatever the signal is", "that comes in.")


def test_columns_below_a_wide_paragraph():
    """Two columns on a part of the page only, one column starting a new paragraph."""
    d = fitz.open()
    p = d.new_page(width=W, height=H)
    p.insert_text((40, 60), "Two views of a signal", fontsize=17, fontname="hebo")
    p.insert_text((40, 90), "This page begins with a paragraph that runs across the whole of it,\nand goes on in two columns.",
                  fontsize=11, fontname="tiro", lineheight=1.25)
    p.insert_text((40, 150), "\n".join(LEFT), fontsize=11, fontname="tiro", lineheight=1.2)
    p.insert_text((230, 150), "\n".join(RIGHT), fontsize=11, fontname="tiro", lineheight=1.2)
    p.insert_text((40, 236), "A last line under both of them ends the page.", fontsize=11, fontname="tiro")
    texts = [b["text"].replace("\n", " ") for b in _blocks(_read(_picture(d)))]
    assert " ".join(LEFT) in texts and " ".join(RIGHT) in texts
    assert texts.index(" ".join(LEFT)) < texts.index(" ".join(RIGHT))
    assert any(t.startswith("This page begins") and t.endswith("two columns.") for t in texts)


def test_a_photo_is_not_taken_for_a_leaning_page():
    img = _picture(_sheet())
    dr = ImageDraw.Draw(img)
    for i in range(14):  # a striped roof, say: many parallel edges that lean
        dr.line([(60, 560 + i * 24), (930, 560 + i * 24 - 60)], fill=(60, 50, 50), width=9)
    d = _read(img)
    assert abs(d["lean"]) <= 0.15 and any(b["text"] == BODY for b in _blocks(d))


def test_formulas_keep_their_picture():
    s = _sheet()
    p = s[0]
    p.insert_text((40, 200), "The gain at 3 Hz is found from", fontsize=11.5, fontname="tiro")
    p.insert_text((150, 236), "\u0394\u03c9 = \u03b1\u03b2 + \u222b", fontsize=15, fontname="F", fontfile=_symbols())
    d = _read(_picture(s))
    kinds = [b for b in _blocks(d) if b["type"] == "formula"]
    assert len(kinds) == 1 and "{{m" in kinds[0]["meta"]["ph"]
    x0, y0, x1, y1 = kinds[0]["bbox"]
    assert 140 < x0 < 152 and x1 > 200 and y0 < 230 < y1


def _symbols() -> str:
    for f in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf"):
        if Path(f).exists():
            return f
    pytest.skip("no font with Greek letters")
    return ""


def _scribbles() -> Image.Image:
    img = Image.new("RGB", (992, 1133), (250, 248, 240))
    dr = ImageDraw.Draw(img)
    rng = np.random.default_rng(2)
    for y in range(120, 1000, 70):  # scribbles
        pts = [(80 + i * 9, y + int(v)) for i, v in enumerate(rng.normal(0, 13, 85))]
        dr.line(pts, fill=(30, 30, 90), width=3)
    return img


def test_handwriting_is_left_alone():
    d = _read(_scribbles())
    assert d["lines"] == [] or len(_blocks(d)) <= 2


@pytest.fixture()
def client():
    from app.main import app

    with TestClient(app) as c:
        with get_db() as db:
            db.execute("DELETE FROM documents")
        yield c
        for i in list(scan_job._jobs):
            scan_job.forget(i)


def _up(c, data: bytes) -> dict:
    r = c.post("/api/documents", files={"file": ("Handout.pdf", data, "application/pdf")})
    assert r.status_code == 200, r.text
    return r.json()


def _wait(c, i: int, limit: float = 90) -> dict:
    t = time.time()
    while time.time() - t < limit:
        s = c.get(f"/api/documents/{i}/scan").json()
        if s["state"] not in ("running", "stopping"):
            return s
        time.sleep(0.2)
    raise AssertionError(s)


def _dark(png: bytes, box, k: float) -> float:
    a = np.asarray(Image.open(io.BytesIO(png)).convert("L"))
    return float((a[int(box[1] * k):int(box[3] * k), int(box[0] * k):int(box[2] * k)] < 120).mean())


def test_a_scanned_document_from_import_to_export(client, tmp_path):
    s = fitz.open()
    for n in (1, 2, 3):
        s.insert_pdf(_sheet("table" if n == 2 else "plain", n))
    s_mixed = fitz.open(stream=_pdf(_picture(s, n=0), _picture(s, 1.2, n=1), _picture(s, n=2)), filetype="pdf")
    s_mixed.new_page(width=W, height=H).insert_text((40, 80), "This page has real text on it.")
    up = _up(client, s_mixed.tobytes())
    i = up["doc_id"]
    assert up["warning"] is None and up["scanned"] == 3
    # while it is being read, pages stay where they are
    assert client.get(f"/api/documents/{i}/scan?page=3").json()["state"] == "running"
    assert client.delete(f"/api/documents/{i}/pages/1").status_code == 409
    done = _wait(client, i)
    assert done["state"] == "done" and done["total"] == done["done"] == 3 and done["unread"] == [] and done["number"] >= 1
    assert done["pages"] == [1, 2, 3]
    assert client.get(f"/api/documents/{i}/scan?since={done['number']}").json()["pages"] == []

    page = client.get(f"/api/documents/{i}/pages/2/blocks").json()
    body = next(b for b in page["blocks"] if b["text"] == BODY)
    assert next(b for b in client.get(f"/api/documents/{i}/pages/4/blocks").json()["blocks"])["text"].startswith("This page has real")
    # the page without its writing, but with the rules of its table
    bg = client.get(page["background"])
    assert bg.headers["content-type"] == "image/jpeg"
    orig = client.get(page["original"])
    assert _dark(orig.content, body["bbox"], 3) > 0.04 > 0.002 > _dark(bg.content, body["bbox"], 2)
    assert _dark(bg.content, (62, 167, 338, 173), 2) > 0.05
    # the words can be found in the PDF itself
    pdf = fitz.open(stream=client.get(f"/api/documents/{i}/file").content, filetype="pdf")
    assert pdf[1].search_for("narrow pulse") and pdf[3].search_for("real text")

    # exported with its translation in place: the old writing is gone from the picture
    from app.services.export_pdf_inplace import export_translated_pdf

    with get_db() as db:
        db.execute("INSERT INTO translations (block_id, lang, model, prompt_ver, text) VALUES (?, 'zh', 'm', 'v', '短。')", (body["id"],))
    out = export_translated_pdf(i, tmp_path / "x.pdf", "zh")
    e = fitz.open(out)[1]
    x0, y0, x1, y1 = body["bbox"]
    k = 2.0
    png = e.get_pixmap(matrix=fitz.Matrix(k, k)).tobytes("png")
    assert _dark(png, (x0 + 60, y0, x1, y1), k) < 0.002
    assert "短" in e.get_text() and "narrow pulse" not in e.get_text()
    assert _dark(png, (40, 410, 260, 424), k) > 0.03  # what was not translated is still there

    # re-reading the document keeps it, and moving pages takes the reading along
    assert client.post(f"/api/documents/{i}/reextract").json()["kept_translations"] == 1
    assert client.post(f"/api/documents/{i}/pages/2/move", json={"to": 1}).status_code == 200
    first = client.get(f"/api/documents/{i}/pages/1/blocks").json()
    assert next(b for b in first["blocks"] if b["text"] == BODY)["translation"] == "短。"
    assert _dark(client.get(first["background"]).content, body["bbox"], 2) < 0.002
    assert client.delete(f"/api/documents/{i}/pages/1").status_code == 200
    assert client.get(f"/api/documents/{i}/scan").json()["total"] == 2
    assert client.post(f"/api/documents/{i}/reextract").status_code == 200
    assert client.get(f"/api/documents/{i}/pages/1/blocks").json()["blocks"][0]["text"] == "1 Pulses and spectra"
    # the same file is still known by what it was when it was imported
    r = client.post("/api/documents", files={"file": ("Copy.pdf", s_mixed.tobytes(), "application/pdf")}, data={"dedupe": "true"})
    assert r.status_code == 200


def test_stopping_and_going_on(client):
    pics = [_picture(_sheet(page=n)) for n in (1, 2, 3)]
    i = _up(client, _pdf(*pics))["doc_id"]
    s = client.delete(f"/api/documents/{i}/scan").json()
    assert s["state"] in ("stopping", "offer", "declined")
    s = _wait(client, i)
    assert s["state"] in ("offer", "declined") and s["done"] < 3
    # a restart does not begin again by itself what the reader has stopped
    scan_job.resume()
    time.sleep(0.4)
    assert not scan_job.busy(i)
    # text boxes the reader has put on a page stay on it
    client.post(f"/api/documents/{i}/pages/3/blocks", json={"text": "my own words", "bbox": [50, 300, 200, 330]})
    assert client.post(f"/api/documents/{i}/scan?page=3").json()["state"] == "running"
    assert _wait(client, i)["state"] == "done"
    texts = [b["text"] for b in client.get(f"/api/documents/{i}/pages/3/blocks").json()["blocks"]]
    assert "my own words" in texts and BODY in texts
    assert client.post(f"/api/documents/{i}/scan").status_code == 400
    # one that was interrupted goes on after a restart
    scan._side(UPLOAD_DIR / str(i), 2).unlink()
    st = scan.load_state(UPLOAD_DIR / str(i))
    scan.save_state(UPLOAD_DIR / str(i), {**st, "on": True})
    scan_job.resume()
    time.sleep(0.4)
    assert _wait(client, i)["state"] == "done" and scan.was_read(UPLOAD_DIR / str(i), 2)
    pdf = fitz.open(stream=client.get(f"/api/documents/{i}/file").content, filetype="pdf")
    assert len(pdf[1].search_for("narrow pulse")) == 1  # its words are in there once, not twice


def test_an_older_document_gets_an_offer(client, monkeypatch):
    monkeypatch.setattr(ocr, "available", lambda: False)
    up = _up(client, _pdf(_picture(_sheet())))
    assert "扫描" in up["warning"] and up["scanned"] == 0
    i = up["doc_id"]
    assert client.get(f"/api/documents/{i}/scan").json()["state"] == "unavailable"
    assert client.post(f"/api/documents/{i}/scan").status_code == 503
    monkeypatch.undo()
    (UPLOAD_DIR / str(i) / "scan" / "state.json").unlink()  # imported before there was any of this
    s = client.get(f"/api/documents/{i}/scan").json()
    assert s["state"] == "offer" and s["total"] == 1
    assert client.delete(f"/api/documents/{i}/scan").json()["state"] == "declined"
    assert json.loads((UPLOAD_DIR / str(i) / "scan" / "state.json").read_text())["no"] is True
    normal = _up(client, _sheet().tobytes())
    assert normal["scanned"] == 0 and client.get(f"/api/documents/{normal['doc_id']}/scan").json()["state"] == "none"


def test_pages_without_print_stay_pictures(client):
    i = _up(client, _pdf(_picture(_sheet()), Image.new("RGB", (992, 1133), (90, 120, 150))))["doc_id"]
    s = _wait(client, i)
    assert s["state"] == "done" and s["done"] == 2 and s["unread"] == []  # a photo is no failure
    kinds = [b["type"] for b in client.get(f"/api/documents/{i}/pages/2/blocks").json()["blocks"]]
    assert kinds == ["image"]  # as before there was any of this: its text can still be asked for
    assert client.post(f"/api/documents/{i}/reextract").status_code == 200
    assert client.get(f"/api/documents/{i}/scan").json()["state"] == "done"


def test_one_picture_in_a_long_document_is_not_worth_a_question(client):
    d = fitz.open(stream=_pdf(_picture(_sheet())), filetype="pdf")
    for _ in range(5):
        d.new_page(width=W, height=H).insert_text((40, 80), "Real text on this page, enough of it.")
    i = _up(client, d.tobytes())["doc_id"]
    _wait(client, i)
    import shutil

    shutil.rmtree(UPLOAD_DIR / str(i) / "scan")  # as if imported by an older version
    assert client.get(f"/api/documents/{i}/scan").json()["state"] == "declined"


def test_a_locked_file_is_tried_again(tmp_path, monkeypatch):
    a, b = tmp_path / "a.pdf", tmp_path / "b.pdf"
    a.write_bytes(b"new"), b.write_bytes(b"old")
    tries = []
    real = Path.replace

    def replace(self, target):
        tries.append(1)
        if len(tries) < 3:
            raise PermissionError("in use")
        return real(self, target)

    monkeypatch.setattr(Path, "replace", replace)
    assert scan_job._replace(a, b) and b.read_bytes() == b"new"


def test_wiping_leaves_the_paper():
    img = _picture(_sheet())
    d = _read(img)
    clean = scan.wipe(img, scan.erase_boxes(d), 170 / 72)
    a = np.asarray(clean.convert("L")).astype(int)
    assert (a < 150).sum() < 30
    assert abs(a.mean() - np.percentile(np.asarray(img.convert("L")), 60)) < 3
    assert page_assets.is_photo(fitz.open(stream=_pdf(img), filetype="pdf")[0])
