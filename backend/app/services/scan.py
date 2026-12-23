"""Scanned pages: read the whole page on this computer, so that it can be translated, selected
and searched like any other.

What a page turned out to say is kept next to the PDF (``uploads/<doc>/scan/0001.json``): each
line of text with its place, size, weight and colour, the words that look like formulas, and the
pictures. From that the usual page payload is made (``payload``), so everything after it — the
blocks, the translation, the views, the exports — works as for a PDF with real text.

  * Formulas are not read but shown as they are printed: a word the model is unsure of, or one
    made of mathematical signs, becomes a formula run (a crop of the page), and so does a whole
    line without ordinary words.
  * The PDF itself gets the text as an invisible layer, for selecting and copying, and pages that
    were scanned askew or sideways are straightened (by a matrix: the picture stays as it is).

``scan_job`` runs this over a document in the background.
"""
from __future__ import annotations

import json
import math
import re
from pathlib import Path

import numpy as np
import pymupdf as fitz
from PIL import Image, ImageFilter

from . import ocr

VER = 1
DPI = 200
K = 72 / DPI  # pixels → points

_WORD = re.compile(
    r"^[(\[“\"'‘—–-]*(?:[A-Za-zÀ-ÿ][a-zà-ÿ’']+(?:[A-Z][a-zà-ÿ]+)*|[A-ZÀ-Ý]{3,})"
    r"(?:[-–—/’'&]{1,2}[A-Za-zÀ-ÿ]+)*[-–—]?[)\]”\"'’.,;:!?]*$")
_SHORT = {"a", "i", "is", "of", "to", "in", "on", "at", "by", "an", "as", "or", "if", "it", "we", "be", "no", "so", "do", "up", "us"}
_NUMBER = re.compile(r"^[\[(]*[\d][\d.,:;/%()\-–]*[\])]*[.,;:]?$")
_CJK = re.compile(r"[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_MATH_SIGN = re.compile(r"[=+<>≤≥≈≠±×÷∑∏∫√∞∂∇∈∝→⇒^_|~∠°\u0370-\u03ff\u2200-\u22ff]")
_DOTS = "·•.,●○▪■◆◦∙-–—。'"
_BULLET = re.compile(r"^[·•▪●■◆○◦∙]\s*")


# ------------------------------------------------------------------ is it a scan?
def scan_dir(doc_dir: Path) -> Path:
    return doc_dir / "scan"


def _side(doc_dir: Path, page_no: int) -> Path:
    return scan_dir(doc_dir) / f"{page_no:04d}.json"


def info(doc_dir: Path, page_no: int) -> dict | None:
    """What was read from a page; None: it was not a scan (or has not been read yet)."""
    p = _side(doc_dir, page_no)
    if not p.is_file():
        return None
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return d if d.get("lines") else None


def failed(doc_dir: Path, page_no: int) -> bool:
    """There was writing on it, but it could not be made out."""
    try:
        return bool(json.loads(_side(doc_dir, page_no).read_text(encoding="utf-8")).get("unread"))
    except (OSError, ValueError):
        return False


def was_read(doc_dir: Path, page_no: int) -> bool:
    return _side(doc_dir, page_no).is_file()


def visible_text(page: fitz.Page, margins: bool = True) -> int:
    """How many characters one can actually see (a scanner's own hidden text does not count).
    ``margins``: with the small print at the top and the bottom — a page number, a stamp."""
    n = 0
    top, bottom = page.rect.y0 + 0.07 * page.rect.height, page.rect.y1 - 0.07 * page.rect.height
    try:
        for sp in page.get_texttrace():
            if sp.get("type") != 3 and (sp.get("opacity") if sp.get("opacity") is not None else 1) > 0.05:
                small = not margins and (sp.get("size") or 0) < 13
                n += sum(1 for c in sp.get("chars") or () if c[0] > 32 and not (small and not top < c[2][1] < bottom))
                if n > 400:
                    break
    except Exception:  # noqa: BLE001
        return len((page.get_text() or "").strip())
    return n


def is_scan(page: fitz.Page) -> bool:
    """A page without text to speak of that is mostly a picture, or text turned into outlines."""
    area = max(page.rect.get_area(), 1)
    try:
        cover = max((abs((fitz.Rect(i["bbox"]) & page.rect).get_area()) for i in page.get_image_info()), default=0) / area
        if cover < 0.45:
            if (page.get_text() or "").strip() or sum(1 for _ in page.get_bboxlog()) < 150:
                return False  # below: no text, but hundreds of shapes — letters drawn as outlines
        return visible_text(page, margins=False) < 4  # (a slide with a photo behind its title has more)
    except Exception:  # noqa: BLE001
        return False


def scanned_pages(pdf_path: Path) -> list[int]:
    with fitz.open(pdf_path) as pdf:
        return [n + 1 for n in range(pdf.page_count) if is_scan(pdf.load_page(n))]


def blank_payload(page: fitz.Page) -> dict:
    """A scanned page that has not been read: just its picture."""
    return {"scan": True, "width": round(page.rect.width, 2), "height": round(page.rect.height, 2),
            "raw_blocks": [], "images": [], "tables": [], "math_runs": []}


# ------------------------------------------------------------------ geometry of the paper
def _ink(gray: np.ndarray) -> np.ndarray:
    """Dark marks on lighter paper, whatever the paper's shade."""
    paper = np.percentile(gray, 80)
    return gray < min(paper - 45, paper * 0.72)


def skew(img: Image.Image) -> float:
    """Degrees by which the lines of text lean (positive: turn the picture counter-clockwise to
    straighten it). Text lines give the row sums of the ink sharp peaks only at the right angle."""
    w, h = img.size
    k = 900 / max(w, h)
    a = np.asarray(img.convert("L").resize((max(1, int(w * k)), max(1, int(h * k))), Image.BILINEAR))
    ys, xs = np.nonzero(_ink(a))
    if len(ys) < 400:
        return 0.0
    if len(ys) > 60000:  # plenty to tell the angle by
        pick = np.random.default_rng(0).choice(len(ys), 60000, replace=False)
        ys, xs = ys[pick], xs[pick]
    ys, xs = ys.astype(np.float32), xs.astype(np.float32) - a.shape[1] / 2

    def sharp(deg: float) -> float:
        row = ys - xs * math.tan(math.radians(deg))
        n = np.bincount(np.clip((row + 60).astype(np.int32), 0, a.shape[0] + 119), minlength=a.shape[0] + 120).astype(np.float64)
        return float(((n[1:] - n[:-1]) ** 2).sum())

    best = max((x * 0.25 for x in range(-20, 21)), key=sharp)
    fine = max((best + x * 0.05 for x in range(-5, 6)), key=sharp)
    # a page with little text on it proves nothing: straight unless clearly better
    return round(fine, 2) if abs(fine) >= 0.15 and sharp(fine) > 1.08 * sharp(0.0) else 0.0


def _turned(img: Image.Image, boxes) -> int:
    """0, 90, 180 or 270: how far to turn the picture counter-clockwise until it reads upright."""
    tall = [b for b in boxes if ocr._tall(b)]
    wide = [b for b in boxes if not ocr._tall(b) and (b[2] - b[0]) > 2.5 * (b[3] - b[1])]
    length = lambda bs, a, z: sum(b[z] - b[a] for b in bs)  # noqa: E731
    if length(tall, 1, 3) > 2 * length(wide, 0, 2) and len(tall) >= 3:
        some = sorted(tall, key=lambda b: b[1] - b[3])[:5]
        up = sum(ocr._read(img.crop(b).transpose(Image.ROTATE_270))[1] for b in some)
        down = sum(ocr._read(img.crop(b).transpose(Image.ROTATE_90))[1] for b in some)
        return 270 if up >= down else 90
    some = sorted(wide, key=lambda b: b[0] - b[2])[:5]
    if len(some) >= 2:
        asis = sum(ocr._read(img.crop(b))[1] for b in some) / len(some)
        if asis < 0.85:
            over = sum(ocr._read(img.crop(b).transpose(Image.ROTATE_180))[1] for b in some) / len(some)
            if over > asis + 0.08:
                return 180
    return 0


# ------------------------------------------------------------------ reading a line
def _band(mask: np.ndarray) -> tuple[int, int]:
    """The rows between which the small letters of a line stand (x-height to baseline)."""
    rows = mask.sum(axis=1).astype(np.float64)
    if rows.max() <= 0:
        return 0, mask.shape[0]
    on = np.flatnonzero(rows >= 0.45 * np.percentile(rows, 95))
    # the longest run of full rows: raised and lowered signs are thin
    runs = np.split(on, np.flatnonzero(np.diff(on) > 2) + 1)
    run = max(runs, key=len)
    return int(run[0]), int(run[-1]) + 1


def _lines_in(img: Image.Image, gray: np.ndarray, box, depth: int = 0) -> list[dict]:
    """The detector sometimes runs over the space between two columns: one box, two texts. Such a
    gap is far wider than the other spaces of the line (those of a typewriter are wide as well)."""
    ln = _line(img, gray, box)
    if ln is None:
        return []
    holes = ln.pop("holes", [])
    h = box[3] - box[1]
    if depth < 3 and holes and box[2] - box[0] > 6 * h:
        a, b = max(holes, key=lambda g: g[1] - g[0])
        others = [y - x for x, y in holes if (x, y) != (a, b)]
        if b - a > (max(0.85 * h, 2.7 * float(np.median(others))) if len(others) >= 2 else 1.6 * h):
            left, right = (box[0], box[1], box[0] + a + 2, box[3]), (box[0] + b - 2, box[1], box[2], box[3])
            return _lines_in(img, gray, left, depth + 1) + _lines_in(img, gray, right, depth + 1)
    return [ln]


def _latin(chars: list) -> None:
    """Among Latin letters the reader now and then takes the Chinese twin of a sign."""
    if any(_CJK.match(c.c) and c.c != "一" for c in chars):
        return
    for c in chars:
        o = ord(c.c[0])
        if 0xFF01 <= o <= 0xFF5E:
            c.c = chr(o - 0xFEE0)
        elif c.c in _TWINS and len(chars) > 1:
            c.c = _TWINS[c.c]


_TWINS = {"一": "—", "。": ".", "、": ",", "《": "«", "》": "»", "【": "[", "】": "]"}


def _gaps(mask: np.ndarray, xh: float) -> list[tuple[int, int]]:
    """Where a line has nothing for longer than between two letters: (from, to) in pixels."""
    empty = np.concatenate(([False], ~mask.any(axis=0), [False]))
    at = np.flatnonzero(empty[1:] != empty[:-1])
    out = [(int(a), int(b)) for a, b in zip(at[::2], at[1::2]) if a > 0 and b < mask.shape[1]]
    return [(a, b) for a, b in out if b - a >= 0.32 * xh]


def _spaced(chars: list, gaps: list[tuple[int, int]], width: int, xh: float) -> list:
    """Small print is often read without its spaces: put them back where the ink has gaps."""
    out = list(chars)
    for a, b in gaps:
        mid = (a + b) / 2 / width
        i = sum(1 for c in out if (c.x0 + c.x1) / 2 < mid)
        if i == 0 or i >= len(out):
            continue
        near = out[max(0, i - 1): i + 1]
        if b - a < 0.42 * xh and not (near[0].c.isalpha() and near[1].c.isalpha()):
            continue
        if near[1].c in ".,;:!?)]" or near[0].c in "([" or (near[0].c in ".,:" and near[1].c.isdigit()):
            if b - a < 0.9 * xh:  # a full stop stands apart from a "1" as it is
                continue
        if any(c.c.isspace() for c in near) or any(_CJK.match(c.c) for c in near):
            continue
        out.insert(i, ocr.Char(" ", 1.0, a / width, b / width))
    return out


def _line(img: Image.Image, gray: np.ndarray, box) -> dict | None:
    x0, y0, x1, y1 = box
    crop = img.crop(box)
    if ocr._tall(box):
        a = ocr.read_chars(crop.transpose(Image.ROTATE_270))
        b = ocr.read_chars(crop.transpose(Image.ROTATE_90))
        best = a if ocr.certainty(a) >= ocr.certainty(b) else b
        text = "".join(c.c for c in best)
        # an upright label of a diagram: stays as it is printed
        return {"box": list(box), "text": text, "math": True, "side": True, "score": ocr.certainty(best)} if text else None
    g = gray[y0:y1, x0:x1].astype(np.int32)
    paper = int(np.median(g))
    # light letters on a dark field count as ink too
    dark = paper >= 110
    mask = (g < paper - 40) if dark else (g > paper + 45)
    if mask.shape[1] > 24:  # the rule of a table that the box touches is not part of the letters
        across = mask.mean(axis=1) > 0.8
        for rows in (range(mask.shape[0] // 3), range(mask.shape[0] - 1, mask.shape[0] * 2 // 3, -1)):
            hit = [r for r in rows if across[r]]
            if hit:  # the rule, its soft edge, and whatever lies beyond it
                far = max(hit) if rows.step > 0 else min(hit)
                if rows.step > 0:
                    mask[: far + 2] = False
                else:
                    mask[max(0, far - 1):] = False
    if mask.sum() < 8:
        return None
    top, bottom = _band(mask)
    chars = ocr.read_chars(crop)
    used = (y0, y1)
    xh = max(bottom - top, 4)
    if ocr.certainty(chars) < 0.93 or (y1 - y0) > 3.1 * xh:
        # a raised or lowered sign makes the box tall and the letters small in it: read the row alone
        for up, down in ((0.95, 0.55), (0.75, 0.45)):
            t, b = max(0, int(top - up * xh)), min(y1 - y0, int(bottom + down * xh))
            if b - t < 6 or (t <= 1 and b >= y1 - y0 - 1):
                continue
            again = ocr.read_chars(img.crop((x0, y0 + t, x1, y0 + b)))
            if ocr.certainty(again) > ocr.certainty(chars) + 0.02 and len(again) >= 0.6 * len(chars):
                chars, used = again, (y0 + t, y0 + b)
    if not chars:
        return None
    _latin(chars)
    if small_gaps := _gaps(mask[max(0, int(top - 0.5 * xh)): int(bottom + 0.15 * xh)], xh):
        chars = _spaced(chars, small_gaps, x1 - x0, xh)
    at = [(c.x0 + c.x1) / 2 * (x1 - x0) for c in chars if c.c.isspace()]
    # (every space has one gap; those between the letters of a typewriter are nearly as wide)
    holes = {max(near, key=lambda g: g[1] - g[0]) for m in at
             if (near := [(a, b) for a, b in small_gaps if a - 0.8 * xh <= m <= b + 0.8 * xh])}
    text = "".join(c.c for c in chars)
    ink = g[mask]
    ys, xs = np.nonzero(mask)
    # how thick the strokes are: ink per length of outline
    edge = (mask[:, 1:] != mask[:, :-1]).sum() + (mask[1:, :] != mask[:-1, :]).sum()
    rgb = np.asarray(crop, dtype=np.int32)[mask]
    order = np.argsort(rgb.sum(axis=1))
    core = rgb[order[: max(1, len(order) // 3)]] if dark else rgb[order[-max(1, len(order) // 3):]]
    colour = np.median(core, axis=0)
    return {
        "box": [int(x0 + xs.min()), int(y0 + ys.min()), int(x0 + xs.max()) + 1, int(y0 + ys.max()) + 1],
        "text": text, "score": round(ocr.certainty(chars), 3), "holes": sorted(holes),
        "chars": chars, "x": (x0, x1), "rows": used,
        "xh": xh, "base": y0 + bottom, "top": y0 + top,
        "stroke": 2 * float(mask.sum()) / max(float(edge), 1.0),
        "colour": _colour(colour, dark, paper), "ink": float(ink.size),
    }


def _colour(c: np.ndarray, dark: bool, paper: int) -> int:
    r, g, b = (int(v) for v in c)
    if dark and max(r, g, b) < 0.66 * paper and max(r, g, b) - min(r, g, b) < 42:
        return 0  # ink that printed grey, or paper showing through, is still black
    if not dark and min(r, g, b) > 190:
        return 0xFFFFFF
    return (r << 16) | (g << 8) | b


_UP = re.compile(r"[A-Zbdfhklt0-9()\[\]/|!?]")
_DOWN = re.compile(r"[gjpqy()\[\]|/]")


def _sizes(lines: list[dict]) -> None:
    """Font sizes (pixels) from how high the letters stand.

    How much of the size the letters take up depends on which letters there are, and the small
    letters' share of it on the typeface: that share is learnt from the page's clean lines and
    used for those that a raised or lowered sign makes taller than their letters."""
    ratio = []
    for ln in lines:
        t = ln["text"]
        h = ln["box"][3] - ln["box"][1]
        ln["em"] = ln["tall"] = None
        if _CJK.search(t):
            ln["em"] = h / 0.94
            continue
        letters = [c for c in t if c.isalnum()]
        small = sum(1 for c in letters if c.islower())
        ln["low"] = len(letters) > 0 and small >= 0.6 * len(letters)
        share = 0.93 if _UP.search(t) and _DOWN.search(t) else 0.73 if _UP.search(t) else 0.71 if _DOWN.search(t) else 0.5
        em = ln["tall"] = h / share
        band = ln["xh"] / em
        if ln["low"] and 0.42 <= band <= 0.6 or not ln["low"] and 0.6 <= band <= 0.8:
            ln["em"] = em
            if ln["low"]:
                ratio.append(band)
    usual = float(np.median(ratio)) if len(ratio) >= 3 else 0.5
    for ln in lines:
        by_letters = ln["xh"] / (usual if ln.get("low") else 0.71)
        if ln["em"] is None or (ln.get("low") and len(ratio) >= 3 and ln["em"] > 1.09 * by_letters):
            ln["em"] = min(by_letters, ln["tall"]) if ln.get("low") else by_letters


def _words(line: dict) -> list[dict]:
    """The line cut at its spaces; ``math``: to be shown as printed."""
    out: list[dict] = []
    cur: list = []
    x0, x1 = line["x"]
    width = x1 - x0

    def close() -> None:
        if not cur:
            return
        t = "".join(c.c for c in cur)
        low = min(c.score for c in cur)
        cjk = len(_CJK.findall(t))
        word = bool(_WORD.match(t) or _NUMBER.match(t)) or t.lower().strip(".,;:()") in _SHORT or cjk >= max(1, 0.5 * len(t))
        signs = len(_MATH_SIGN.findall(t))
        unsure = low < 0.8 and not (word and low > (0.25 if len(t) >= 4 else 0.45))
        maths = signs and not word and (signs >= 1 and (low < 0.93 or signs >= 0.3 * len(t) or any(ord(c) > 0x36F and not _CJK.match(c) for c in t)))
        out.append({"text": t, "math": bool(unsure or maths), "word": word,
                    "x0": x0 + cur[0].x0 * width, "x1": x0 + cur[-1].x1 * width})
        cur.clear()

    for c in line["chars"]:
        if c.c.isspace():
            close()
        else:
            cur.append(c)
    close()
    # a dot or a square before the first word is the mark of a list, whatever it was read as
    if len(out) > 1 and len(out[0]["text"]) == 1 and out[1]["x0"] - out[0]["x1"] > 0.25 * line["em"] and (
        out[0]["text"] in _DOTS or (out[0]["text"] in "oO0*°eae" and out[0]["math"])
    ):
        out[0].update(text="•", math=False, word=True)
    # "R = …", "… ≈ 0.0039": the letter or number next to a relation belongs to the formula
    spread = True
    while spread:
        spread = False
        for a, b in list(zip(out, out[1:])) + list(zip(out[1:], out)):
            if a["math"] and not b["math"] and _MATH_SIGN.search(a["text"]) and b["text"] != "•" and b["text"] not in ("a", "A", "I") \
                    and len(b["text"]) <= 9 and (_NUMBER.match(b["text"]) or not b["word"]) \
                    and min(abs(b["x0"] - a["x1"]), abs(a["x0"] - b["x1"])) < 0.9 * line["em"]:
                b["math"] = spread = True
    return out


def _is_formula(words: list[dict]) -> bool:
    """A line that is a formula from end to end: no ordinary words, but signs or unsure readings."""
    total = sum(len(w["text"]) for w in words)
    plain = sum(len(w["text"]) for w in words if w["word"] and not w["math"] and len(w["text"]) > 1 and not _NUMBER.match(w["text"]))
    if not total or plain >= 0.34 * total:
        return False
    text = "".join(w["text"] for w in words)
    return any(w["math"] for w in words) or bool(_MATH_SIGN.search(text)) or bool(re.search(r"[A-Za-z]\(|\d[A-Za-z]|^[A-Za-z]$", text))


# ------------------------------------------------------------------ reading a page
def render(page: fitz.Page) -> tuple[Image.Image, float]:
    """The page as a picture, and its width in points."""
    k = DPI / 72
    longest = max(page.rect.width, page.rect.height) * k
    if longest > 4200:  # a poster: still readable, and it has to fit into memory
        k *= 4200 / longest
    pix = page.get_pixmap(matrix=fitz.Matrix(k, k), alpha=False, annots=False)
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples), page.rect.width


def _paper(img: Image.Image) -> tuple[int, int, int]:
    small = np.asarray(img.resize((64, 64), Image.BILINEAR)).reshape(-1, 3)
    return tuple(int(v) for v in np.percentile(small, 75, axis=0))  # type: ignore[return-value]


def _flat(boxes) -> float:
    long = sorted((b for b in boxes if b[2] - b[0] > 5 * (b[3] - b[1])), key=lambda b: b[0] - b[2])[:25]
    return float(np.median([b[3] - b[1] for b in long])) if long else 1e9


def read_page(page: fitz.Page) -> dict:
    return read_image(*render(page))


def read_image(img: Image.Image, width: float) -> dict:
    """Everything that can be said about a scanned page, in points of the straightened page."""
    k = width / img.width  # pixels → points
    wide = img.width > 1.25 * img.height
    side = 2240 if wide else ocr.DET_MAX_SIDE  # an opened book: two pages of small print side by side
    boxes = ocr.detect(img, side)
    turn = _turned(img, boxes)
    if turn:
        img = img.transpose({90: Image.ROTATE_90, 180: Image.ROTATE_180, 270: Image.ROTATE_270}[turn])
    lean = skew(img)
    if turn:
        boxes = ocr.detect(img, side)
    if lean:
        level = img.rotate(lean, resample=Image.BICUBIC, fillcolor=_paper(img))
        found = ocr.detect(level, side)
        # the box of a long line that leans is taller than the line: it has to have become flatter
        # (the edges of a photo or a drawing can pretend to an angle, too)
        if found and boxes and _flat(found) < 0.985 * _flat(boxes):
            img, boxes = level, found
        else:
            lean = 0.0
    gray = np.asarray(img.convert("L"))

    lines = []
    for ln in (ln for box in boxes for ln in _lines_in(img, gray, box)):
        if ln["score"] < 0.45 and not ln.get("side"):
            continue
        lines.append(ln)
    _sizes([ln for ln in lines if not ln.get("side")])
    # (every stroke is about 0.8 pixels thicker than it is, by the blur of its edges)
    weight = lambda ln: (ln["stroke"] - 0.8) / ln["em"]  # noqa: E731
    strokes = [weight(ln) for ln in lines if ln.get("xh") and len(ln["text"]) >= 6 and not ln.get("side")]
    usual = float(np.median(strokes)) if strokes else 0.0
    out = []
    for ln in lines:
        d = {"box": [round(v * k, 2) for v in ln["box"]], "text": ln["text"], "score": round(ln["score"], 3)}
        if ln.get("side"):
            out.append({**d, "size": round((ln["box"][2] - ln["box"][0]) * k, 1), "base": d["box"][3], "formula": True, "words": []})
            continue
        words = _words(ln)
        formula = _is_formula(words)
        d.update(
            size=round(ln["em"] * k, 1), base=round(ln["base"] * k, 2),
            bold=bool(usual and weight(ln) > 1.25 * usual and len(ln["text"]) >= 3),
            color=ln["colour"], formula=formula,
            words=[{"t": w["text"], "m": w["math"], "x": [round(w["x0"] * k, 2), round(w["x1"] * k, 2)]} for w in words],
        )
        out.append(d)
    _even_sizes(out)
    figures, formulas, grids = _pictures(gray, lines, out, k)
    said = sum(len(ln["text"]) for ln in out)
    sure = sum(len(ln["text"]) * ln["score"] for ln in out) / max(1, said)
    plain = sum(len(w["t"]) for ln in out for w in ln["words"]
                if not w["m"] and (_CJK.search(w["t"]) or (len(w["t"]) >= 3 and _WORD.match(w["t"]))))
    if said and (sure < 0.72 or (sure < 0.92 and plain < 0.35 * said)):
        # handwriting, or too faint: a wrong reading is worse than the picture alone
        return {"ver": VER, "turn": 0, "lean": 0.0, "unread": said >= 40, "lines": [], "formulas": [], "figures": []}
    return {"ver": VER, "turn": turn, "lean": lean, "paper": list(_paper(img)), "width": round(img.width * k, 2), "height": round(img.height * k, 2),
            "lines": out, "formulas": formulas, "figures": figures, "grids": grids}


def _even_sizes(lines: list[dict]) -> None:
    """Sizes measured line by line scatter by a point or so: around each size that much of the
    page is set in, those that are nearly the same are the same."""
    left = [ln for ln in lines if ln.get("words") and not ln["formula"]]
    while left:
        # (a heading in bold is often only a point larger than the text under it: apart from that)
        near = lambda s, bold: [x for x in left if 0.89 * s <= x["size"] <= 1.12 * s and x["bold"] == bold]  # noqa: E731
        most = max({(ln["size"], ln["bold"]) for ln in left}, key=lambda sb: sum(len(x["text"]) for x in near(*sb)))
        group = near(*most)
        size = float(np.median(np.repeat([x["size"] for x in group], [max(1, len(x["text"])) for x in group])))
        for ln in group:
            ln["size"] = max(4.0, round(size * 2) / 2)
        ids = {id(x) for x in group}
        left = [x for x in left if id(x) not in ids]


def _long(mask: np.ndarray, n: int) -> np.ndarray:
    """The marks of a mask that are part of an unbroken horizontal run of at least ``n``."""
    if mask.shape[1] < n:
        return np.zeros_like(mask)
    c = np.cumsum(np.pad(mask.astype(np.int32), ((0, 0), (1, 0))), axis=1)
    start = (c[:, n:] - c[:, :-n]) == n
    d = np.zeros((mask.shape[0], mask.shape[1] + 1), dtype=np.int32)
    d[:, : start.shape[1]] += start
    d[:, n: n + start.shape[1]] -= start
    return np.cumsum(d, axis=1)[:, :-1] > 0


def _ruled(mask: np.ndarray, xh: float) -> bool:
    """Nothing but straight lines: the rules of a table, a frame around a paragraph, a line under
    a heading. Its text is text, not a picture. (A short bar may well belong to a fraction.)"""
    h, w = mask.shape
    if max(h, w) < 14 * xh:
        return False
    n = max(6, int(3 * xh))
    lines = _long(mask, n) | _long(mask.T, n).T
    grown = np.asarray(Image.fromarray((lines * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))) > 0
    rest = mask & ~grown
    return rest.sum() < 0.12 * max(1, mask.sum())


def _grid(mask: np.ndarray, xh: float) -> tuple[list[int], list[int]] | None:
    """Where the rules of a table run: (columns, rows), if they make a closed grid."""
    n = max(6, int(3 * xh))

    def rules(m: np.ndarray, least: int) -> list[int]:
        run = _long(m, least)
        two = run.copy()
        two[:-1] |= run[1:]  # a rule that leans a little steps from one row to the next
        rows = np.flatnonzero(two.mean(axis=1) > 0.75)
        if not len(rows):
            return []
        return [int(round(g.mean() + 0.5)) for g in np.split(rows, np.flatnonzero(np.diff(rows) > 2) + 1)]

    ys, xs = rules(mask, n), rules(mask.T, max(4, int(1.6 * xh)))
    if len(xs) < 3 or len(ys) < 3 or min(np.diff(xs)) < 1.5 * xh or min(np.diff(ys)) < 1.3 * xh:
        return None
    h, w = mask.shape
    if xs[0] > 0.04 * w + 3 or xs[-1] < 0.96 * w - 3 or ys[0] > 0.04 * h + 3 or ys[-1] < 0.96 * h - 3:
        return None
    return xs, ys


def _pictures(gray: np.ndarray, raw: list[dict], lines: list[dict], k: float) -> tuple[list, list, list]:
    """(pictures, displayed formulas, ruled tables): the marks that are not lines of text, put together.

    A displayed formula is several short lines plus marks the reading knows nothing of — fraction
    bars, big brackets, integral signs — so its place is the union of what stands together."""
    step = 4
    h, w = gray.shape[0] // step, gray.shape[1] // step
    small = gray[: h * step, : w * step].reshape(h, step, w, step).min(axis=(1, 3))
    # paper photographed by lamplight is darker on one side: what counts as ink follows it
    rows, cols = np.array_split(np.arange(h), 9), np.array_split(np.arange(w), 7)
    shade = np.array([[np.percentile(small[np.ix_(r, c)], 85) for c in cols] for r in rows], dtype=np.float32)
    shade = np.maximum(shade, 0.62 * float(np.percentile(shade, 80)))  # (a dark picture is no paper)
    paper = np.asarray(Image.fromarray(shade, mode="F").resize((w, h), Image.BILINEAR))
    ink = small < np.minimum(paper - 60, paper * 0.68)
    margin = max(2, int(0.012 * w))
    ink[:margin], ink[-margin:], ink[:, :margin], ink[:, -margin:] = False, False, False, False  # the scanner's black edge
    whole, bare = ink.copy(), ink.copy()  # with all of the text; without the formulas either
    for ln, o in zip(raw, lines):
        x0, y0, x1, y1 = ln["box"]
        z = (slice(max(0, y0 // step - 1), y1 // step + 2), slice(max(0, x0 // step - 1), x1 // step + 2))
        bare[z] = False
        if not o["formula"]:
            ink[z] = False
    grown = np.asarray(Image.fromarray((ink * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(7))) > 0
    marks = [((b[0] + 3) * step, (b[1] + 3) * step, (b[2] - 3) * step, (b[3] - 3) * step)  # without what it was grown by
             for b in ocr._components(grown, grown.astype(np.float32))]
    size = float(np.median([ln["xh"] for ln in raw if ln.get("xh")])) if any(ln.get("xh") for ln in raw) else 14.0

    def written(m) -> float:
        """How much of a region is lines of text."""
        inside = [b for b in (ln["box"] for ln in raw) if m[0] <= (b[0] + b[2]) / 2 <= m[2] and m[1] <= (b[1] + b[3]) / 2 <= m[3]]
        return sum((b[2] - b[0]) * (b[3] - b[1]) for b in inside) / max(1, (m[2] - m[0]) * (m[3] - m[1]))

    rest, grids = [], []
    for m in marks:
        z = (slice(m[1] // step, m[3] // step), slice(m[0] // step, m[2] // step))
        if not ((min(m[2] - m[0], m[3] - m[1]) < 2.4 * size or written(m) > 0.1) and _ruled(bare[z], size / step)):
            rest.append(m)
            continue
        # a table may stand close to another one, or to a frame: each closed shape for itself
        for b in ocr._components(whole[z], whole[z].astype(np.float32)):
            if min(b[2] - b[0], b[3] - b[1]) * step < 3 * size:
                continue
            g = _grid(whole[z][b[1]: b[3], b[0]: b[2]], size / step)
            if g:
                grids.append({"x": [round((m[0] + (b[0] + v) * step) * k, 2) for v in g[0]],
                              "y": [round((m[1] + (b[1] + v) * step) * k, 2) for v in g[1]]})
    marks = rest

    forms = [list(ln["box"]) for ln, o in zip(raw, lines) if o["formula"] and not ln.get("side")]
    near = lambda a, b, dx, dy: a[0] - dx < b[2] and b[0] - dx < a[2] and a[1] - dy < b[3] and b[1] - dy < a[3]  # noqa: E731
    changed = True
    left = [m for m in marks]
    while changed:
        changed = False
        for f in forms:
            for m in list(left):
                if (m[3] - m[1]) < 14 * size and (m[2] - m[0]) < 0.8 * gray.shape[1] and near(f, m, 1.9 * size, 1.1 * size):
                    f[:] = [min(f[0], m[0]), min(f[1], m[1]), max(f[2], m[2]), max(f[3], m[3])]
                    left.remove(m)
                    changed = True
        for i in range(len(forms)):
            for j in range(len(forms) - 1, i, -1):
                if near(forms[i], forms[j], 1.8 * size, 0.6 * size):
                    a, b = forms[i], forms[j]
                    forms[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    del forms[j]
                    changed = True
    # what is left and big enough is a picture; pieces of one drawing belong together
    figs = [list(m) for m in left if (m[2] - m[0]) * (m[3] - m[1]) > (5 * size) ** 2 or max(m[2] - m[0], m[3] - m[1]) > 14 * size]
    figs = [f for f in figs if min(f[2] - f[0], f[3] - f[1]) > 2.4 * size]  # not a rule under a heading
    # the table under the sheet, the shadow of the spine: strips and corners along the edge
    gh, gw = gray.shape
    rim = (margin + 2) * step
    figs = [f for f in figs if not (
        (f[0] <= rim or f[1] <= rim or f[2] >= gw - rim or f[3] >= gh - rim) and min((f[2] - f[0]) / gw, (f[3] - f[1]) / gh) < 0.1)]
    changed = True
    while changed:
        changed = False
        for i in range(len(figs)):
            for j in range(len(figs) - 1, i, -1):
                if near(figs[i], figs[j], 2.2 * size, 2.2 * size):
                    a, b = figs[i], figs[j]
                    figs[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    del figs[j]
                    changed = True
    for f in figs:  # what is written along its edge belongs to a drawing: the numbers of an axis, a letter
        x = list(f)
        for ln in raw:
            b = ln["box"]
            if (b[2] - b[0]) < 0.4 * (f[2] - f[0]) and (b[3] - b[1]) < 4 * size and near(f, b, 1.2 * size, 1.2 * size) \
                    and not _CAPTION.match(ln["text"]):
                x = [min(x[0], b[0]), min(x[1], b[1]), max(x[2], b[2]), max(x[3], b[3])]
        for m in left:  # and marks that were not read at all
            if (m[2] - m[0]) * (m[3] - m[1]) < (5 * size) ** 2 and near(f, m, 1.2 * size, 1.2 * size):
                x = [min(x[0], m[0]), min(x[1], m[1]), max(x[2], m[2]), max(x[3], m[3])]
        f[:] = [x[0] - 0.4 * size, x[1] - 0.4 * size, x[2] + 0.4 * size, x[3] + 0.4 * size]
    def drawn(f) -> float:
        z = bare[max(0, int(f[1]) // step): int(f[3]) // step, max(0, int(f[0]) // step): int(f[2]) // step]
        return float(z.mean()) if z.size else 0.0

    figs = [f for f in figs if not (written(f) > 0.2 and drawn(f) < 0.04)]  # a frame with gaps around text
    page_area = gray.shape[0] * gray.shape[1]
    figs = [f for f in figs if (f[2] - f[0]) * (f[3] - f[1]) < 0.85 * page_area]
    pt = lambda b: [round(v * k, 2) for v in b]  # noqa: E731
    return [pt(f) for f in figs], [pt(f) for f in forms], grids


# ------------------------------------------------------------------ the page payload
def _chains(lines: list[dict]) -> list[list[dict]]:
    """Lines that stand under each other, at the distance of lines: the columns of a page fall
    apart by themselves, wherever on the page there are any."""
    lines = sorted(lines, key=lambda ln: ln["base"])

    def under(a: dict) -> dict | None:
        best = None
        for b in lines:
            gap = b["base"] - a["base"]
            if gap < 0.55 * a["size"] or gap > 1.95 * max(a["size"], b["size"]):
                continue
            over = min(a["box"][2], b["box"][2]) - max(a["box"][0], b["box"][0])
            if over < 0.5 * min(a["box"][2] - a["box"][0], b["box"][2] - b["box"][0]):
                continue
            if best is None or gap < best[0] - 0.3 * a["size"] or (gap < best[0] + 0.3 * a["size"] and over > best[2]):
                best = (gap, b, over)
        return best[1] if best else None

    follow = {id(a): under(a) for a in lines}
    above: dict[int, list[dict]] = {}
    for a in lines:
        if follow[id(a)] is not None:
            above.setdefault(id(follow[id(a)]), []).append(a)
    out, placed = [], set()
    for a in lines:
        if id(a) in placed:
            continue
        chain = [a]
        placed.add(id(a))
        while True:
            n = follow[id(chain[-1])]
            # two lines over one (a heading across two columns, the end of a table): it starts anew
            if n is None or id(n) in placed or len(above[id(n)]) > 1:
                break
            chain.append(n)
            placed.add(id(n))
        out.append(chain)
    return out


def _flows(chain: list[dict]) -> bool:
    """Running text, not the column of a table: several words to a line, and lines that are filled."""
    if len(chain) < 2:
        return False
    right, left = max(ln["box"][2] for ln in chain), min(ln["box"][0] for ln in chain)
    filled = sum(1 for ln in chain[:-1] if ln["box"][2] > right - 0.22 * (right - left))
    if any(_CJK.search(ln["text"]) for ln in chain):
        return filled >= 0.6 * (len(chain) - 1) and sum(len(ln["text"]) for ln in chain) >= 9 * len(chain)
    return filled >= 0.6 * (len(chain) - 1) and sum(len(ln["words"]) for ln in chain) >= 3.4 * len(chain)


def _paragraphs(lines: list[dict], others: list[dict]) -> list[list[dict]]:
    """Lines of text that belong together, from their distance, size, left edge — and from whether
    the next word would still have had room on the line before (then somebody ended it there)."""
    out: list[list[dict]] = []
    everything = lines + others
    for chain in _chains(lines):
        steps = [b["base"] - a["base"] for a, b in zip(chain, chain[1:])]
        # stretches of even distance
        parts, cur = [], [chain[0]]
        for i, (ln, step) in enumerate(zip(chain[1:], steps)):
            near = [x for x in steps[max(0, i - 3): i + 4]]
            usual = float(np.median(near)) if len(near) >= 3 else min(near)
            if step > 1.2 * max(usual, 0.95 * ln["size"]) or abs(ln["size"] - cur[-1]["size"]) > 0.17 * max(ln["size"], cur[-1]["size"]):
                parts.append(cur)
                cur = [ln]
            else:
                cur.append(ln)
        parts.append(cur)
        for part in parts:
            ids = {id(ln) for ln in part}
            beside = any(
                id(o) not in ids and abs(o["base"] - ln["base"]) < 0.45 * ln["size"]
                and abs(o["box"][0] - ln["box"][0]) < 420 for ln in part for o in everything)
            if beside and not _flows(part):
                out.extend([ln] for ln in part)  # cells of a table, labels and their values
                continue
            # small differences of size within it are errors of measurement
            size = float(np.median(np.repeat([ln["size"] for ln in part], [max(1, len(ln["text"])) for ln in part])))
            if not any(ln["bold"] for ln in part):
                for ln in part:
                    ln["size"] = size
            right = max(ln["box"][2] for ln in part)
            para = [part[0]]
            for ln in part[1:]:
                prev = para[-1]
                size = ln["size"]
                first = ln["words"][0]["x"] if ln["words"] else [ln["box"][0], ln["box"][2]]
                room = right - prev["box"][2] > (first[1] - first[0]) + 1.1 * size
                if any(_CJK.search(x["text"]) for x in (prev, ln)):
                    room = right - prev["box"][2] > 2.2 * size
                centre = abs((ln["box"][0] + ln["box"][2]) - (prev["box"][0] + prev["box"][2])) < size \
                    and abs(ln["box"][0] - prev["box"][0]) > size
                ended = prev["text"].rstrip().endswith((".", "。", ":", "：", "?", "!", "？", "！", '"', "”"))
                indent = ln["box"][0] - (para[-1]["box"][0] if len(para) > 1 else ln["box"][0])
                colour = ln["color"] != prev["color"] and sum(
                    abs((ln["color"] >> k & 255) - (prev["color"] >> k & 255)) for k in (0, 8, 16)) > 90
                heading = ln["bold"] != prev["bold"] and (room or len(para) == 1 and prev["bold"] and len(prev["text"]) < 0.6 * len(ln["text"]))
                if centre and len(part) <= 4 and not ended:
                    new = colour or heading
                else:
                    new = room or colour or heading or bool(_START.match(ln["text"])) or (0.9 * size < indent < 4 * size and ended)
                if new:
                    out.append(para)
                    para = [ln]
                else:
                    para.append(ln)
            out.append(para)
    return out


_CAPTION = re.compile(r"^\s*(?:fig|table|图|表|scheme|plate)", re.I)
_START = re.compile(r"^\s*(?:\[\d{1,3}\]\s*\S|[·•▪●■◆○◦∙–—-]\s|\(?(?:\d{1,2}(?:\.\d{1,2})*|[a-zA-Z]|[ivx]{1,4})[.)、]\s*\S)")


def payload(d: dict) -> dict:
    """The same shape as extract.extract_page gives for a page with real text."""
    runs: list[dict] = []

    def run(box, base, size) -> str:
        rid = f"m{len(runs) + 1}"
        runs.append({"id": rid, "bbox": [round(v, 2) for v in box], "baseline": round(base, 2), "size": size})
        return rid

    def span(text: str, box, ln: dict, rid: str | None = None) -> dict:
        s = {"text": text, "font": "Helvetica-Bold" if ln.get("bold") else "Helvetica", "size": ln["size"],
             "flags": 16 if ln.get("bold") else 0, "color": ln.get("color", 0), "origin": [box[0], ln["base"]], "bbox": list(box)}
        if rid:
            s["m"] = rid
        return s

    def row(ln: dict) -> dict:
        """One line with its words as text and its formulas as pictures."""
        x0, y0, x1, y1 = ln["box"]
        top, bottom = ln["base"] - 0.93 * ln["size"], ln["base"] + 0.24 * ln["size"]
        spans: list[dict] = []
        words = ln["words"] or [{"t": ln["text"], "m": False, "x": [x0, x1]}]
        i = 0
        while i < len(words):
            w = words[i]
            if not w["m"]:
                t = ("" if i == 0 else " ") + (_BULLET.sub("• ", w["t"]) if i == 0 else w["t"])
                spans.append(span(t, [w["x"][0], top, w["x"][1], bottom], ln))
                i += 1
                continue
            j = i
            while j + 1 < len(words) and words[j + 1]["m"]:
                j += 1
            # up to the neighbours, but not into them; raised and lowered signs included
            left = max(words[i]["x"][0] - 0.16 * ln["size"], (words[i - 1]["x"][1] + 0.3) if i else x0 - 0.5)
            right = min(words[j]["x"][1] + 0.16 * ln["size"], (words[j + 1]["x"][0] - 0.3) if j + 1 < len(words) else x1 + 0.5)
            box = [left, min(y0, top) - 0.4, max(right, left + 2), max(y1, bottom) + 0.4]
            rid = run(box, ln["base"], ln["size"])
            if i:
                spans.append(span(" ", [left, top, left, bottom], ln))
            spans.append(span(" ".join(x["t"] for x in words[i:j + 1]), box, ln, rid))
            i = j + 1
        return {"bbox": [x0, min(y0, top), x1, max(y1, bottom)], "spans": spans}

    inside = lambda b, z: z[0] - 1 <= (b[0] + b[2]) / 2 <= z[2] + 1 and z[1] - 1 <= (b[1] + b[3]) / 2 <= z[3] + 1  # noqa: E731
    lines = [dict(ln) for ln in d["lines"]]
    zones = d["formulas"]
    tables = []
    for g in d.get("grids") or []:
        whole = [g["x"][0], g["y"][0], g["x"][-1], g["y"][-1]]
        mine = [ln for ln in lines if inside(ln["box"], whole)]
        t = _table(g, mine, row)
        if t:
            tables.append(t)
            lines = [ln for ln in lines if ln not in mine]
            zones = [z for z in zones if not inside(z, whole)]

    raw_blocks = []
    part = lambda ln: ln["formula"] or any(  # noqa: E731 — a denominator that reads as a plain number
        inside(ln["box"], z) and ln["box"][2] - ln["box"][0] < 0.7 * (z[2] - z[0]) for z in zones)
    lone = [ln for ln in lines if part(ln)]
    for para in _paragraphs([ln for ln in lines if not part(ln)], lone):
        rows = [row(ln) for ln in para]
        raw_blocks.append({"type": 0, "bbox": _union([r["bbox"] for r in rows]), "lines": rows, "base": para[0]["base"]})
    for z in zones:
        parts = sorted((ln for ln in lone if inside(ln["box"], z)), key=lambda ln: (round(ln["base"]), ln["box"][0]))
        lone = [ln for ln in lone if ln not in parts]
        said = " ".join(ln["text"] for ln in parts) or "?"
        size = max((ln["size"] for ln in parts), default=11)
        box = [z[0] - 1.5, z[1] - 1.5, z[2] + 1.5, z[3] + 1.5]
        ln = {"size": size, "base": parts[0]["base"] if parts else z[3], "bold": False, "color": 0}
        rid = run(box, ln["base"], size)
        raw_blocks.append({"type": 0, "bbox": box, "display": True, "base": ln["base"],
                           "lines": [{"bbox": box, "spans": [span(said, box, ln, rid)]}]})
    for ln in lone:
        rid = run(ln["box"], ln["base"], ln["size"])
        raw_blocks.append({"type": 0, "bbox": ln["box"], "base": ln["base"],
                           "lines": [{"bbox": ln["box"], "spans": [span(ln["text"], ln["box"], ln, rid)]}]})
    # row by row, from left to right (cells without rules are blocks of their own)
    raw_blocks.sort(key=lambda b: b["base"])
    at, n = -1e9, 0
    for b in raw_blocks:
        if b["base"] - at > 4:
            at, n = b["base"], n + 1
        b["row"] = n
    raw_blocks.sort(key=lambda b: (b["row"], b["bbox"][0]))
    return {"scan": True, "width": d["width"], "height": d["height"], "raw_blocks": raw_blocks, "images": [],
            "tables": tables, "math_runs": runs}


def _table(g: dict, lines: list[dict], row) -> dict | None:
    """A ruled table, cell by cell; None if something runs across its rules (merged cells): its
    pieces then stay blocks of their own."""
    xs, ys = g["x"], g["y"]
    cells: dict[tuple[int, int], list[dict]] = {}
    for ln in lines:
        x0, y0, x1, y1 = ln["box"]
        if any(x0 + 2.5 < x < x1 - 2.5 for x in xs):
            return None
        c = next((i for i in range(len(xs) - 1) if xs[i] <= (x0 + x1) / 2 <= xs[i + 1]), None)
        r = next((i for i in range(len(ys) - 1) if ys[i] <= (y0 + y1) / 2 <= ys[i + 1]), None)
        if c is None or r is None:
            return None
        cells.setdefault((r, c), []).append(ln)
    out = []
    for r in range(len(ys) - 1):
        for c in range(len(xs) - 1):
            box = [xs[c], ys[r], xs[c + 1], ys[r + 1]]
            cell: dict = {"row": r, "col": c, "colspan": 1, "bbox": box, "text": ""}
            mine = sorted(cells.get((r, c), []), key=lambda ln: (round(ln["base"] / 4), ln["box"][0]))
            if mine:
                b = _union([ln["box"] for ln in mine])
                left, right = max(0.0, b[0] - box[0]), max(0.0, box[2] - b[2])
                wide = box[2] - box[0]
                cell.update(color=mine[0].get("color", 0), bold=bool(mine[0].get("bold")), size=mine[0]["size"],
                            inset=[round(left, 1), round(max(0.0, mine[0]["base"] - 0.75 * mine[0]["size"] - box[1]), 1), round(right, 1)],
                            text="\n".join(ln["text"] for ln in mine))
                # the entries of a column start where they start: one of them being as wide as to
                # look centred does not make it so
                col = [min(ln["box"][0] for ln in v) for (rr, cc), v in cells.items() if cc == c and rr > 0]
                if r > 0 and len(col) > 1 and max(col) - min(col) < 3:
                    pass
                elif left > 6 and b[2] - b[0] < 0.85 * wide and abs(left - right) <= max(3.0, 0.06 * wide):
                    cell["align"] = "center"
                elif right < 0.4 * left and left > 0.3 * wide and b[2] - b[0] < 0.6 * wide:
                    cell["align"] = "right"
                words = [w for ln in mine for w in ln["words"]]
                signs = sum(len(w["t"]) for w in words if w["m"])
                if any(ln["formula"] for ln in mine) or signs >= 0.5 * max(1, sum(len(w["t"]) for w in words)):
                    cell["math"] = True
                elif signs:
                    spans = [row(ln)["spans"] for ln in mine]
                    cell["ph"] = "\n".join("".join("{{" + s["m"] + "}}" if s.get("m") else s["text"] for s in sp) for sp in spans)
                    cell["math_ids"] = [s["m"] for sp in spans for s in sp if s.get("m")]
            out.append(cell)
    if not any(c["text"] for c in out):
        return None
    return {"bbox": [xs[0], ys[0], xs[-1], ys[-1]], "n_rows": len(ys) - 1, "n_cols": len(xs) - 1, "cells": out}


def _union(bs) -> list[float]:
    return [min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs)]


# ------------------------------------------------------------------ the page without its text
def wipe(img: Image.Image, boxes, scale: float) -> Image.Image:
    """The picture of a page with the writing in ``boxes`` (points) taken away: only the inked
    pixels are painted, with the paper around them, so stains and texture stay."""
    a = np.asarray(img.convert("RGB")).copy()
    h, w = a.shape[:2]
    for b in boxes:
        pad = 1.5
        x0, y0 = max(0, int((b[0] - pad) * scale)), max(0, int((b[1] - pad) * scale))
        x1, y1 = min(w, int(math.ceil((b[2] + pad) * scale))), min(h, int(math.ceil((b[3] + pad) * scale)))
        if x1 - x0 < 3 or y1 - y0 < 3:
            continue
        part = a[y0:y1, x0:x1]
        n = max(1, (x1 - x0) // 160)  # paper darkens towards the spine: a shade for every stretch
        for i in range(n):
            u, v = (x1 - x0) * i // n, (x1 - x0) * (i + 1) // n
            cell = part[:, u:v]
            flat = cell.reshape(-1, 3)
            paper = np.median(flat, axis=0)
            if paper.sum() < 330 and np.percentile(flat.sum(axis=1), 90) - paper.sum() > 200:
                pass  # light writing on a dark field: the field is the paper
            off = np.abs(cell.astype(np.int32) - paper).sum(axis=2) > 48
            m = np.asarray(Image.fromarray((off * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))) > 0
            clean = cell[~m]
            cell[m] = np.median(clean, axis=0) if len(clean) > 20 else paper
    return Image.fromarray(a)


def erase_boxes(d: dict) -> list[list[float]]:
    return [ln["box"] for ln in d["lines"]] + d["formulas"]


# ------------------------------------------------------------------ writing it into the PDF
def straighten(pdf: fitz.Document, page_no: int, turn: int, lean: float, paper=(255, 255, 255)) -> None:
    """Turn the page upright and its lines level; ``paper`` fills the corners this uncovers."""
    page = pdf.load_page(page_no - 1)
    if turn:
        page.set_rotation((page.rotation - turn) % 360)  # PDF turns clockwise
    if page.rotation:
        page.remove_rotation()
        page = pdf.load_page(page_no - 1)
    if not lean:
        return
    page.wrap_contents()
    # around the middle of what one sees of the page, in the PDF's own coordinates
    mid = fitz.Point((page.rect.x0 + page.rect.x1) / 2, (page.rect.y0 + page.rect.y1) / 2) * ~page.transformation_matrix
    c, s = math.cos(math.radians(lean)), math.sin(math.radians(lean))
    m = (c, s, -s, c, mid.x - c * mid.x + s * mid.y, mid.y - s * mid.x - c * mid.y)
    box = page.mediabox
    size = 2 * max(box.width, box.height)
    r, g, b = (v / 255 for v in paper)
    under = f"q {r:.3f} {g:.3f} {b:.3f} rg {mid.x - size:.1f} {mid.y - size:.1f} {2 * size:.1f} {2 * size:.1f} re f Q\n"
    first, last = pdf.get_new_xref(), pdf.get_new_xref()
    pdf.update_object(first, "<<>>")
    pdf.update_stream(first, (under + "q " + " ".join(f"{v:.6f}" for v in m) + " cm\n").encode())
    pdf.update_object(last, "<<>>")
    pdf.update_stream(last, b"\nQ\n")
    inner = " ".join(f"{x} 0 R" for x in page.get_contents())
    pdf.xref_set_key(page.xref, "Contents", f"[{first} 0 R {inner} {last} 0 R]")


def write_text(pdf: fitz.Document, page_no: int, d: dict) -> None:
    """The words as an invisible layer over the picture: they can be selected, copied and found."""
    page = pdf.load_page(page_no - 1)
    for ln in d["lines"]:
        t = ln["text"].strip()
        x0, _, x1, _ = ln["box"]
        if not t or (not ln.get("words") and ln["formula"]):  # text up the side of a figure
            continue
        latin = all(ord(c) < 256 for c in t)
        font = "helv" if latin else "china-s"
        size = max(3.0, ln["size"])
        try:
            wide = fitz.get_text_length(t, fontname=font, fontsize=size)
            at = fitz.Point(x0, ln["base"])
            page.insert_text(at, t, fontsize=size, fontname=font, render_mode=3,
                             morph=(at, fitz.Matrix(max(0.2, min(5.0, (x1 - x0) / max(wide, 1))), 1)))
        except Exception:  # noqa: BLE001 — one line less to select
            continue


def strip_text(pdf: fitz.Document, page_no: int) -> bool:
    """A scanner's own hidden text goes: it would be selected together with the new one. False:
    there is also text one can see (a stamp, a page number), so everything stays as it is."""
    page = pdf.load_page(page_no - 1)
    if not (page.get_text() or "").strip():
        return True
    if visible_text(page):
        return False
    page.add_redact_annot(page.rect, fill=False, cross_out=False)
    page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE, text=fitz.PDF_REDACT_TEXT_REMOVE)
    return True


def apply(pdf: fitz.Document, page_no: int, d: dict) -> None:
    """One page of the PDF after it was read: straight, with its text underneath."""
    if not d["lines"]:
        return
    fresh = strip_text(pdf, page_no)
    straighten(pdf, page_no, d["turn"], d["lean"], d.get("paper") or (255, 255, 255))
    if fresh:
        write_text(pdf, page_no, d)


# ------------------------------------------------------------------ when pages move
def renumber(doc_dir: Path, order: list[int]) -> None:
    """Pages now stand in ``order`` (their old numbers): what was read goes along."""
    d = scan_dir(doc_dir)
    if not d.is_dir():
        return
    old = {n: _side(doc_dir, n).read_text(encoding="utf-8") for n in range(1, 5000) if _side(doc_dir, n).is_file()} \
        if any(d.glob("[0-9]*.json")) else {}
    for n in old:
        _side(doc_dir, n).unlink()
    for i, n in enumerate(order):
        if n in old:
            _side(doc_dir, i + 1).write_text(old[n], encoding="utf-8")
    st = load_state(doc_dir)
    if st and st.get("pages"):
        had = set(st["pages"])
        save_state(doc_dir, {**st, "pages": [i + 1 for i, n in enumerate(order) if n in had]})


def store(doc_dir: Path, page_no: int, d: dict) -> None:
    scan_dir(doc_dir).mkdir(parents=True, exist_ok=True)
    _side(doc_dir, page_no).write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")


def load_state(doc_dir: Path) -> dict | None:
    """{"pages": which pages are scans, "on": reading them was started, "no": the reader said no}"""
    try:
        return json.loads((scan_dir(doc_dir) / "state.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def save_state(doc_dir: Path, st: dict) -> None:
    scan_dir(doc_dir).mkdir(parents=True, exist_ok=True)
    (scan_dir(doc_dir) / "state.json").write_text(json.dumps(st), encoding="utf-8")
