"""Low-level page extraction: raw text blocks, tables, images (PyMuPDF)."""
from __future__ import annotations

import base64
import re
import unicodedata
from pathlib import Path

import pymupdf as fitz


def _sniff_ext(data: bytes) -> str:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:2] == b"\xff\xd8":
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return "png"


def _bands(centers: list[float], n: int) -> list[float]:
    """Representative centers of n clusters along one axis (simple quantile seeding)."""
    if not centers:
        return [0.0] * n
    s = sorted(centers)
    return [s[min(len(s) - 1, int((i + 0.5) * len(s) / n))] for i in range(n)]


def _visual_rows(picked: list[tuple]) -> list[str]:
    """(centre y, left x, height, text) pieces grouped into visual lines by vertical centre
    (robust to sub/superscripts), each line read left to right."""
    # Math fonts may report absurdly tall boxes → cap heights at 1.5× median.
    hs = sorted(p[2] for p in picked)
    cap = 1.5 * hs[len(hs) // 2]
    picked = sorted((p[0], p[1], min(p[2], cap), p[3]) for p in picked)
    lines: list[list[tuple]] = []
    for p in picked:
        if lines:
            line = lines[-1]
            lcy = sum(q[0] for q in line) / len(line)
            lh = max(q[2] for q in line)
            if abs(p[0] - lcy) <= 0.6 * max(lh, p[2]):
                line.append(p)
                continue
        lines.append([p])
    return [" ".join(q[3] for q in sorted(line, key=lambda q: q[1])) for line in lines]


def _words_in_bbox(words: list[tuple], bbox: list[float], token=None) -> str:
    """Assemble cell text from word geometry (reading order), avoiding tbl.extract() quirks.
    ``token(word_tuple)`` may stand in for a word's text."""
    x0, y0, x1, y1 = bbox
    picked = []
    for w in words:
        wx0, wy0, wx1, wy1, word = w[0], w[1], w[2], w[3], w[4]
        wcx, wcy = (wx0 + wx1) / 2, (wy0 + wy1) / 2
        if x0 - 1 <= wcx <= x1 + 1 and y0 - 1 <= wcy <= y1 + 1:
            picked.append((wcy, wx0, max(wy1 - wy0, 1.0), token(w) if token else word))
    if not picked:
        return ""
    rows = _visual_rows(picked)
    text = rows[0]
    for nxt in rows[1:]:
        # "torque-" / "speed characteristics": a compound broken at its hyphen, not two words
        glue = "" if re.search(r"[A-Za-z]-$", text) and nxt[:1].islower() else " "
        text += glue + nxt
    text = re.sub(r"\s+([,.;:!?)\]}])", r"\1", text)
    text = re.sub(r"([(\[{])\s+", r"\1", text)
    return text.strip()


_RUN_MARK = re.compile("\x00(m\\d+)([01])\x00")


def _cell_placeholders(words: list[tuple], bbox: list[float], marks: list[tuple], runs: dict[str, tuple]) -> str | None:
    """A table cell's text with its formulas as {{mN}}, found by where the words are: a word
    lying mostly on pieces of formula N stands for formula N. Matching the formula's text
    instead fails when its pieces read in another order in the cell (a numerator on the
    line above, the path letter under an integral sign on the line below). ``runs``: id →
    (bbox, baseline); the placeholder goes where the formula's baseline row is."""
    def token(w):
        # how much of the word's width lies on a formula's pieces, measured in a thin band
        # round the word's middle (math fonts can report words several lines tall)
        width = max(w[2] - w[0], 1e-6)
        cy = (w[1] + w[3]) / 2
        half = max(1.0, 0.2 * min(w[3] - w[1], 24.0))
        cover: dict[str, float] = {}
        for (bx0, by0, bx1, by1), rid in marks:
            if rid in runs and by0 <= cy + half and by1 >= cy - half:
                ix = min(w[2], bx1) - max(w[0], bx0)
                if ix > 0:
                    cover[rid] = cover.get(rid, 0.0) + ix
        if not cover:
            return w[4]
        rid = max(cover, key=cover.get)
        if cover[rid] < 0.45 * width:
            return w[4]
        # punctuation of the sentence stuck to the formula ("width T,") reaches past the
        # whole formula: it stays text
        (rx0, _, rx1, _), base = runs[rid]
        lead = re.match(r"[(\[]*", w[4]).group() if w[0] < rx0 - 0.5 else ""
        tail = re.search(r"[,;:.!?)\]]*$", w[4]).group() if w[2] > rx1 + 0.5 else ""
        main = "1" if cy - max(half, 0.5 * min(w[3] - w[1], 24.0)) - 1 <= base <= cy + 0.5 * min(w[3] - w[1], 24.0) + 1 else "0"
        return lead + "\x00" + rid + main + "\x00" + tail

    text = _words_in_bbox(words, bbox, token)
    found = _RUN_MARK.findall(text)
    if not found:
        return None
    on_row = {rid for rid, main in found if main == "1"}
    done: set[str] = set()

    def sub(m):
        rid, main = m.group(1), m.group(2)
        if rid in done or (rid in on_row and main != "1"):
            return ""  # a numerator above / a limit below: the formula is put on its own row
        done.add(rid)
        return "{{" + rid + "}}"

    out = _RUN_MARK.sub(sub, text)
    out = re.sub(r"[ \t]{2,}", " ", out)
    out = re.sub(r"\s+([,.;:!?)\]}])", r"\1", out)
    return out.strip()


# Word-exported math fonts often map every glyph to the same char twice (the
# second copy has zero advance) → "𝑁𝑁", "𝑇𝑇". Collapse such pairs.
_MATH_DUP = re.compile("([\U0001D400-\U0001D7FF])\\1")


# The Symbol font keeps its letters in the private area: position in the font -> character
_SYMBOL = {0xF000 + code: ch for start, chars in (
    (0x22, "∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥"),
    (0x61, "αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼"),
    (0xA2, "′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…"),
    (0xC4, "⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓"),
    (0xE5, "∑"), (0xF2, "∫"),
) for code, ch in enumerate(chars, start)}


def _symbol_letters(raw_blocks: list[dict]) -> dict[int, str]:
    """What the private characters on this page stand for, where they are set in Symbol
    (words come without their font)."""
    seen = {ord(ch) for rb in raw_blocks for ln in rb.get("lines", []) for sp in ln["spans"]
            if "symbol" in (sp.get("font") or "").lower() for ch in (sp.get("text") or "")}
    return {code: ch for code, ch in _SYMBOL.items() if code in seen}


def _fix_text(text: str, dedupe: bool) -> str:
    return _MATH_DUP.sub(r"\1", text) if dedupe and text else text


class _Printed:
    """Text set twice at the same place (a shadow, letters made bold by printing them again,
    a title that lies on the slide and on its template) is read once."""

    def __init__(self) -> None:
        self.at: dict[str, list[tuple[float, float]]] = {}

    def before(self, text: str, x: float, y: float) -> bool:
        text = text.strip()
        if not text:
            return False
        known = self.at.setdefault(text, [])
        if any(abs(x - a) < 1.2 and abs(y - b) < 1.2 for a, b in known):
            return True
        known.append((x, y))
        return False


def _ink(raw: dict, block: int, line: int, span: int, text: str) -> tuple[float, float] | None:
    """Where the letters of a piece begin and end. " h" begins with the space before it: the
    picture of that formula took the edge of the letter in front of it along."""
    if text == text.strip() or not text.strip():
        return None
    try:
        chars = [c for c in raw["blocks"][block]["lines"][line]["spans"][span]["chars"] if c["c"].strip()]
        return round(chars[0]["bbox"][0], 2), round(chars[-1]["bbox"][2], 2)
    except (KeyError, IndexError):
        return None


def _page_has_dup_glyphs(raw: dict) -> bool:
    """Detect the zero-width duplicate-glyph pattern in math fonts."""
    for blk in raw.get("blocks", []):
        for ln in blk.get("lines", []) if blk.get("type") == 0 else []:
            for sp in ln.get("spans", []):
                chars = sp.get("chars", [])
                for a, b in zip(chars, chars[1:]):
                    if (
                        a["c"] == b["c"]
                        and "\U0001D400" <= a["c"] <= "\U0001D7FF"
                        and abs(b["bbox"][2] - b["bbox"][0]) < 0.05
                    ):
                        return True
    return False


def _cluster_bounds(xs: list[float], lo: float, hi: float, tol: float = 8.0) -> list[float]:
    """Collapse x-edges closer than ``tol`` (padding/separator slivers) into one boundary."""
    xs = sorted(x for x in xs if lo - 1 <= x <= hi + 1)
    groups: list[list[float]] = []
    for x in xs:
        if groups and x - groups[-1][-1] <= tol:
            groups[-1].append(x)
        else:
            groups.append([x])
    bounds = []
    for g in groups:
        if min(g) <= lo + tol:
            bounds.append(lo)
        elif max(g) >= hi - tol:
            bounds.append(hi)
        else:
            bounds.append(sum(g) / len(g))
    out = sorted(set([lo, hi] + bounds))
    return out


def _nearest(bounds: list[float], x: float) -> int:
    return min(range(len(bounds)), key=lambda i: abs(bounds[i] - x))


def _clean_split(words: list[tuple], bbox: list[float], bounds: list[float], c0: int, c1: int,
                 min_gap: float = 8.0) -> bool:
    """Can a cell spanning columns c0..c1 be split at the interior column bounds?

    True when its words occupy ≥2 columns and every interior boundary falls in a
    clear horizontal gap (≥ ``min_gap``) of the words' x-projection — i.e. the
    row simply had no vertical rules. Normal word spacing (~3pt) never splits.
    """
    x0, y0, x1, y1 = bbox
    inside = [w for w in words if x0 - 1 <= (w[0] + w[2]) / 2 <= x1 + 1 and y0 - 1 <= (w[1] + w[3]) / 2 <= y1 + 1]
    if not inside:
        return False
    cols = set()
    for w in inside:
        cx = (w[0] + w[2]) / 2
        cols.add(next((k for k in range(c0, c1) if cx <= bounds[k + 1]), c1 - 1))
    if len(cols) < 2:
        return False
    occ: list[list[float]] = []
    for a, b in sorted((w[0], w[2]) for w in inside):
        if occ and a <= occ[-1][1]:
            occ[-1][1] = max(occ[-1][1], b)
        else:
            occ.append([a, b])
    for k in range(c0 + 1, c1):
        b = bounds[k]
        left = max((o[1] for o in occ if o[1] <= b), default=None)
        right = min((o[0] for o in occ if o[0] >= b), default=None)
        if any(o[0] < b < o[1] for o in occ):
            return False  # a word straddles the boundary
        if left is not None and right is not None and right - left < min_gap:
            return False
    return True


def _normalize_table(tbl, words: list[tuple]) -> tuple[int, int, list[dict]]:
    """Turn a PyMuPDF table into a clean (row, col, colspan) grid.

    Fixes the common failure modes of ``find_tables`` on Word/LaTeX output:
    sliver columns from cell padding / fill gaps, body rows without vertical
    rules collapsed into one full-width cell, and wrapped text creating
    sub-rows.
    """
    rows = [r for r in tbl.rows if any(c is not None for c in r.cells)]
    if not rows:
        return 0, 0, []
    tx0, ty0, tx1, ty1 = tbl.bbox
    xs = [v for r in rows for c in r.cells if c is not None for v in (c[0], c[2])]
    bounds = _cluster_bounds(xs, tx0, tx1)
    n_cols = len(bounds) - 1

    def col_range(c) -> tuple[int, int]:
        if c[2] - c[0] < 10:  # sliver: attribute by center
            cx = (c[0] + c[2]) / 2
            k = next((k for k in range(n_cols) if cx <= bounds[k + 1]), n_cols - 1)
            return k, k + 1
        a, b = _nearest(bounds, c[0]), _nearest(bounds, c[2])
        a = min(a, n_cols - 1)
        return a, max(b, a + 1)

    grid_rows: list[dict] = []  # each: {y0, y1, cells: {c0: [c0, c1, bbox]}}
    for r in rows:
        cells = [list(c) for c in r.cells if c is not None]
        ry0 = min(c[1] for c in cells)
        ry1 = max(c[3] for c in cells)
        parent = grid_rows[-1] if grid_rows else None
        is_sub = parent is not None and ry0 >= parent["y0"] - 1 and ry1 <= parent["y1"] + 1
        target = parent if is_sub else {"y0": ry0, "y1": ry1, "cells": {}}
        for c in cells:
            a, b = col_range(c)
            # merge into an existing cell overlapping this column range
            hit = next((k for k, v in target["cells"].items() if v[0] < b and a < v[1]), None)
            if hit is None:
                target["cells"][a] = [a, b, c]
            else:
                v = target["cells"].pop(hit)
                bb = [min(v[2][0], c[0]), min(v[2][1], c[1]), max(v[2][2], c[2]), max(v[2][3], c[3])]
                na, nb = min(v[0], a), max(v[1], b)
                target["cells"][na] = [na, nb, bb]
        if not is_sub:
            grid_rows.append(target)

    out: list[dict] = []
    for ri, gr in enumerate(grid_rows):
        y0, y1 = gr["y0"], gr["y1"]
        for a in sorted(gr["cells"]):
            ca, cb, bb = gr["cells"][a]
            bb = [bb[0], y0, bb[2], y1]  # cells fill the row height
            if cb - ca > 1 and _clean_split(words, bb, bounds, ca, cb):
                for k in range(ca, cb):
                    out.append({"row": ri, "col": k, "bbox": [bounds[k], y0, bounds[k + 1], y1]})
            else:
                cell = {"row": ri, "col": ca, "bbox": [max(bb[0], bounds[ca]) if cb - ca == 1 else bounds[ca], y0,
                                                       bounds[cb], y1]}
                if cb - ca > 1:
                    cell["colspan"] = cb - ca
                out.append(cell)
    return len(grid_rows), n_cols, out


def _grid_without_bars(bbox: list[float], rules: tuple) -> tuple[int, int, list[dict]] | None:
    """The cells of a ruled table that has fractions in it, from its rules alone.

    Taken for rules, the bars make a sheet of five worked answers a table of 34 rows and four
    columns. A rule of the table ends at rules that cross it, a bar in the open.
    None: no bars here, or not a plain grid.
    """
    x0, y0, x1, y1 = bbox
    near = 3.0
    vs = [v for v in rules[1] if x0 - 4 <= v[0] <= x1 + 4 and min(v[2], y1) - max(v[1], y0) > 0]
    hs = [h for h in rules[0] if y0 - 4 <= h[0] <= y1 + 4 and min(h[2], x1) - max(h[1], x0) > 0]

    def held(h: tuple[float, float, float]) -> bool:
        return all(any(abs(x - end) <= near and a - near <= h[0] <= b + near for x, a, b in vs) for end in (h[1], h[2]))

    real = [h for h in hs if held(h)]
    bars = [h for h in hs if h not in real]
    if len(bars) < 2 or len(real) < 2 or any(b - a > 0.35 * (x1 - x0) for _, a, b in bars):
        return None
    sides = [v for v in vs if all(any(abs(y - end) <= near and a - near <= v[0] <= b + near for y, a, b in real) for end in (v[1], v[2]))]

    def places(at: list[float]) -> list[float]:
        out: list[float] = []
        for p in sorted(at):
            if not out or p - out[-1] > near:
                out.append(p)
        return out

    ys, xs = places([h[0] for h in real]), places([v[0] for v in sides])
    if len(ys) < 2 or len(xs) < 2:
        return None

    def ruled(lines: list[tuple], at: float, a: float, b: float) -> bool:
        return any(abs(p - at) <= near and min(q, b) - max(o, a) >= 0.9 * (b - a) for p, o, q in lines)

    n_rows, n_cols = len(ys) - 1, len(xs) - 1
    owner: dict[tuple[int, int], tuple[int, int]] = {}
    out: list[dict] = []
    for r in range(n_rows):
        for c in range(n_cols):
            if (r, c) in owner:
                continue
            c2 = c + 1
            while c2 < n_cols and (r, c2) not in owner and not ruled(sides, xs[c2], ys[r], ys[r + 1]):
                c2 += 1
            r2 = r + 1
            while r2 < n_rows and not any(ruled(real, ys[r2], xs[k], xs[k + 1]) for k in range(c, c2)):
                r2 += 1
            for rr in range(r, r2):
                for cc in range(c, c2):
                    if (rr, cc) in owner:
                        return None  # not made of rectangles
                    owner[rr, cc] = (r, c)
            cell = {"row": r, "col": c, "bbox": [xs[c], ys[r], xs[c2], ys[r2]]}
            if c2 - c > 1:
                cell["colspan"] = c2 - c
            out.append(cell)
    return n_rows, n_cols, out


def _page_rules(page: fitz.Page) -> tuple[list[tuple[float, float, float]], list[tuple[float, float, float]]]:
    """Horizontal (y, x0, x1) and vertical (x, y0, y1) rules drawn on the page.

    Collinear pieces (Word draws a border per cell) are joined into one rule.
    """
    hs: list[tuple[float, float, float]] = []
    vs: list[tuple[float, float, float]] = []
    try:
        drawings = page.get_drawings()
    except Exception:
        return [], []
    for dr in drawings:
        for it in dr.get("items", []):
            if it[0] == "l":
                a, b = it[1], it[2]
                if abs(a.y - b.y) < 0.8:
                    hs.append(((a.y + b.y) / 2, min(a.x, b.x), max(a.x, b.x)))
                elif abs(a.x - b.x) < 0.8:
                    vs.append(((a.x + b.x) / 2, min(a.y, b.y), max(a.y, b.y)))
            elif it[0] == "re":
                r = it[1]
                if r.height < 2.0 and r.width > 2.0:
                    hs.append(((r.y0 + r.y1) / 2, r.x0, r.x1))
                elif r.width < 2.0 and r.height > 2.0:
                    vs.append(((r.x0 + r.x1) / 2, r.y0, r.y1))

    def join(segs: list[tuple[float, float, float]]) -> list[tuple[float, float, float]]:
        out: list[list[float]] = []
        for pos, a, b in sorted(segs, key=lambda t: (round(t[0] * 2) / 2, t[1])):
            last = out[-1] if out else None
            if last and abs(last[0] - pos) < 0.8 and a <= last[2] + 2.0:
                last[2] = max(last[2], b)
            else:
                out.append([pos, a, b])
        return [(o[0], o[1], o[2]) for o in out]

    return join(hs), join(vs)


_SUP_MAP = str.maketrans("0123456789+-−n", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻ⁿ")
_SUP_RE = re.compile(r"^[0-9+\-−n]{1,4}$")


def _plain_superscripts(raw_blocks: list[dict]) -> list[tuple[list[float], str, str, str]]:
    """A raised exponent in the text font ("10" + small "5") reads "105" once the spans are joined,
    and is translated as one hundred and five. Such spans become Unicode superscripts (10⁵).

    Spans already inside a formula keep their original rendering and are left alone.
    Returns (bbox, text before it, plain text, superscript text) for the table cells,
    whose text is assembled from words instead of spans.
    """
    fixes = []
    for blk in raw_blocks:
        for ln in blk["lines"]:
            prev = None
            for sp in ln["spans"]:
                t = (sp.get("text") or "").strip()
                if t and prev is not None and not sp.get("m") and not prev.get("m") \
                        and _SUP_RE.match(t) and any(ch.isdigit() or ch == "n" for ch in t) \
                        and sp["size"] < 0.8 * prev["size"] \
                        and (sp.get("flags", 0) & 1 or sp["bbox"][3] < prev["bbox"][3] - 0.2 * prev["size"]) \
                        and (prev.get("text") or "")[-1:].isalnum():
                    sup = t.translate(_SUP_MAP)
                    fixes.append((list(sp["bbox"]), (prev.get("text") or "").strip()[-6:], t, sup))
                    sp["text"] = (sp.get("text") or "").replace(t, sup, 1)
                if t:
                    prev = sp
    return fixes


def _split_by_partial_rules(cells: list[dict], n_rows: int, rules: tuple) -> tuple[int, list[dict]]:
    """Rows that exist only in some columns (the other columns are vertically merged cells).

    "Shunt / Series / Compound" in the first column, one tall "up to 10⁵" beside them:
    find_tables sees one row, and three labels become one cell. A horizontal rule that
    crosses a cell from side to side inside its row splits that cell; cells it does not
    cross stay tall and simply start at the first of the new rows.
    """
    hs = rules[0] if rules else []
    if not hs or not cells:
        return n_rows, cells
    by_row: dict[int, list[dict]] = {}
    for c in cells:
        by_row.setdefault(c["row"], []).append(c)
    out: list[dict] = []
    new_row = 0
    changed = False
    for r in sorted(by_row):
        row = by_row[r]
        y0 = min(c["bbox"][1] for c in row)
        y1 = max(c["bbox"][3] for c in row)

        def cuts_of(c: dict) -> list[float]:
            x0, _, x1, _ = c["bbox"]
            ys = sorted(y for y, a, b in hs
                        if y0 + 6 < y < y1 - 6 and min(b, x1) - max(a, x0) >= 0.9 * (x1 - x0))
            return [y for i, y in enumerate(ys) if i == 0 or y - ys[i - 1] > 2]

        per_cell = [cuts_of(c) for c in row]
        all_cuts: list[float] = []
        for y in sorted(y for ys in per_cell for y in ys):
            if not all_cuts or y - all_cuts[-1] > 2:
                all_cuts.append(y)
        # a rule across every cell is a normal row border find_tables chose to ignore: not ours to undo
        if not all_cuts or all(len(ys) == len(all_cuts) for ys in per_cell):
            for c in row:
                out.append({**c, "row": new_row})
            new_row += 1
            continue
        changed = True
        edges = [y0, *all_cuts, y1]
        for c, ys in zip(row, per_cell):
            mine = [c["bbox"][1], *ys, c["bbox"][3]]
            for a, b in zip(mine, mine[1:]):
                sub = min(range(len(edges) - 1), key=lambda k: abs(edges[k] - a))
                piece = {k: v for k, v in c.items() if k not in ("text", "ph", "math", "math_ids")}
                piece.update(row=new_row + sub, bbox=[c["bbox"][0], a, c["bbox"][2], b])
                out.append(piece)
        new_row += len(edges) - 1
    if not changed:
        return n_rows, cells
    out.sort(key=lambda c: (c["row"], c["col"]))
    return new_row, out


_VALUE = re.compile(r"^[(\[]?[<>≤≥~≈±+\-−–]?\s?[$£€]?\d[\d.,:/]*(?:\s?[×x]\s?\d+)?\s?(?:%|[a-zA-Zµμ°Ω]{1,3})?[)\]*†‡]?$|^[-−–—]$|^(?:n/?a|yes|no)$", re.I)


def _split_records(cells: list[dict], n_rows: int, words: list[tuple], rules: tuple) -> tuple[int, list[dict]]:
    """Rows that no rule parts: "Oak / Elm / Ash" in one cell, "12.5 / 9.1 / 14.0" beside it.

    Common in LaTeX tables, which often have rules down the table but few across it: find_tables
    makes one row of all of them, and the translation of three names in one cell no longer
    stands beside its numbers. A column with a single value on each line shows that every line
    is a record; the other columns have to keep to the same lines. Text that wraps does not.
    """
    if not cells:
        return n_rows, cells
    hs = rules[0] if rules else []
    by_row: dict[int, list[dict]] = {}
    for c in cells:
        by_row.setdefault(c["row"], []).append(c)
    out: list[dict] = []
    new_row = 0
    for r in sorted(by_row):
        row = by_row[r]
        cuts = _record_cuts(row, words, hs)
        if not cuts:
            out.extend({**c, "row": new_row} for c in row)
            new_row += 1
            continue
        for c in row:
            x0, y0, x1, y1 = c["bbox"]
            edges = [y0, *cuts, y1]
            for k in range(len(edges) - 1):
                piece = {key: v for key, v in c.items() if key not in ("text", "ph", "math", "math_ids")}
                piece.update(row=new_row + k, bbox=[x0, edges[k], x1, edges[k + 1]])
                out.append(piece)
        new_row += len(cuts) + 1
    return new_row, out


def _record_cuts(row: list[dict], words: list[tuple], hs: list[tuple]) -> list[float]:
    """Where to cut a row into its records (y), or nothing."""
    if len(row) < 2 or any(c.get("colspan", 1) > 1 for c in row):
        return []
    y0 = min(c["bbox"][1] for c in row)
    y1 = max(c["bbox"][3] for c in row)
    if any(c["bbox"][1] > y0 + 3 or c["bbox"][3] < y1 - 3 for c in row):
        return []  # cells of different heights: rules part them already
    columns: list[list[tuple[float, float, str]]] = []  # per column: (centre, height, text) of its lines
    for c in row:
        x0, _, x1, _ = c["bbox"]
        mine = [w for w in words if x0 - 1 <= (w[0] + w[2]) / 2 <= x1 + 1 and y0 - 1 <= (w[1] + w[3]) / 2 <= y1 + 1]
        lines: list[list[tuple]] = []
        for w in sorted(mine, key=lambda w: (w[1] + w[3]) / 2):
            cy = (w[1] + w[3]) / 2
            if lines and cy - sum((v[1] + v[3]) / 2 for v in lines[-1]) / len(lines[-1]) <= 0.45 * (w[3] - w[1]):
                lines[-1].append(w)
            else:
                lines.append([w])
        columns.append([(sum((v[1] + v[3]) / 2 for v in ln) / len(ln), max(v[3] - v[1] for v in ln),
                         " ".join(v[4] for v in sorted(ln, key=lambda v: v[0]))) for ln in lines])
    full = [col for col in columns if col]
    most = max((len(col) for col in full), default=0)
    if most < 2 or len(full) < 2:
        return []
    # the columns with one value to a line: they say where the records are
    witnesses = [col for col in full if len(col) == most and all(_VALUE.match(t) for _, _, t in col)]
    if not witnesses:
        return []
    at = [y for y, _, _ in witnesses[0]]
    height = max(h for _, h, _ in witnesses[0])
    if min(b - a for a, b in zip(at, at[1:])) < 0.8 * height:
        return []  # a fraction, or a number with its exponent
    if any(y0 + 3 < y < y1 - 3 and min(b, row[-1]["bbox"][2]) - max(a, row[0]["bbox"][0]) > 0 for y, a, b in hs):
        return []  # fraction bars
    others = 0
    for col in full:
        hits = [min(range(most), key=lambda k: abs(at[k] - y)) for y, _, _ in col]
        if len(set(hits)) != len(hits) or any(abs(at[k] - y) > 0.3 * height for k, (y, _, _) in zip(hits, col)):
            return []  # (centred beside several lines, or lines of its own: not one record to a line)
        texts = [t for _, _, t in col]
        if len(col) > 1 and texts[0][:1].isupper() and any(t[:1].isalpha() and t[:1].islower() for t in texts[1:]):
            return []  # "Long name of a / single thing"
        others += len(col) == most
    if others < 2:
        return []  # (one column of numbers beside a single entry may belong to that entry)
    return [(a + b) / 2 for a, b in zip(at, at[1:])]


_SENTENCE_END = re.compile(r"[.:;!?。：；！？)\]]\s*$")


def _merge_wrapped_rows(cells: list[dict], n_rows: int, rules: tuple, words: list[tuple]) -> tuple[int, list[dict]]:
    """Rejoin table rows that are really the wrapped lines of tall cells.

    Without rules between them, ``find_tables`` turns every text line of a
    tall Word cell ("Adequate / understanding of / the problem. / …") into a
    row of its own; translated line by line, the fragments come out broken,
    shrunk, or left in English. Rows are joined when they sit between the same
    two horizontal rules, the band is boxed by vertical rules, and the column
    text clearly runs on from line to line. Data tables with one record per
    line (no continuation) and booktabs tables (no vertical rules) are left alone.
    """
    hs, vs = rules
    if n_rows < 3 or not hs or not vs:
        return n_rows, cells
    tx0 = min(c["bbox"][0] for c in cells)
    tx1 = max(c["bbox"][2] for c in cells)
    ty0 = min(c["bbox"][1] for c in cells)
    ty1 = max(c["bbox"][3] for c in cells)
    width = tx1 - tx0
    ys = sorted({round(y, 1) for y, a, b in hs
                 if ty0 - 40 <= y <= ty1 + 40 and min(b, tx1) - max(a, tx0) >= 0.6 * width})
    if len(ys) < 2:
        return n_rows, cells
    rows: dict[int, list[dict]] = {}
    for c in cells:
        rows.setdefault(c["row"], []).append(c)
    row_y = {r: (min(c["bbox"][1] for c in cs) + max(c["bbox"][3] for c in cs)) / 2 for r, cs in rows.items()}

    def band_of(y: float) -> int | None:
        for k in range(len(ys) - 1):
            if ys[k] - 0.5 <= y <= ys[k + 1] + 0.5:
                return k
        return None

    bands: dict[int, list[int]] = {}
    for r in sorted(rows):
        k = band_of(row_y[r])
        bands.setdefault(k if k is not None else -1 - r, []).append(r)

    def boxed(k: int) -> bool:
        y0, y1 = ys[k], ys[k + 1]
        h = y1 - y0
        inner = [x for x, a, b in vs if tx0 + 4 < x < tx1 - 4 and min(b, y1) - max(a, y0) >= 0.9 * h]
        return len(inner) >= 1

    def runs_on(rs: list[int]) -> bool:
        cont = total = 0
        for a, b in zip(rs, rs[1:]):
            by_col_a = {c["col"]: c.get("text", "") for c in rows[a]}
            for c in rows[b]:
                prev, nxt = (by_col_a.get(c["col"]) or "").strip(), (c.get("text") or "").strip()
                if not prev or not nxt:
                    continue
                total += 1
                if nxt[:1].islower() or not _SENTENCE_END.search(prev):
                    cont += 1
        return total >= 3 and cont >= 0.6 * total

    for c in cells:  # text is needed to judge continuity
        if "text" not in c:
            c["text"] = _words_in_bbox(words, c["bbox"])
    merge = {k for k, rs in bands.items() if k >= 0 and len(rs) >= 2 and boxed(k) and runs_on(rs)}
    if not merge:
        return n_rows, cells

    out: list[dict] = []
    new_row = 0
    for k in sorted(bands, key=lambda k: min(row_y[r] for r in bands[k])):
        rs = bands[k]
        if k not in merge:
            for r in rs:
                for c in rows[r]:
                    out.append({**c, "row": new_row})
                new_row += 1
            continue
        cols: dict[int, dict] = {}
        for r in rs:
            for c in rows[r]:
                cur = cols.get(c["col"])
                if cur is None:
                    cols[c["col"]] = {k2: v for k2, v in c.items() if k2 != "text"}
                else:
                    b0, b1 = cur["bbox"], c["bbox"]
                    cur["bbox"] = [min(b0[0], b1[0]), b0[1], max(b0[2], b1[2]), b0[3]]
                    if c.get("colspan", 1) > cur.get("colspan", 1):
                        cur["colspan"] = c["colspan"]
        for col in sorted(cols):
            c = cols[col]
            bb = c["bbox"]
            # the cell is the whole band between the two rules (inside the border)
            c["bbox"] = [bb[0], ys[k] + 0.5, bb[2], ys[k + 1] - 0.5]
            c["row"] = new_row
            out.append(c)
        new_row += 1
    for c in out:
        c.pop("text", None)
    return new_row, out


EXTRACT_VER = 32  # v32: the bars of fractions inside a table are not its rules; records of a table that no rules part are rows of their own; v31: table cells know their font and the line their text stands on; entries that start further out than the lines above them (a label with its text set in) are paragraphs of their own; the second line of a sentence set in a listing font is no listing; what stands at the right end of a line (marks, numbers) stays at the right; v30: paragraphs are told apart by the space between them; a letter with its superscript or subscript, and single letters chained to it by operators, are a formula; "tables" made of nothing but fraction bars are not tables; text that does not run from left to right is kept as it is; a cell whose formulas cannot be told from its words is shown from the page; v29: two-column pages read column by column — columns are found from the wide blocks first, so a short heading at the top of the right column no longer pulls both columns into one read row by row; v28: formulas in table cells are found by where their pieces are, not by their text (a fraction's numerator on the line above, an integral's path letter below); text | formula | text stored as separate lines of one block is one line again; misread glyphs are judged by how they come (one or two at a time, not in words) instead of by their ratio to Latin letters, which failed on pages full of squared terms; grad / div / curl are operator names and a formula font may set a stray word; v27: a font a page uses only for math-italic letters (no prose words) is a formula font, whatever its name (Word embeds Cambria Math as "CIDFont+F4"); v26: on a Latin-script page, one-to-three-character pieces of Indic / Ethiopic script are misread formula glyphs (Word Cambria Math: ∂ as Telugu, x as a Tamil digit, big parentheses as Ethiopic); v25: Word Cambria Math exponents that come out as Odia letters are formula pieces; a path of several filled rectangles (Word table borders) covers only those rectangles, not their outline — whole tables of text were taken for hidden; thin rules never hide text; v24: lines the PDF broke at a stacked superscript+subscript are joined again, and such a letter with its scripts is a formula; a formula of only small scripts sits on its line's baseline (superscripts stay raised); v23: a lone control code is a bullet, OT1 ligature codes (0x1B–0x1F) are letters again; a span with any private-use or other undrawable character is a formula, with the rest of its word (arev's remapped math-italic letters); formula letters no longer make the prose around them italic or bold; v22: private-use characters (math letters some fonts map there, e.g. arev's v, w) are formula runs; a bold title line and the plain line under it (author) are separate blocks; centred lines and blocks keep their centring; v21: table rows that exist only in some columns (vertically merged cells beside them) are split at their partial rules, raised exponents in the text font become Unicode superscripts (10⁵, not 105); v20: bold vectors (\\mathbf) and derivative dots inside their formula, centred titles and chart labels wrapped over two lines are one paragraph; v19: text painted over by a later opaque shape or picture (an old chart under a new one) is skipped; v18: lines rebuilt from math pieces (LaTeX fractions, numerators in the text font), formulas on consecutive lines kept apart, vector brackets and tall integral signs inside formula boxes, wordless blocks shown as formulas; v17: a text line broken by Word math into several PDF blocks (fractions, cases) is one line again; v16: wrapped lines of tall ruled table cells rejoined into one cell; v15: code blocks (monospace listings, only comments translated), Courier "o" sub-bullets, brackets pulled into formulas; v8: cell text inset/alignment + hanging list indents; v7: inline bold no longer splits paragraphs; v6 tab-stop segments; v5 mixed-cell placeholders
# v6: tab-stop segments split; v5: formula placeholders inside mixed table cells; v4: same-baseline lines merged; v3: math runs (formula placeholders {{mN}}), formula blocks, math table cells


# ---- math detection ---------------------------------------------------------------
# Formulas are never re-typeset from extracted text (Word/LaTeX math fonts often have
# broken ToUnicode maps, sub/superscripts lose their position). Instead each math run
# gets a placeholder and the reader/exporters show a crop of the original rendering.

MATH_FONT_RE = re.compile(
    r"math|cmmi|cmsy|cmex|cmbsy|cmmib|msam|msbm|symbol|stix|xits|asana|mt-?extra|euclid|rsfs|esint|"
    r"wasy|lmmath|latinmodern-math|mathjax|eusm|eufm|txsy|pxsy|txmi|pxmi|ntxmi|newtxmath",
    re.I,
)
_MONO_RE = re.compile(r"courier|consola|mono|menlo|lucidaconsole", re.I)
# private-use code points (U+E000–U+F8FF) count too: no font of ours can draw them, so
# what they stand for is only known from the original rendering. The arev package, for
# one, writes the math-italic v and w as U+EBF6 / U+EBF7 in an ordinary oblique text font.
MATH_CHAR_RE = re.compile("[\U0001D400-\U0001D7FF\u2200-\u22FF\u2190-\u21FF\u27F0-\u27FF\u2A00-\u2AFF\u0391-\u03C9\u221A\u2202\u2207\uE000-\uF8FF]")
_BRIDGE_RE = re.compile(r"^[\s=+\-−±×·∙/()\[\]{}|,.:;<>^_'′″0-9]*$")
PH_RE = re.compile(r"\{\{m\d+\}\}")
_ACCENTS = "˙¨ˆ˜¯ˇ˘´`⃗"
_CHAIN_RE = re.compile(r"^[\s=+\-−±×·∙/()\[\]|<>˙¨ˆ˜¯ˇ˘´`⃗]*$")


def _bold_letter(sp: dict) -> bool:
    t = (sp.get("text") or "").strip()
    return len(t) == 1 and t.isalpha() and t.isascii() and (
        bool(sp.get("flags", 0) & 16) or bool(re.search(r"CMBX|Bold|-BX", sp.get("font") or ""))
    )


def restore_placeholders(translation: str, runs: list[dict]) -> str | None:
    """Turn the formula text an old translation copied verbatim back into {{mN}}.

    Translations made before formula placeholders existed contain the (often
    garbled) extracted math text, e.g. "𝑇𝑠𝑠𝑠𝑠". The model copies it as-is, so
    it can be located again and replaced — no re-translation needed.
    Returns None when nothing could be mapped.
    """
    text = _MATH_DUP.sub(r"\1", translation)
    # index map over the translation without whitespace (models drop/insert spaces in math)
    keep = [i for i, ch in enumerate(text) if not ch.isspace()]
    compact = "".join(text[i] for i in keep)
    out, last, pos, hit = [], 0, 0, 0
    for run in runs:
        j, needle = -1, ""
        # as the spans run, or line by line as a table cell's text reads (a fraction's
        # numerator sits on the line above "g(u, v) =")
        for form in (run.get("text"), run.get("rows")):
            needle = "".join(_MATH_DUP.sub(r"\1", form or "").split())
            j = compact.find(needle, pos) if needle else -1
            if j >= 0:
                break
        if j < 0:
            continue
        start, end = keep[j], keep[j + len(needle) - 1] + 1
        out.append(text[last:start])
        out.append("{{" + run["id"] + "}}")
        last, pos, hit = end, j + len(needle), hit + 1
    if not hit:
        return None
    out.append(text[last:])
    return "".join(out)


# Word bullets set in Symbol / Wingdings come out as private-use code points
_PUA_BULLETS = {
    "\uf0b7": "•", "\uf0a7": "▪", "\uf0a8": "□", "\uf06c": "●", "\uf06e": "■", "\uf071": "❑",
    "\uf076": "❖", "\uf0d8": "➢", "\uf0e0": "➢", "\uf0fc": "✓", "\uf0fe": "☑", "\uf02d": "–",
}
_SYMBOL_FONT = re.compile(r"symbol|wingding|webding", re.I)
_SYMBOL_BULLETS = {"\uf0b7": "•", "\uf02d": "–"}  # in Symbol itself the others are θ, λ, ν …


# TeX's OT1 encoding puts the ff / fi / fl / ffi / ffl ligatures at 0x1B–0x1F; a font
# embedded without a Unicode map hands those control codes over as they are
_OT1_LIGATURES = {"\x1b": "ff", "\x1c": "fi", "\x1d": "fl", "\x1e": "ffi", "\x1f": "ffl"}
_CONTROL_RE = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")


def _fix_bullets(text: str, font: str) -> str:
    if text and _SYMBOL_FONT.search(font or ""):
        marks = _SYMBOL_BULLETS if "symbol" in font.lower() and "segoe" not in font.lower() else _PUA_BULLETS
        if any(ch in marks for ch in text):
            return "".join(marks.get(ch, ch) for ch in text)
    if text and _CONTROL_RE.search(text) and not MATH_FONT_RE.search(font or ""):
        # (in a math font a lone control code is a piece of a big bracket or brace —
        # TeX's cmex — and stays part of its formula)
        if _CONTROL_RE.fullmatch(text.strip()):
            # a control code alone: a bullet from a font with no Unicode map (seen: 0x88
            # in a LaTeX math font's bullet). Nothing else is drawn as one lone character
            return text.replace(text.strip(), "•")
        if any(ch in _OT1_LIGATURES for ch in text):
            return re.sub(
                "(?<=[A-Za-z])[\x1b-\x1f]|[\x1b-\x1f](?=[A-Za-z])",
                lambda m: _OT1_LIGATURES[m.group(0)], text,
            )
    return text


_PAIRS = {"[": "]", "(": ")", "{": "}"}
_CLOSERS = {v: k for k, v in _PAIRS.items()}


def _unbalanced(text: str) -> tuple[str | None, str | None]:
    """(closer still needed, opener still needed) for a formula's text."""
    need_close = need_open = None
    for o, c in _PAIRS.items():
        n = text.count(o) - text.count(c)
        if n > 0:
            need_close = c
        elif n < 0:
            need_open = o
    if text.count("|") % 2 == 1:
        need_close = need_close or "|"
    return need_close, need_open


def _split_span(sp: dict, n: int) -> tuple[dict, dict]:
    """Split a span after n characters; widths estimated from Helvetica metrics."""
    t = sp.get("text") or ""
    size = sp.get("size") or 10
    x0, y0, x1, y1 = sp["bbox"]
    try:
        whole = fitz.get_text_length(t, fontname="helv", fontsize=size) or 1.0
        part = fitz.get_text_length(t[:n], fontname="helv", fontsize=size)
    except Exception:
        whole, part = float(len(t) or 1), float(n)
    xm = x0 + (x1 - x0) * part / whole
    a = {**sp, "ink": None, "text": t[:n], "bbox": [x0, y0, round(xm, 2), y1]}
    b = {**sp, "ink": None, "text": t[n:], "bbox": [round(xm, 2), y0, x1, y1],
         "origin": [round(xm, 2), (sp.get("origin") or [x0, y1])[1]]}
    return a, b


def _absorb_brackets(spans: list[dict]) -> list[dict]:
    """Pull a bracket that closes (or opens) a formula into the formula's span.

    Word often sets "[1 1 0 1" in Cambria Math but the closing "]" in the body
    font; the formula crop would then stop just before the bracket and the
    translation loses it.
    """
    out = list(spans)
    i = 0
    while i < len(out):
        sp = out[i]
        if not MATH_FONT_RE.search(sp.get("font") or ""):
            i += 1
            continue
        # contiguous math-font spans form the formula text
        j = i
        text = ""
        while j < len(out) and MATH_FONT_RE.search(out[j].get("font") or ""):
            text += out[j].get("text") or ""
            j += 1
        need_close, need_open = _unbalanced(text.strip())
        if need_close and j < len(out):
            nxt = out[j]
            t = nxt.get("text") or ""
            if t[:1] == need_close and not MATH_FONT_RE.search(nxt.get("font") or ""):
                a, b = _split_span(nxt, 1)
                a["force_m"] = True
                out[j:j + 1] = [a, b] if b["text"] else [a]
                j += 1
        if need_open and i > 0:
            prv = out[i - 1]
            t = prv.get("text") or ""
            if t[-1:] == need_open and not MATH_FONT_RE.search(prv.get("font") or ""):
                a, b = _split_span(prv, len(t) - 1)
                b["force_m"] = True
                out[i - 1:i] = [a, b] if a["text"] else [b]
                j += 1
        i = j
    return out


def _mark_decimal_points(raw_blocks: list[dict]) -> None:
    """TeX sets the point of "0.1" in the formula font: a number, not "0 <picture> 1"."""
    for rb in raw_blocks:
        for ln in rb["lines"]:
            spans = [sp for sp in ln["spans"] if sp.get("text")]
            for a, dot, b in zip(spans, spans[1:], spans[2:]):
                if (dot["text"] in (".", ",") and a["text"][-1:].isdigit() and b["text"][:1].isdigit()
                        and a["font"] == b["font"] and not MATH_FONT_RE.search(a["font"])
                        and b["bbox"][0] - a["bbox"][2] < 0.5 * a["size"]):
                    dot["font"] = a["font"]


def _is_math_span(sp: dict) -> bool:
    if sp.get("force_m"):
        return True
    t = (sp.get("text") or "").strip()
    if not t or t in "•·▪‣●○◦■□◆◇–—-*":  # list bullets often come from Symbol fonts
        return False
    if MATH_FONT_RE.search(sp.get("font") or ""):
        return True
    if sp.get("_mfont"):
        # a font this page uses only for formulas (see _mark_math_fonts)
        return True
    if sp.get("_misread"):
        # a glyph whose character map is broken (see _mark_misread_glyphs): what it shows
        # is only known from the page
        return True
    if _PUA_RE.search(t):
        # a private-use character cannot be drawn by any font of ours, so the whole piece
        # is shown from the page (arev remaps single letters of math-italic words this way)
        return True
    n_math = len(MATH_CHAR_RE.findall(t))
    return n_math > 0 and n_math >= 0.5 * len(t.replace(" ", ""))


# characters no font can draw: private-use code points, and control codes left over
# after _fix_bullets (an embedded font with no Unicode map)
_PUA_RE = re.compile("[\uE000-\uF8FF\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")


# function names typeset upright in the text font (LaTeX \\sin, \\arctan, …): not prose words
_OP_NAMES = {
    "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
    "coth", "log", "ln", "lg", "exp", "lim", "liminf", "limsup", "max", "min", "sup", "inf", "det",
    "dim", "ker", "arg", "deg", "mod", "gcd", "lcm", "hom", "tr", "rank", "sgn", "sign", "sinc",
    "rect", "tri", "erf", "erfc", "re", "im", "var", "cov", "diag", "span", "rem", "dx", "dt", "ds",
    "dy", "dz", "dB", "db", "grad", "div", "curl", "rot",
}
_WORD_RE = re.compile(r"[A-Za-z]{2,}")
_BULLET_CHARS = set("•·▪‣●○◦■□◆◇–—-*➢➤✓✔❖")
_CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")


def _small_bridge(sp: dict, body: float) -> bool:
    """Digits / operators set smaller than the text: a numerator, an exponent, a limit."""
    t = (sp.get("text") or "").strip()
    return bool(t) and sp.get("size", 0) <= 0.85 * body and bool(_BRIDGE_RE.match(t))


def _has_words(spans: list[dict], body: float) -> bool:
    for sp in spans:
        t = sp.get("text") or ""
        if not t.strip() or _is_math_span(sp) or _small_bridge(sp, body):
            continue
        if _CJK_RE.search(t) or any(w.lower() not in _OP_NAMES for w in _WORD_RE.findall(t)):
            return True
    return False


# scripts Word's Cambria Math subset spills into when its character map is broken: an
# exponent 2 comes out as Odia U+0B36, ∂ as Telugu, x / y as Tamil digits, big
# parentheses as Ethiopic syllables
_MISREAD_RE = re.compile("[\u0900-\u0dff\u1200-\u139f]")
_LATIN_RE = re.compile("[A-Za-z\U0001D400-\U0001D7FF]")


_FORMULA_LETTER_RE = re.compile("[\U0001D400-\U0001D7FF\u0391-\u03c9]")


def _letters(sp: dict) -> tuple[int, int]:
    """(letters of ordinary words, letters of formulas) in a span: words are two or more
    plain Latin letters outside a formula; formula letters are math italics and Greek,
    or any letter in a span that belongs to a formula."""
    t = sp.get("text") or ""
    if sp.get("m") or sp.get("_misread") or sp.get("_mfont"):
        return 0, sum(1 for ch in t if ch.isalpha()) or len(t.strip())
    return sum(len(w) for w in _WORD_RE.findall(t)), len(_FORMULA_LETTER_RE.findall(t))


def _mark_misread_glyphs(raw_blocks: list[dict]) -> None:
    """On a page written in Latin script, a piece of one to three characters from an Indic
    or the Ethiopic script is a formula glyph with a broken character map, not text in
    that language. A page that is mostly in such a script (a Hindi or Tamil document) is
    left alone."""
    spans = [sp for rb in raw_blocks for ln in rb["lines"] for sp in ln["spans"]]
    latin = sum(len(_LATIN_RE.findall(sp.get("text") or "")) for sp in spans)
    other = sum(len(_MISREAD_RE.findall(sp.get("text") or "")) for sp in spans)

    def short(sp: dict) -> bool:
        t = (sp.get("text") or "").strip()
        return bool(t) and len(t) <= 3 and bool(_MISREAD_RE.search(t)) and all(
            _MISREAD_RE.match(ch) or not ch.isalpha() for ch in t)

    pieces = [sp for sp in spans if short(sp)]
    in_pieces = sum(len(_MISREAD_RE.findall(sp["text"])) for sp in pieces)
    # real text in those scripts comes in words and sentences; misread glyphs come one or
    # two at a time (a page of squared terms has dozens of them, so no ratio to the Latin
    # letters is safe)
    if not in_pieces or latin < 40 or in_pieces < 0.8 * other:
        return
    for sp in pieces:
        sp["_misread"] = True


_MATH_ITALIC_RE = re.compile("[\U0001D400-\U0001D7FF]")


def _mark_math_fonts(raw_blocks: list[dict]) -> None:
    """A font that this page uses for math-italic letters and never for a word of prose is
    a formula font, whatever it is called: Word embeds Cambria Math under a made-up name
    ("CIDFont+F4"), so pieces of it such as "= tan(5uv" or ") (4u" were taken for text —
    the formula went to the translator in fragments and came back flattened."""
    seen: dict[str, list[int]] = {}
    for rb in raw_blocks:
        for ln in rb["lines"]:
            for sp in ln["spans"]:
                t = sp.get("text") or ""
                f = sp.get("font") or ""
                if not t.strip() or not f:
                    continue
                c = seen.setdefault(f, [0, 0])
                c[0] += len(_MATH_ITALIC_RE.findall(t))
                c[1] += sum(len(w) for w in _WORD_RE.findall(t) if w.lower() not in _OP_NAMES)
    # a stray word is tolerated (an operator name we do not list), a sentence is not
    fonts = {f for f, (mi, words) in seen.items() if mi >= 3 and words * 10 <= mi}
    if not fonts:
        return
    for rb in raw_blocks:
        for ln in rb["lines"]:
            for sp in ln["spans"]:
                if sp.get("font") in fonts and (sp.get("text") or "").strip():
                    sp["_mfont"] = True


_STYLE_SUFFIX = re.compile(r"[-,]?(?:PS|MT|Std|Pro|Regular|Roman|Italic|Oblique|Bold|Light|Medium|Semibold|It)+$", re.I)


def _family(font: str) -> str:
    name = (font or "").split("+")[-1].lower()
    for known in ("symbol", "times", "arial", "calibri", "cambria", "helvetica", "georgia", "verdana"):
        if known in name:
            return known
    while (short := _STYLE_SUFFIX.sub("", name)) != name and short:
        name = short
    return name


def _mark_equation_editor(raw_blocks: list[dict]) -> None:
    """Equations of Word's old editor and of MathType: every letter a piece of its own, in Times
    and Symbol, whatever the text around them is set in. In a sheet in Arial, that Times is
    used for nothing else, so all of it is formula — also the bold vectors and upright digits
    that would pass for text anywhere else and left the formulas in shreds."""
    spans = [sp for rb in raw_blocks for ln in rb["lines"] for sp in ln["spans"] if (sp.get("text") or "").strip()]
    signs = [sp for sp in spans if _family(sp.get("font")) == "symbol"]
    if not signs:
        return
    letters: dict[str, int] = {}
    prose: dict[str, int] = {}
    count: dict[str, int] = {}
    for sp in spans:
        f = _family(sp.get("font"))
        words = [w for w in _WORD_RE.findall(sp["text"]) if w.lower() not in _OP_NAMES]
        letters[f] = letters.get(f, 0) + sum(len(w) for w in words)
        prose[f] = prose.get(f, 0) + sum(1 for w in words if len(w) >= 4)
        count[f] = count.get(f, 0) + 1
    body = max(letters, key=lambda f: letters[f])
    if body == "symbol" or prose.get(body, 0) < 3:
        return

    def beside(a: dict, b: dict, room: float) -> bool:
        gap = max(b["bbox"][0] - a["bbox"][2], a["bbox"][0] - b["bbox"][2])
        return gap < room * max(a["size"], b["size"]) and abs(a["origin"][1] - b["origin"][1]) < 0.35 * max(a["size"], b["size"])

    editor = {f for f in count if f not in (body, "symbol") and count[f] >= 2 and prose[f] * 12 <= count[f]
              and any(beside(sp, sg, 0.6) for sp in spans if _family(sp.get("font")) == f for sg in signs)}
    if not editor:
        return
    mine = [sp for sp in spans if _family(sp.get("font")) in editor]
    for sp in mine:
        sp["force_m"] = True
    for sg in signs:
        # (a bullet of a list has nothing of a formula next to it)
        if any(beside(sp, sg, 1.6) for sp in mine) or sg["text"].strip() not in "•·▪‣●○◦■□◆◇–—-*":
            sg["force_m"] = True


def _join_split_rows(raw_blocks: list[dict]) -> list[dict]:
    """One line of text that the PDF reader broke at a stacked superscript + subscript.

    "values c¹₁ and c¹₂ of c⁰₁ …": the subscript sits under the superscript, so the line
    is handed over in pieces — the first ending on the superscript, the next starting with
    the subscript at the same x — sometimes in separate blocks. Left as they are, the
    first piece gains a line break and the others become blocks of their own laid over
    the first one's translation. Pieces on the same baseline that continue each other,
    where a small script ends one and/or starts the next, are joined back into one line.
    """
    sizes = sorted(sp["size"] for rb in raw_blocks for ln in rb["lines"] for sp in ln["spans"]
                   if (sp.get("text") or "").strip())
    if not sizes:
        return raw_blocks
    body = sizes[len(sizes) // 2] or 10.0

    def info(ln: dict) -> dict | None:
        spans = [sp for sp in ln["spans"] if (sp.get("text") or "").strip()]
        if not spans:
            return None
        top = max(spans, key=lambda sp: sp["size"])
        return {"x0": spans[0]["bbox"][0], "x1": spans[-1]["bbox"][2], "base": top["origin"][1],
                "size": top["size"], "first": spans[0], "last": spans[-1]}

    recs = []
    for bi, rb in enumerate(raw_blocks):
        for li, ln in enumerate(rb["lines"]):
            i = info(ln)
            if i:
                recs.append((bi, li, i))
    if len(recs) < 2:
        return raw_blocks
    small = lambda sp: sp["size"] < 0.85 * body  # noqa: E731
    target: dict[tuple, tuple] = {}  # (bi, li) of a piece -> (bi, li) of the line it joins
    recs.sort(key=lambda r: (round(r[2]["base"], 1), r[2]["x0"]))
    for a_i, (abi, ali, a) in enumerate(recs):
        for bbi, bli, b in recs[a_i + 1:]:
            if abs(b["base"] - a["base"]) > 0.3 * a["size"]:
                break
            if b["x0"] < a["x0"] + 0.5 * (a["x1"] - a["x0"]) or b["x0"] > a["x1"] + 0.6 * a["size"]:
                continue
            if not (small(a["last"]) or small(b["first"])):
                continue  # two columns, or a tab stop: not a split at a script
            target[(bbi, bli)] = target.get((abi, ali), (abi, ali))
            break
    if not target:
        return raw_blocks
    for piece in sorted(target, key=lambda k: next(r[2]["x0"] for r in recs if (r[0], r[1]) == k)):
        hbi, hli = target[piece]
        head = raw_blocks[hbi]["lines"][hli]
        part = raw_blocks[piece[0]]["lines"][piece[1]]
        head["spans"] = head["spans"] + part["spans"]
        part["spans"] = []
        boxes = [sp["bbox"] for sp in head["spans"] if (sp.get("text") or "").strip()]
        head["bbox"] = _union(boxes)
    out = []
    for rb in raw_blocks:
        rb["lines"] = [ln for ln in rb["lines"] if ln["spans"]]
        if rb["lines"]:
            rb["bbox"] = _union([ln["bbox"] for ln in rb["lines"]])
            out.append(rb)
    return out


_SUB_MAP = str.maketrans("0123456789", "₀₁₂₃₄₅₆₇₈₉")
_ITALIC_FONT = re.compile(r"ital|obli|slant", re.I)
# one-letter names and whatever ties them together: "m, n", "x = y"
_VARIABLE = re.compile(r"[A-Za-z](?:[\s,=+\-−·×*/()\[\]|<>≤≥≠±]*[A-Za-z0-9])*")
_ORDINAL = {"st", "nd", "rd", "th", "tm", "sm"}


def _italic(sp: dict) -> bool:
    return bool(sp.get("flags", 0) & 2) or bool(_ITALIC_FONT.search(sp.get("font") or ""))


_DIFFERENTIAL = re.compile(r"(?:d[a-z])+")  # dx, dxdy


def _is_variable(sp: dict) -> bool:
    """An italic piece that names variables ("U", "m, n"), not a word set in italics."""
    t = (sp.get("text") or "").strip()
    return (bool(t) and _italic(sp) and bool(_VARIABLE.fullmatch(t))
            and all(len(w) == 1 or _DIFFERENTIAL.fullmatch(w) for w in re.findall("[A-Za-z]+", t)))


def _open_bracket(spans: list[dict], i: int) -> tuple[int, int] | None:
    """Where the bracket opens that ends span i: (span, character). None if there are words in it."""
    close = (spans[i].get("text") or "").rstrip()[-1:]
    opener = {")": "(", "]": "[", "}": "{"}.get(close)
    depth, inside = 0, ""
    for k in range(i, max(-1, i - 9), -1):
        text = spans[k].get("text") or ""
        for c in range(len(text) - 1, -1, -1):
            depth += (text[c] == close) - (text[c] == opener)
            if depth == 0 and text[c] == opener:
                inside = text[c:] + inside
                words = [w for w in _WORD_RE.findall(inside) if w.lower() not in _OP_NAMES]
                return (k, c) if not words else None
        inside = text + inside
    return None


def _mark_scripts(raw_blocks: list[dict]) -> None:
    """Letters with a superscript or a subscript that are set in an ordinary text font.

    Many documents write their mathematics in the italic of the text font (LaTeX with arev,
    mathastext or cmbright; Word with raised and lowered letters instead of the equation
    editor). Joined into a string, AᵀB = C_N reads "ATB = CN", and that is what the
    translation showed. Such a letter and its script are a formula, taken from the page. A
    digit under an upright letter becomes a Unicode subscript instead (H₂O, R₁): that is
    text. Raised digits after upright text are left to _plain_superscripts (m², 10⁵).
    """
    for blk in raw_blocks:
        for ln in blk["lines"]:
            spans = ln["spans"]
            sizes = [sp["size"] for sp in spans if (sp.get("text") or "").strip()]
            if len(sizes) < 2:
                continue
            body = max(sizes) or 10
            i = 1
            while i < len(spans):
                sp, prev = spans[i], spans[i - 1]
                here = i
                i += 1
                t = (sp.get("text") or "").strip()
                before = prev.get("text") or ""
                second = bool(prev.get("_script"))  # Uᵀ then ₙ: another script of the same letter
                if (not t or len(t) > 8 or not before.strip() or before != before.rstrip()
                        or sp["size"] >= 0.86 * body or (not second and sp["size"] >= 0.86 * prev["size"])
                        or sp["bbox"][0] - prev["bbox"][2] > 0.25 * body):
                    continue
                base = prev["_base"] if second else prev["origin"][1]
                shift = base - sp["origin"][1]
                raised = bool(sp.get("flags", 0) & 1) or shift > 0.12 * body
                if not raised and shift > -0.06 * body:
                    continue  # small, but on the line: small capitals, a unit
                if not second:
                    token = re.search(r"[^\s,;:=+\-−×·/|<>]+$", before)
                    word = token.group(0) if token else ""
                    if word[-1:] in (")", "]", "}"):
                        at = _open_bracket(spans, here - 1)  # (m, n)ᵗʰ
                        if at is None:
                            continue
                        k, c = at
                        if c:
                            spans[k:k + 1] = list(_split_span(spans[k], c))
                            k, here, i = k + 1, here + 1, i + 1
                        for q in range(k, here):
                            if (spans[q].get("text") or "").strip():
                                spans[q]["force_m"] = True
                        prev = spans[here - 1]
                    else:
                        letters = re.sub(r"[^A-Za-z\u0370-\u03ff]", "", word)
                        if not letters or len(word) > 3:
                            continue  # a footnote mark after a word, 10⁵, 1st
                        if not _italic(prev) and not _is_math_span(prev):
                            if raised and (_SUP_RE.match(t) or t.lower() in _ORDINAL
                                           or not re.fullmatch(r"[A-Za-z0-9+\-−′]{1,3}", t)):
                                continue  # m², s⁻¹, a trade mark, a footnote sign
                            if not raised and t.isdigit():
                                sp["text"] = (sp.get("text") or "").replace(t, t.translate(_SUB_MAP), 1)
                                continue
                        if len(before) > len(word):
                            spans[here - 1:here] = list(_split_span(prev, len(before) - len(word)))
                            here, i = here + 1, i + 1
                            prev = spans[here - 1]
                        prev["force_m"] = True
                sp["force_m"] = sp["_script"] = True
                sp["_base"] = base


def _merge_math_rows(raw_blocks: list[dict]) -> list[dict]:
    """Rebuild text lines that the PDF split up around math.

    Word equations and LaTeX inline fractions are often written as separate pieces:
    "the gain is G(s) =" | "K" | "s + p" | "for s > 0" — a numerator in another
    block, a denominator on its own "line", a cases brace beside its rows. Placed one
    by one, the translation of each part overlaps the others or leaves gaps, and a
    numerator left in the text gets translated as a word.

    Lines are looked at one by one:
      * a *text line* has real words (not only function names like sin, arctan);
      * a *math fragment* has no words but has math (math fonts, or digits and
        operators set smaller than the text);
      * touching fragments form a cluster (a fraction's numerator over its
        denominator, a brace with its rows, a matrix);
      * a cluster sitting on a text line's math axis and next to it joins that
        line, and text lines of different blocks on that row join through it;
      * a cluster that joins no text line is a display formula of its own.
    Each joined row becomes one line (spans left to right, ``row_base`` = the text
    baseline); the blocks it touches become one block. Pages without math are
    returned unchanged.
    """
    sizes = sorted(sp["size"] for rb in raw_blocks for ln in rb["lines"] for sp in ln["spans"]
                   if (sp.get("text") or "").strip())
    if not sizes:
        return raw_blocks
    body = sizes[len(sizes) // 2] or 10.0

    recs: list[dict] = []  # one per non-empty line of a non-code block
    for bi, rb in enumerate(raw_blocks):
        if any(_MONO_RE.search(sp.get("font") or "") for ln in rb["lines"] for sp in ln["spans"]):
            continue  # code listings keep their own lines
        for li, ln in enumerate(rb["lines"]):
            spans = [sp for sp in ln["spans"] if (sp.get("text") or "").strip()]
            if not spans:
                continue
            words = _has_words(spans, body)
            mathy = any(_is_math_span(sp) or _small_bridge(sp, body) for sp in spans)
            kind = "text" if words else "frag" if mathy else "other"
            if kind == "other" and all(set((sp.get("text") or "").strip()) <= _BULLET_CHARS for sp in spans):
                kind = "bullet"  # list bullets never become part of a formula
            prose = [sp for sp in spans if not (_is_math_span(sp) or _small_bridge(sp, body))] or spans
            top = max(prose, key=lambda sp: sp["size"])
            recs.append({"bi": bi, "li": li, "kind": kind, "bbox": _union([sp["bbox"] for sp in spans]),
                         "size": max(sp["size"] for sp in spans), "base": top["origin"][1]})
    if not any(r["kind"] == "frag" for r in recs):
        return raw_blocks
    # wordless lines in the text font (a display fraction's "1", a matrix entry "0")
    # may join a cluster, but never form one on their own
    frags = [r for r in recs if r["kind"] in ("frag", "other")]

    # --- fragment clusters: pieces that touch -------------------------------------
    par = list(range(len(frags)))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a

    # the line of text a piece stands on: equations of two lines of text are two equations,
    # however close the lines are set
    lines_of_text = sorted({round(r["base"], 1) for r in recs if r["kind"] == "text"
                            and len(_WORD_RE.findall("".join(sp.get("text") or "" for sp in raw_blocks[r["bi"]]["lines"][r["li"]]["spans"]))) >= 2})
    row_of: dict[int, set[int]] = {}
    for i, r in enumerate(frags):
        on = [k for k, y in enumerate(lines_of_text) if abs(y - r["base"]) <= 0.12 * body]
        row_of[i] = {on[0]} if on else set()
    pairs = []
    for i, a in enumerate(frags):
        for j in range(i + 1, len(frags)):
            b = frags[j]
            xo = min(a["bbox"][2], b["bbox"][2]) - max(a["bbox"][0], b["bbox"][0])
            yo = min(a["bbox"][3], b["bbox"][3]) - max(a["bbox"][1], b["bbox"][1])
            # side by side (matrix columns, a brace and its rows) or stacked close
            if xo >= -1.1 * body and yo >= -0.4 * body:
                pairs.append((abs(a["bbox"][1] + a["bbox"][3] - b["bbox"][1] - b["bbox"][3]) / 2 + max(0.0, -xo), i, j))
    for _, i, j in sorted(pairs):  # nearest first: a raised 2 goes to its own line
        a, b = find(i), find(j)
        if a == b or (row_of[a] and row_of[b] and max(row_of[a] | row_of[b]) != min(row_of[a] | row_of[b])):
            continue
        par[b] = a
        row_of[a] = row_of[a] | row_of[b]
    clusters: dict[int, list[dict]] = {}
    for i, r in enumerate(frags):
        clusters.setdefault(find(i), []).append(r)
    clusters_l = [{"lines": c, "bbox": _union([r["bbox"] for r in c])} for c in clusters.values()
                  if any(r["kind"] == "frag" for r in c)]

    # a word or two inside a tall formula ("0, otherwise" in a cases brace, "if", "for")
    # belongs to the formula, not to the text
    for r in recs:
        if r["kind"] != "text":
            continue
        line = raw_blocks[r["bi"]]["lines"][r["li"]]
        words = [w for sp in line["spans"] if not _is_math_span(sp)
                 for w in _WORD_RE.findall(sp.get("text") or "") if w.lower() not in _OP_NAMES]
        if len(words) > 3 or sum(len(w) for w in words) > 12:
            continue
        cx, cy = (r["bbox"][0] + r["bbox"][2]) / 2, (r["bbox"][1] + r["bbox"][3]) / 2
        for c in clusters_l:
            x0, y0, x1, y1 = c["bbox"]
            if y1 - y0 >= 2.2 * r["size"] and x0 <= cx <= x1 and y0 <= cy <= y1:
                r["kind"] = "frag"
                c["lines"].append(r)
                c["bbox"] = _union([c["bbox"], r["bbox"]])
                break

    # --- rows: text lines, with the clusters that sit on them ----------------------
    rows = [{"text": [r], "frags": [], "bbox": list(r["bbox"]), "base": r["base"], "size": r["size"]}
            for r in recs if r["kind"] == "text"]
    for c in clusters_l:
        cx0, cy0, cx1, cy1 = c["bbox"]
        cy = (cy0 + cy1) / 2
        best = None
        for row in rows:
            s_ = row["size"]
            dist = abs(cy - (row["base"] - 0.25 * s_))
            x0, _, x1, _ = row["bbox"]
            hgap = max(cx0 - x1, x0 - cx1, 0.0)
            if dist <= 0.9 * s_ and hgap <= 1.5 * s_:
                key = (dist + hgap * 0.1, hgap)
                if best is None or key < best[0]:
                    best = (key, row)
        if best is None:
            c["row"] = None
            continue
        row = best[1]
        c["row"] = row
        row["frags"].append(c)
        row["bbox"] = _union([row["bbox"], c["bbox"]])
    # text lines of different blocks on one row, bridged by a formula between them
    merged = True
    while merged:
        merged = False
        for i, a in enumerate(rows):
            for b in rows[i + 1:]:
                s_ = max(a["size"], b["size"])
                # bridged by a formula, or simply touching (one line the PDF cut in two)
                reach = 1.0 * s_ if (a["frags"] or b["frags"]) else 0.3 * s_
                if abs(a["base"] - b["base"]) > 0.3 * s_:
                    continue
                if {r["bi"] for r in a["text"]} & {r["bi"] for r in b["text"]} and not (a["frags"] or b["frags"]):
                    # same block: its own line handling (tab stops) applies — unless a
                    # formula sits between them ("Find the flux of" | formula | "; through
                    # the plane": the PDF stores each piece as a line of its own)
                    continue
                gap = max(b["bbox"][0] - a["bbox"][2], a["bbox"][0] - b["bbox"][2])
                if gap <= reach:
                    a["text"] += b["text"]
                    a["frags"] += b["frags"]
                    a["bbox"] = _union([a["bbox"], b["bbox"]])
                    rows.remove(b)
                    merged = True
                    break
            if merged:
                break
    changed = [r for r in rows if r["frags"] or len({t["bi"] for t in r["text"]}) > 1]
    # display formulas: clusters on no text line that sit over each other across a
    # fraction bar (numerator / denominator, limits) are one formula
    loose = [c for c in clusters_l if c.get("row") is None]
    joined = True
    while joined:
        joined = False
        for i, a in enumerate(loose):
            for b in loose[i + 1:]:
                xo = min(a["bbox"][2], b["bbox"][2]) - max(a["bbox"][0], b["bbox"][0])
                yo = min(a["bbox"][3], b["bbox"][3]) - max(a["bbox"][1], b["bbox"][1])
                if xo > 0 and yo >= -0.75 * body:
                    a["lines"] += b["lines"]
                    a["bbox"] = _union([a["bbox"], b["bbox"]])
                    loose.remove(b)
                    joined = True
                    break
            if joined:
                break
    if not changed and not any(len({r["bi"] for r in c["lines"]}) > 1 or
                               len(c["lines"]) < len([x for x in recs if x["bi"] == c["lines"][0]["bi"]])
                               for c in loose):
        return raw_blocks

    def line_of(r):
        return raw_blocks[r["bi"]]["lines"][r["li"]]

    def forced(ln):
        return [dict(sp, force_m=True) if (sp.get("text") or "").strip() else dict(sp) for sp in ln["spans"]]

    moved: set[tuple[int, int]] = set()
    new_lines: dict[int, list[dict]] = {}  # owner block → replacement lines
    bpar = {i: i for i in range(len(raw_blocks))}

    def bfind(a):
        while bpar[a] != a:
            bpar[a] = bpar[bpar[a]]
            a = bpar[a]
        return a

    for row in changed:
        spans: list[dict] = []
        for t in row["text"]:
            spans += [dict(sp) for sp in line_of(t)["spans"]]
            moved.add((t["bi"], t["li"]))
        for c in row["frags"]:
            for f in c["lines"]:
                spans += forced(line_of(f))
                moved.add((f["bi"], f["li"]))
        spans = [sp for sp in spans if (sp.get("text") or "").strip() or sp.get("text")]
        spans.sort(key=lambda sp: (round(sp["bbox"][0], 1), sp["bbox"][1]))
        out: list[dict] = []
        for sp in spans:
            if out:
                prev = out[-1]
                t0, t1 = prev.get("text") or "", sp.get("text") or ""
                gap = sp["bbox"][0] - prev["bbox"][2]
                if gap > 0.2 * max(sp["size"], prev["size"]) and not t0.endswith(" ") and not t1.startswith(" "):
                    prev["text"] = t0 + " "
            out.append(sp)
        box = _union([sp["bbox"] for sp in out if (sp.get("text") or "").strip()])
        owner = min(t["bi"] for t in row["text"])
        for t in row["text"]:
            bpar[bfind(t["bi"])] = bfind(owner)
        new_lines.setdefault(owner, []).append({"bbox": box, "spans": out, "row_base": row["base"]})

    extra: dict[int, list[dict]] = {}  # display formulas made of loose clusters, after block bi
    for c in loose:
        bis = {r["bi"] for r in c["lines"]}
        whole = len(c["lines"]) == len([x for x in recs if x["bi"] in bis]) and len(bis) == 1
        if whole:
            continue  # already a block of its own
        lines = []
        for f in sorted(c["lines"], key=lambda r: (r["bbox"][1], r["bbox"][0])):
            ln = line_of(f)
            lines.append({"bbox": list(ln["bbox"]), "spans": forced(ln)})
            moved.add((f["bi"], f["li"]))
        extra.setdefault(min(bis), []).append({"type": 0, "bbox": c["bbox"], "lines": lines, "display": True})

    groups: dict[int, list[int]] = {}
    for i in range(len(raw_blocks)):
        groups.setdefault(bfind(i), []).append(i)
    first_of = {min(m): m for m in groups.values()}
    result: list[dict] = []
    for i, rb in enumerate(raw_blocks):
        if i in first_of:
            members = first_of[i]
            lines = []
            for m in members:
                lines += [ln for li, ln in enumerate(raw_blocks[m]["lines"]) if (m, li) not in moved]
                lines += new_lines.get(m, [])
            touched = len(members) > 1 or i in new_lines or any((i, li) in moved for li in range(len(rb["lines"])))
            if not touched:
                result.append(rb)
            else:
                lines = [ln for ln in lines if any((sp.get("text") or "").strip() for sp in ln["spans"])]
                if lines:
                    lines.sort(key=lambda ln: (ln.get("row_base", ln["bbox"][3]), ln["bbox"][0]))
                    box = _union([ln["bbox"] for ln in lines])
                    result.append({"type": 0, "bbox": box, "lines": lines})
        result.extend(extra.get(i, []))
    return result


def _assign_math_runs(raw_blocks: list[dict], counter: list[int]) -> list[dict]:
    """Mark math spans (sp["m"] = run id) and return run descriptors for the page."""
    runs: list[dict] = []
    for blk in raw_blocks:
        flat: list[tuple[int, int, dict]] = []  # (line_idx, span_idx, span)
        for li, ln in enumerate(blk["lines"]):
            for si, sp in enumerate(ln["spans"]):
                flat.append((li, si, sp))
        if not flat:
            continue
        line_size = []
        for ln in blk["lines"]:
            sizes = [sp["size"] for sp in ln["spans"] if (sp.get("text") or "").strip()]
            line_size.append(max(sizes) if sizes else 0)
        is_m = [_is_math_span(sp) for _, _, sp in flat]
        # a superscript stacked over a subscript (c¹₁): plain text cannot write it, so the
        # letter and both scripts are a formula, shown from the page
        for k in range(1, len(flat) - 1):
            a, b = flat[k][2], flat[k + 1][2]
            ta, tb = (a.get("text") or "").strip(), (b.get("text") or "").strip()
            ls = line_size[flat[k][0]] or a["size"]
            if not (ta and tb and a["size"] < 0.85 * ls and b["size"] < 0.85 * ls):
                continue
            wa = a["bbox"][2] - a["bbox"][0]
            stacked = b["bbox"][0] < a["bbox"][2] - 0.4 * wa and abs(
                (a["bbox"][1] + a["bbox"][3]) / 2 - (b["bbox"][1] + b["bbox"][3]) / 2) > 0.3 * a["size"]
            if stacked:
                is_m[k] = is_m[k + 1] = True
                base = flat[k - 1][2]
                tbase = (base.get("text") or "").strip()
                if tbase and len(tbase) <= 2 and tbase.isalpha() and base["bbox"][2] >= a["bbox"][0] - 0.15 * ls:
                    is_m[k - 1] = True
        if not any(is_m):
            continue
        # the rest of a word one of whose letters is private-use (a math-italic
        # word that arev writes as three pieces of one font, the middle letter remapped): the whole word is the formula
        for k in [k for k, (_, _, sp) in enumerate(flat) if _PUA_RE.search(sp.get("text") or "")]:
            for step in (-1, 1):
                q = k
                while 0 <= q + step < len(flat):
                    a, b = flat[q][2], flat[q + step][2]
                    t = b.get("text") or ""
                    if (flat[q + step][0] != flat[k][0] or b.get("font") != a.get("font") or not t.strip()
                            or t != t.strip() or (a.get("text") or "") != (a.get("text") or "").strip()
                            or not all(c.isalnum() or _PUA_RE.match(c) for c in t)):
                        break
                    gap = b["bbox"][0] - a["bbox"][2] if step == 1 else a["bbox"][0] - b["bbox"][2]
                    if gap > 0.15 * (a.get("size") or 10):
                        break
                    is_m[q + step] = True
                    q += step
        # numerators / exponents / limits set in the text font (LaTeX digits are CMR)
        for k, (li, si, sp) in enumerate(flat):
            t = (sp.get("text") or "").strip()
            if not is_m[k] and t and _BRIDGE_RE.match(t) and sp["size"] < 0.82 * (line_size[li] or sp["size"]):
                is_m[k] = True
        # bold vectors (\mathbf: the bold TEXT font) and variables in the italic of the text font:
        # single letters chained to real math through operators only — "F = ma", "y = Ax + b",
        # "N × N", "m ≠ n" — are part of that formula
        loose = [_bold_letter(sp) or _is_variable(sp) for _, _, sp in flat]
        k = 0
        while k < len(flat):
            li = flat[k][0]
            j = k
            while j < len(flat) and flat[j][0] == li and (
                is_m[j] or loose[j] or _CHAIN_RE.match(flat[j][2].get("text") or "")
            ):
                j += 1
            core = [q for q in range(k, j) if is_m[q] or loose[q]]
            if len(core) > 1 and any(is_m[q] for q in core):
                a, b = core[0], core[-1]
                txt = lambda q: (flat[q][2].get("text") or "").strip()  # noqa: E731
                if a > k and txt(a - 1) and all(c in _ACCENTS for c in txt(a - 1)):
                    a -= 1  # the dot of a time derivative sits in the text font, before its letter
                inside = "".join(txt(q) for q in range(a, b + 1))
                if b + 1 < j and txt(b + 1) in (")", "]") and \
                        inside.count("(") + inside.count("[") > inside.count(")") + inside.count("]"):
                    b += 1
                # "score(d" with the ")" in the next piece of text: only what is whole
                while b > a and not is_m[b]:
                    inside = "".join(txt(q) for q in range(a, b + 1))
                    if inside.count("(") + inside.count("[") <= inside.count(")") + inside.count("]"):
                        break
                    b = max((q for q in core if q < b), default=a)
                for q in range(a, b + 1):
                    is_m[q] = True
            k = max(j, k + 1)
        # bridge operators/spaces/sub-scripts between or next to math spans on the same line
        for k, (li, si, sp) in enumerate(flat):
            if is_m[k]:
                continue
            prev_m = k > 0 and is_m[k - 1] and flat[k - 1][0] == li
            next_m = k + 1 < len(flat) and is_m[k + 1] and flat[k + 1][0] == li
            t = sp.get("text") or ""
            small = sp["size"] < 0.82 * (line_size[li] or sp["size"])
            if (prev_m and next_m and _BRIDGE_RE.match(t) and len(t.strip()) <= 4) or (
                (prev_m or next_m) and small and len(t.strip()) <= 6
            ):
                is_m[k] = True
        # union-find by geometry (sub/superscripts can sit on separate "lines")
        idx = [k for k in range(len(flat)) if is_m[k] and (flat[k][2].get("text") or "").strip()]
        worded = [_has_words(ln["spans"], line_size[li]) for li, ln in enumerate(blk["lines"])]
        parent = {k: k for k in idx}

        def find(a):
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a

        for i, a in enumerate(idx):
            ba, sa = flat[a][2]["bbox"], flat[a][2]["size"]
            for b in idx[i + 1:]:
                bb, sb = flat[b][2]["bbox"], flat[b][2]["size"]
                tol = 0.55 * max(sa, sb)
                h_gap = max(bb[0] - ba[2], ba[0] - bb[2])
                v_ok = min(ba[3], bb[3]) - max(ba[1], bb[1]) > -0.3 * max(sa, sb)
                if (not v_ok and h_gap < 0 and flat[a][0] == flat[b][0]
                        and "row_base" in blk["lines"][flat[a][0]]):
                    # one visual line: pieces stacked above each other are a fraction or limits
                    v_ok = True
                if v_ok and flat[a][0] != flat[b][0] and worded[flat[a][0]] and worded[flat[b][0]]:
                    v_ok = False  # two lines of the text: the exponent of one reaches up to the other
                elif v_ok and flat[a][0] != flat[b][0]:
                    # pieces on different lines: a sub/superscript the PDF put on a line of its
                    # own, or overlapping glyphs — not the end of one text line and the start
                    # of the next ("… signal x(t)" / "x[n] = …" would become one formula)
                    ha, hb = ba[3] - ba[1], bb[3] - bb[1]
                    ov = min(ba[3], bb[3]) - max(ba[1], bb[1])
                    # a script sits beside its base (x^2, e^{-at}), it does not overlap it
                    # horizontally — a piece above/below is a different line of text
                    narrow = min(ba[2] - ba[0], bb[2] - bb[0])
                    beside = h_gap >= -0.3 * max(narrow, 0.1)
                    script = min(sa, sb) < 0.85 * max(sa, sb) and beside and ov > 0
                    v_ok = script or ov >= 0.5 * max(min(ha, hb), 0.1)
                if h_gap <= tol and v_ok:
                    parent[find(b)] = find(a)
        # pieces that follow each other with nothing but space between them are one formula:
        # "AᵀB = C = BAᵀ" would otherwise be three pictures for the translator to keep in order
        for a, b in zip(idx, idx[1:]):
            if flat[a][0] != flat[b][0] or any((flat[q][2].get("text") or "").strip() for q in range(a + 1, b)):
                continue
            ba, bb = flat[a][2]["bbox"], flat[b][2]["bbox"]
            if -0.5 <= (bb[0] - ba[2]) / (line_size[flat[a][0]] or 10) <= 0.9:
                parent[find(b)] = find(a)
        groups: dict[int, list[int]] = {}
        for k in idx:
            groups.setdefault(find(k), []).append(k)
        # spaces between members of a run belong to it too
        for k in range(len(flat)):
            if is_m[k] and k not in parent:
                for nb in (k - 1, k + 1):
                    if nb in parent and flat[nb][0] == flat[k][0]:
                        groups[find(nb)].append(k)
                        break
        for members in sorted(groups.values(), key=lambda g: min(g)):
            counter[0] += 1
            rid = f"m{counter[0]}"
            boxes, size, base = [], 0.0, None
            text = ""
            pieces = []
            for k in sorted(members):
                sp = flat[k][2]
                sp["m"] = rid
                text += sp.get("text") or ""
                if (sp.get("text") or "").strip():
                    b = sp["bbox"]
                    if sp.get("ink"):
                        b = [max(b[0], sp["ink"][0]), b[1], min(b[2], sp["ink"][1] + 0.1 * sp["size"]), b[3]]
                    boxes.append(b)
                    pieces.append(((b[1] + b[3]) / 2, b[0], max(b[3] - b[1], 1.0), sp["text"].strip()))
                    if sp["size"] >= size:
                        size, base = sp["size"], sp["origin"][1]
            if not boxes:
                continue
            x0, y0, x1, y1 = _union(boxes)
            li0 = flat[min(members)][0]
            row_base = blk["lines"][li0].get("row_base")
            if row_base is not None and y0 < row_base < y1:
                base = row_base
            elif size and size < 0.85 * (line_size[li0] or size):
                # only small scripts (a lone superscript ⁰, a subscript ₂): placed by the
                # line's baseline, so a superscript stays up and a subscript down
                text_sp = [sp for sp in blk["lines"][li0]["spans"]
                           if (sp.get("text") or "").strip() and sp["size"] >= 0.85 * line_size[li0]]
                if text_sp:
                    base = row_base if row_base is not None else max(text_sp, key=lambda sp: sp["size"])["origin"][1]
            pad = 0.12 * size
            runs.append({
                "id": rid,
                "bbox": [round(x0 - 0.5, 2), round(y0 - pad, 2), round(x1 + 0.5, 2), round(y1 + pad, 2)],
                "baseline": round(base if base is not None else y1, 2),
                "size": size,
                "text": text.strip(),
                "rows": " ".join(_visual_rows(pieces)),
            })
    return runs


def _hidden_spans(page: fitz.Page) -> dict[tuple, int]:
    """Text painted over later by an opaque shape or picture, keyed (text, origin) → count.

    Slides often keep an old chart under a new one: the new chart's white
    background covers the old title and axis labels. Invisible on the page, they
    would still be extracted and their translations would overlap the visible ones.
    """
    try:
        trace = page.get_texttrace()
    except Exception:
        return {}
    covers: list[tuple[int, fitz.Rect]] = []
    for d in page.get_drawings():
        if d.get("fill") is None or (d.get("fill_opacity") if d.get("fill_opacity") is not None else 1) < 0.98:
            continue
        r = d.get("rect")
        if r is None or r.is_empty:
            continue
        items = d.get("items") or []
        seqno = d.get("seqno", -1)
        if items and all(it[0] in ("re", "qu") for it in items):
            # each rectangle on its own: Word draws a table's border lines as one path of
            # thin filled rectangles, whose outline is the whole table — that is not a
            # surface covering everything inside it
            for it in items:
                ir = fitz.Rect(it[1]) if it[0] == "re" else fitz.Quad(it[1]).rect
                if min(ir.width, ir.height) >= 3:  # a rule, a border, a fraction bar hides nothing
                    covers.append((seqno, ir))
        elif items and all(it[0] == "l" for it in items):
            # a rectangle drawn as four lines: every point on its border
            pts = [pt for it in items for pt in it[1:3]]
            if all(min(abs(pt.x - r.x0), abs(pt.x - r.x1)) < 0.6 or min(abs(pt.y - r.y0), abs(pt.y - r.y1)) < 0.6
                   for pt in pts) and min(r.width, r.height) >= 3:
                covers.append((seqno, r))
    try:
        opaque = [fitz.Rect(i["bbox"]) for i in page.get_image_info() if not i.get("has-mask")]
        for seq, (kind, rect) in enumerate(page.get_bboxlog()):
            if kind == "fill-image":
                r = fitz.Rect(rect)
                if any(abs(r.x0 - o.x0) < 1 and abs(r.y0 - o.y0) < 1 and abs(r.x1 - o.x1) < 1 and abs(r.y1 - o.y1) < 1
                       for o in opaque):
                    covers.append((seq, r))
    except Exception:
        pass
    if not covers:
        return {}
    hidden: dict[tuple, int] = {}
    for sp in trace:
        chars = sp.get("chars") or []
        text = "".join(chr(c[0]) for c in chars).strip()
        if not text:
            continue
        box = fitz.Rect(sp["bbox"])
        seq = sp.get("seqno", -1)
        if any(cs > seq and r.x0 - 0.5 <= box.x0 and r.y0 - 0.5 <= box.y0 and box.x1 <= r.x1 + 0.5 and box.y1 <= r.y1 + 0.5
               for cs, r in covers):
            ox, oy = chars[0][2]
            key = (text, round(ox), round(oy))
            hidden[key] = hidden.get(key, 0) + 1
    return hidden


def _refine_run_boxes(page: fitz.Page, raw_blocks: list[dict], runs: list[dict]) -> None:
    """Grow formula boxes to everything that belongs to the formula on the page.

    The box of a formula comes from its text glyphs, but
      * PowerPoint (and some Word exports) draw parentheses, brackets, radicals
        and fraction bars as vector paths — outside the box the crop loses the
        closing ")" while the background keeps it at the old place;
      * tall glyphs (∫, big braces) are trimmed by ``_span_box`` to a normal line
        height, so the crop cuts the integral sign.
    Paths touching the box are added, then the box is extended up and down while
    the rendered page keeps showing ink right above / below it (stopping at the
    first blank row, and never into other text).
    """
    if not runs:
        return
    others: list[tuple[str | None, list[float]]] = []  # (run id or None, box) of all text
    for blk in raw_blocks:
        for ln in blk["lines"]:
            for sp in ln["spans"]:
                if (sp.get("text") or "").strip():
                    others.append((sp.get("m"), sp["bbox"]))
    page_area = page.rect.width * page.rect.height
    paths = []
    for d in page.get_drawings():
        r = d.get("rect")
        if r is None or r.is_empty or r.width * r.height > 0.25 * page_area:
            continue
        paths.append([r.x0, r.y0, r.x1, r.y1])

    def overlaps_text(box, rid):
        area = max((box[2] - box[0]) * (box[3] - box[1]), 1e-6)
        for m, b in others:
            if m == rid:
                continue
            w = min(box[2], b[2]) - max(box[0], b[0])
            h = min(box[3], b[3]) - max(box[1], b[1])
            if w > 0 and h > 0 and w * h > 0.2 * area:
                return True
        return False

    for run in runs:
        size = run.get("size") or 10
        box = list(run["bbox"])
        grown = True
        while grown:
            grown = False
            for pb in paths:
                if pb[0] >= box[0] and pb[1] >= box[1] and pb[2] <= box[2] and pb[3] <= box[3]:
                    continue  # already inside
                ph, pw = pb[3] - pb[1], pb[2] - pb[0]
                if ph > 3.2 * size or pw > 12 * size:
                    continue  # a frame, a table rule, a figure
                xo = min(box[2], pb[2]) - max(box[0], pb[0])
                yo = min(box[3], pb[3]) - max(box[1], pb[1])
                if xo < -0.25 * size or yo < 0.4 * min(ph, box[3] - box[1]):
                    continue
                if ph < 0.5 * size and not (pb[0] >= box[0] - 1 and pb[2] <= box[2] + 1):
                    continue  # a thin line beyond the formula: an underline, a rule
                if overlaps_text(pb, run["id"]):
                    continue
                box = [min(box[0], pb[0]), min(box[1], pb[1]), max(box[2], pb[2]), max(box[3], pb[3])]
                grown = True
        art = any(box[0] - 1 <= pb[0] and pb[2] <= box[2] + 1 and box[1] - 1 <= pb[1] and pb[3] <= box[3] + 1 for pb in paths)
        run["bbox"] = [round(v, 2) for v in box]
        if art:
            run["art"] = True  # a bar over a letter, a fraction bar: more than its letters

    # ink right above / below the box (tall integral signs, braces)
    scale = 2.0
    pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csGRAY, alpha=False, annots=False)
    W, H, data = pix.width, pix.height, pix.samples
    for run in runs:
        size = run.get("size") or 10
        x0, y0, x1, y1 = run["bbox"]
        px0, px1 = max(0, int(x0 * scale)), min(W, int(x1 * scale) + 1)
        if px1 - px0 < 2:
            continue
        # columns covered by other text right next to the box must not pull it in
        blocked = [(int(b[0] * scale), int(b[1] * scale), int(b[2] * scale) + 1, int(b[3] * scale) + 1)
                   for m, b in others if m != run["id"]]
        blocked += [(int(o["bbox"][0] * scale), int(o["bbox"][1] * scale), int(o["bbox"][2] * scale) + 1,
                     int(o["bbox"][3] * scale) + 1) for o in runs if o is not run]

        def ink(row: int) -> bool:
            if row < 0 or row >= H:
                return False
            line = data[row * W + px0: row * W + px1]
            if min(line) >= 170:
                return False
            cut = [(bx0, bx1) for bx0, by0, bx1, by1 in blocked if by0 <= row < by1 and bx0 < px1 and bx1 > px0]
            if not cut:
                return True
            # reaching into other text or another formula: only ink outside it counts
            keep = [v for i, v in enumerate(line) if not any(a <= px0 + i < b for a, b in cut)]
            return bool(keep) and min(keep) < 170

        limit = int(0.8 * size * scale)
        top = int(y0 * scale)
        n = 0
        while n < limit and ink(top - 1):
            top -= 1
            n += 1
        bot = int(y1 * scale)
        n = 0
        while n < limit and ink(bot):
            bot += 1
            n += 1
        ny0, ny1 = min(y0, top / scale - 0.5), max(y1, bot / scale + 0.5)
        run["bbox"] = [x0, round(ny0, 2), x1, round(ny1, 2)]

    # a box reaching into the line above / below (tight slide spacing, padded boxes)
    # stops at the blank pixel row between the two
    def blank(row: int, c0: int, c1: int) -> bool:
        if row < 0 or row >= H or c1 <= c0:
            return True
        return min(data[row * W + c0: row * W + c1]) >= 170

    for run in runs:
        x0, y0, x1, y1 = run["bbox"]
        cy = (y0 + y1) / 2
        for m, b in others + [(o["id"], o["bbox"]) for o in runs if o is not run]:
            if m == run["id"]:
                continue
            c0, c1 = int(max(x0, b[0]) * scale), int(min(x1, b[2]) * scale)
            if c1 - c0 < 2 or b[3] <= y0 or b[1] >= y1:
                continue
            ocy = (b[1] + b[3]) / 2
            if ocy < cy and b[3] < cy:  # the other one sits above: band [y0, its bottom]
                for row in range(int(b[3] * scale), int(y0 * scale) - 1, -1):
                    if blank(row, c0, c1):
                        y0 = max(y0, row / scale)
                        break
            elif ocy > cy and b[1] > cy:  # below: band [its top, y1]
                for row in range(int(b[1] * scale), int(y1 * scale) + 1):
                    if blank(row, c0, c1):
                        y1 = min(y1, (row + 1) / scale)
                        break
        run["bbox"] = [x0, round(y0, 2), x1, round(y1, 2)]


_BELOW = set("fgjpqyQJ,;()[]{}|/\\_@$&μρφϕψηβγχξζς§")  # reach below the line
_FLAT = set("acegmnopqrsuvwxyz.,:;−-–=+~·…×<>≈≤≥αγεηικμνοπρστυφχψωϕ")  # do not reach above a small x
_PLAIN = re.compile(r"[\w\s.,:;−\-–=+~·…×<>≈≤≥()\[\]{}|/'′]+")


def _clear_of_text(raw_blocks: list[dict], runs: list[dict], rules: list[tuple] = ()) -> None:
    """The picture of a formula ends where its letters end when another line of text, or a line
    drawn across the page (``rules``: y, from, to), is near:
    its box leaves room above and below, and in closely set lines the tops of the next line's
    letters were cut out along with it."""
    own: dict[str, list[dict]] = {}
    text: list[tuple[str | None, list[float], float]] = []
    for blk in raw_blocks:
        for ln in blk["lines"]:
            for sp in ln["spans"]:
                if (sp.get("text") or "").strip():
                    if sp.get("m"):
                        own.setdefault(sp["m"], []).append(sp)
                    text.append((sp.get("m"), sp["bbox"], sp["origin"][1]))
    for run in runs:
        mine = own.get(run["id"]) or []
        if run.pop("art", False) or not mine or not all(_PLAIN.fullmatch(sp["text"]) or all(unicodedata.category(c)[0] in "LNZP" for c in sp["text"]) for sp in mine):
            continue  # tall signs: their real height is not known from the letters
        letters = [(set(unicodedata.normalize("NFKC", sp["text"]).replace(" ", "")), sp["origin"][1], sp["size"]) for sp in mine]
        low = max(y + (0.27 if chars & _BELOW else 0.04) * size for chars, y, size in letters)
        high = min(y - (0.58 if chars <= _FLAT else 0.8 if all(c.isalnum() or c in "()[]{}|/,.;" for c in chars) else 1.0) * size
                   for chars, y, size in letters)
        x0, y0, x1, y1 = run["bbox"]
        lines = [(b, base) for m, b, base in text if m != run["id"] and min(b[2], x1) - max(b[0], x0) > 0.5]
        if low + 0.3 < y1 and any(b[1] < y1 and base > low + 0.3 * run.get("size", 10) for b, base in lines):
            y1 = low + 0.3
        for y, a, b in rules:  # the upper line of a table right under its caption
            if a < x0 - 6 and b > x1 + 6 and low < y < y1 + 0.5:
                y1 = max(low, y - 0.8)
        if high - 0.3 > y0 and any(b[3] > y0 and base < high for b, base in lines):
            y0 = high - 0.3
        run["bbox"] = [x0, round(y0, 2), x1, round(y1, 2)]


def _span_box(sp: dict) -> list[float]:
    """Span bbox with sane vertical extent.

    Some fonts (Cambria Math, symbol fonts) report ascender/descender boxes
    several lines tall, which inflates block boxes and makes overlays overlap.
    Rebuild the vertical extent from the baseline when it is implausible.
    """
    b = list(sp.get("bbox") or (0, 0, 0, 0))
    size = float(sp.get("size") or 0)
    if size > 0 and (b[3] - b[1]) > 1.6 * size:
        oy = float((sp.get("origin") or (0, b[3]))[1])
        b[1], b[3] = oy - 0.85 * size, oy + 0.25 * size
    return b


def _union(boxes: list[list[float]]) -> list[float]:
    return [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]


def _to_png(data: bytes) -> bytes | None:
    """Normalise any embedded image (jpx/jbig2/CMYK/alpha…) to browser-safe PNG."""
    try:
        pix = fitz.Pixmap(data)
        if pix.colorspace and pix.colorspace.n not in (1, 3):
            pix = fitz.Pixmap(fitz.csRGB, pix)
        return pix.tobytes("png")
    except Exception:
        return None


def _has_ruling(page: fitz.Page) -> bool:
    """Does the page draw any lines / rectangles? find_tables() (lines strategy)
    only finds tables made of vector rulings, and indexing every character of a
    text-only page for it is the slowest step of extraction."""
    try:
        for d in page.get_cdrawings():
            for it in d.get("items", ()):
                if it and it[0] in ("l", "re", "qu"):
                    return True
            if d.get("rect") and d.get("fill") is not None:
                return True  # filled boxes (shaded table cells) count too
        return False
    except Exception:
        return True


def _overlap(a: list[float], b: list[float]) -> float:
    """Shared area, as a part of the smaller of the two boxes."""
    w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    small = min((x[2] - x[0]) * (x[3] - x[1]) for x in (a, b))
    return w * h / small if small > 0 else 0.0


def _find_tables(page: fitz.Page) -> list:
    """The tables whose lines are drawn on the page.

    Newer versions of PyMuPDF look at the page with a layout model first and drop every table
    the model did not recognise: a plain grid of four rows, or a tutorial sheet with a question
    in every row, came back as loose words laid over each other. What is drawn is enough here
    (and a good deal faster).
    """
    try:
        return list(page.find_tables(use_layout=False).tables)
    except TypeError:  # a version without the model
        return list(page.find_tables().tables)


_LISTING = re.compile(r"^\d{1,3}:$")


def _open_tables(rules: tuple, words: list[tuple], raw_blocks: list[dict]) -> list[tuple[int, int, list[dict]]]:
    """Tables with rules above, below and under the head but nothing between the columns
    (the usual kind in papers): (rows, columns, cells).

    Nothing crosses such rules, so find_tables sees no cell, and the entries were read as
    loose lines — or, with the layout model, as columns whose rows had run together.
    """
    groups: list[list[tuple[float, float, float]]] = []
    for y, a, b in sorted(rules[0]):
        if b - a < 60:
            continue
        g = next((g for g in groups if abs(g[-1][1] - a) <= 3 and abs(g[-1][2] - b) <= 3), None)
        if g is None:
            groups.append([(y, a, b)])
        elif y - g[-1][0] > 3:
            g.append((y, a, b))
    sizes = [(sp["bbox"], sp["size"], len(sp.get("text") or "")) for rb in raw_blocks for ln in rb["lines"] for sp in ln["spans"]]
    out: list[tuple[int, int, list[dict]]] = []
    for g in groups:
        if len(g) < 3:
            continue
        bands = []
        for (y0, a, b), (y1, _, _) in zip(g, g[1:]):
            inside = [w for w in words if a - 3 <= (w[0] + w[2]) / 2 <= b + 3 and y0 - 1 <= (w[1] + w[3]) / 2 <= y1 + 1]
            here = sorted(z for bb, z, n in sizes for _ in range(min(n, 40))
                          if a - 3 <= bb[0] and bb[2] <= b + 12 and y0 - 1 <= (bb[1] + bb[3]) / 2 <= y1 + 1)
            size = here[len(here) // 2] if here else 10.0
            lines = _table_lines(inside, size)
            bands.append({"y0": y0, "y1": y1, "x0": a, "x1": b, "size": size, "lines": lines})
        if len(bands) >= 4:
            # a rule under every row: what stands between two of them is one row, on however many lines
            most = max((len(ln["pieces"]) for bd in bands for ln in bd["lines"]), default=0)
            single = [len(bd["lines"]) <= 4 and sum(1 for ln in bd["lines"] if len(ln["pieces"]) >= max(2, most - 1)) <= 1
                      for bd in bands[1:]]
            if sum(single) >= 0.75 * len(single):
                for bd, one in zip(bands[1:], single):
                    if one and len(bd["lines"]) > 1:
                        bd["lines"] = [_one_row(bd["lines"], bd["size"])]
        for bd in bands:
            lines = bd["lines"]
            split = sum(1 for ln in lines if len(ln["pieces"]) >= 2)
            long = [len(" ".join(w[4] for w in p)) for ln in lines for p in ln["pieces"]]
            prose = len(lines) >= 4 and sorted(long)[len(long) // 2] > 34 if long else True
            # (the head of a table may be mostly wrapped lines)
            bd["tab"] = not prose and split >= 1 and (split >= 0.6 * len(lines) or (split >= 0.3 * len(lines) and len(lines) <= 4))
        k = 0
        while k < len(bands):
            if not bands[k]["tab"]:
                k += 1
                continue
            j = k
            # a band with one centred title ("Small models") may stand between two that are rows
            while j + 1 < len(bands) and (bands[j + 1]["tab"] or (
                    j + 2 < len(bands) and bands[j + 2]["tab"] and len(bands[j + 1]["lines"]) == 1)):
                j += 1
            grid = _open_grid(bands[k:j + 1], rules) if j > k else None
            if grid:
                out.append(grid)
            k = j + 1
    return out


def _table_lines(words: list[tuple], size: float) -> list[dict]:
    """Words sorted into printed lines, each cut where the gap is wider than a word space."""
    lines: list[dict] = []
    for w in sorted(words, key=lambda w: (w[1] + w[3]) / 2):
        cy = (w[1] + w[3]) / 2
        if lines and cy - lines[-1]["cy"] <= 0.55 * size:
            ln = lines[-1]
            ln["words"].append(w)
            ln["cy"] += (cy - ln["cy"]) / len(ln["words"])
        else:
            lines.append({"cy": cy, "words": [w]})
    for ln in lines:
        ln["words"].sort(key=lambda w: w[0])
        pieces: list[list[tuple]] = []
        for w in ln["words"]:
            if pieces and w[0] - max(v[2] for v in pieces[-1]) < 0.75 * size:
                pieces[-1].append(w)
            else:
                pieces.append([w])
        ln["pieces"] = pieces
    return lines


def _one_row(lines: list[dict], size: float) -> dict:
    """The lines of one row as if they were one line: each entry with all of its words."""
    pieces: list[dict] = []
    for ln in lines:
        for words in ln["pieces"]:
            x0, x1 = min(w[0] for w in words), max(w[2] for w in words)
            mine = [p for p in pieces if x0 < p["x1"] + 0.5 * size and p["x0"] - 0.5 * size < x1]
            entry = {"x0": min([x0, *[p["x0"] for p in mine]]), "x1": max([x1, *[p["x1"] for p in mine]]),
                     "words": [w for p in mine for w in p["words"]] + list(words)}
            pieces = [p for p in pieces if p not in mine] + [entry]
    pieces.sort(key=lambda p: p["x0"])
    return {"cy": sum(ln["cy"] for ln in lines) / len(lines), "words": [w for p in pieces for w in p["words"]],
            "pieces": [p["words"] for p in pieces]}


def _open_grid(bands: list[dict], rules: tuple) -> tuple[int, int, list[dict]] | None:
    """Rows and columns of a table that has no vertical rules: columns lie where the text of
    all rows leaves a gap, rows are its lines (an entry that is wrapped stays one row)."""
    size = max(b["size"] for b in bands)
    x0, x1 = bands[0]["x0"], bands[0]["x1"]
    lines = [ln for b in bands for ln in b["lines"]]
    most = max(len(ln["pieces"]) for ln in lines)
    if most < 2:
        return None
    left = min(w[0] for ln in lines for w in ln["words"])
    right = max(w[2] for ln in lines for w in ln["words"])

    def gaps(ln: dict) -> list[tuple[float, float]]:
        ends = [(min(w[0] for w in p), max(w[2] for w in p)) for p in ln["pieces"]]
        return [(a[1], b[0]) for a, b in zip(ends, ends[1:])]

    # the fullest lines say where columns can be ...
    full = [gaps(ln) for ln in lines if len(ln["pieces"]) == most]
    free = full[0]
    for other in full[1:]:
        free = [(max(a, c), min(b, d)) for a, b in free for c, d in other if min(b, d) - max(a, c) >= 0.4 * size]
    # ... the others may have text across a gap (one entry for two columns), but not many of them
    cols: list[tuple[float, float]] = []
    for a, b in free:
        across = beside = 0
        for ln in sorted(lines, key=lambda ln: -len(ln["pieces"])):  # (titles over two columns last)
            lo, hi = a, b
            for w in ln["words"]:
                if w[2] > lo and w[0] < hi:
                    lo, hi = (max(lo, w[2]), hi) if (w[0] + w[2]) / 2 < (lo + hi) / 2 else (lo, min(hi, w[0]))
            if hi - lo < 0.45 * size:
                across += 1
            else:
                a, b = lo, hi
                beside += any(w[2] <= a + 0.1 for w in ln["words"]) and any(w[0] >= b - 0.1 for w in ln["words"])
        if beside >= 2 and across <= beside:
            cols.append((a, b))
    if not cols:
        return None
    bounds = [min(x0, left), *[(a + b) / 2 for a, b in cols], max(x1, right)]
    n_cols = len(bounds) - 1

    def columns(piece: list[tuple]) -> tuple[int, int]:
        a, b = min(w[0] for w in piece), max(w[2] for w in piece)
        hit = [k for k in range(n_cols) if min(b, bounds[k + 1]) - max(a, bounds[k]) > min(0.35 * (b - a), 0.6 * size)]
        if not hit:
            hit = [min(range(n_cols), key=lambda k: abs((bounds[k] + bounds[k + 1]) / 2 - (a + b) / 2))]
        return hit[0], hit[-1] + 1

    rows: list[dict] = []  # {"cy", "y0", "y1", "cells": {first column: [first, end, words]}}
    for bi, band in enumerate(bands):
        first = True
        for ln in band["lines"]:
            cells: dict[int, list] = {}
            for piece in ln["pieces"]:
                a, b = columns(piece)
                hit = next((k for k, v in cells.items() if v[0] < b and a < v[1]), None)
                if hit is None:
                    cells[a] = [a, b, list(piece)]
                else:
                    v = cells.pop(hit)
                    cells[min(a, v[0])] = [min(a, v[0]), max(b, v[1]), v[2] + list(piece)]
            prev = rows[-1] if rows and not first else None
            first = False
            line = {"last": ln["cy"], "cy": [ln["cy"]], "cells": cells, "top": band["y0"], "end": band["y1"]}
            # a label set at half height beside two rows ("Model" next to a head of two lines)
            near = 1.05 if len(cells) == 1 else 0.85
            beside = prev and ln["cy"] - prev["last"] < near * size and not any(
                v[0] < b and a < v[1] for v in prev["cells"].values() for a, b, _ in cells.values())
            if beside or (prev and _wraps(prev, line, bi == 0, rules, bounds, size)):
                for k, (a, b, ws) in cells.items():
                    if k in prev["cells"]:
                        prev["cells"][k][2] += ws
                        prev["cells"][k][1] = max(prev["cells"][k][1], b)
                    else:
                        prev["cells"][k] = [a, b, ws]
                prev["last"] = ln["cy"]
                prev["cy"].append(ln["cy"])
            else:
                rows.append(line)
    if len(rows) < 3 or n_cols < 2:
        return None
    lead = [" ".join(w[4] for w in r["cells"][0][2]) for r in rows[1:] if 0 in r["cells"]]
    if n_cols <= 3 and lead and sum(1 for t in lead if _LISTING.match(t.split(" ")[0])) >= 0.6 * len(lead):
        return None  # the numbered lines of an algorithm
    out: list[dict] = []
    for i, r in enumerate(rows):
        before, after = rows[i - 1] if i else None, rows[i + 1] if i + 1 < len(rows) else None
        ry0 = (before["last"] + r["cy"][0]) / 2 if before and before["top"] == r["top"] else r["top"]
        ry1 = (r["last"] + after["cy"][0]) / 2 if after and after["top"] == r["top"] else r["end"]
        k = 0
        while k < n_cols:
            v = r["cells"].get(k)
            end = v[1] if v else k + 1
            cell = {"row": i, "col": k, "bbox": [bounds[k], ry0, bounds[end], ry1]}
            if end - k > 1:
                cell["colspan"] = end - k
            out.append(cell)
            k = end
    return len(rows), n_cols, out


def _wraps(prev: dict, line: dict, head: bool, rules: tuple, bounds: list[float], size: float) -> bool:
    """Is this line of a table the rest of the row above it?"""
    y0, y1 = prev["last"], line["cy"][0]
    if any(prev["cy"][0] < y < y1 and min(b, bounds[-1]) - max(a, bounds[0]) > 12 for y, a, b in rules[0]):
        return False  # a short rule under some of the columns
    if y1 - y0 > 1.7 * size:
        return False
    old, new = prev["cells"], line["cells"]
    if any(v[1] - v[0] > 1 for v in (*old.values(), *new.values())):
        return False
    text = {k: " ".join(w[4] for w in v[2]) for k, v in new.items()}
    if any(not re.search(r"[^\W\d_]{2}", t) for t in text.values()):
        return False  # numbers: a record of its own
    if head:
        return True
    if 0 in new and (len(new) == 1 or 0 not in old):
        # only the name is wrapped ("Long short-term / memory")
        return len(new) == 1 and 0 in old and text[0][:1].islower()
    if 0 in new:
        return False
    return all(k in old for k in new) and all(
        t[:1].islower() or not _SENTENCE_END.search(" ".join(w[4] for w in old[k][2])) for k, t in text.items())


def _is_chart(cells: list[dict], words: list[tuple]) -> bool:
    """The grid behind a curve, the lines of a diagram: hardly a word in it. (A form to be
    filled in has its first row or its first column written.)"""
    if len(cells) < 8:
        return False
    full = {(c["row"], c["col"]) for c in cells if _words_in_bbox(words, c["bbox"])}
    if len(full) > 0.25 * len(cells):
        return False
    head = [c for c in cells if c["row"] == 0]
    side = [c for c in cells if c["col"] == 0]
    return not any(len(line) >= 2 and sum((c["row"], c["col"]) in full for c in line) >= 0.8 * len(line) for line in (head, side))


def _is_frame(cells: list[dict], n_cols: int, raw_blocks: list[dict]) -> bool:
    """A table that only frames ordinary text: question number | a page of worked answer.

    As cells, the answer would be one string without its lines, or a picture of the original
    where it is mostly equations. Its text is better read like any other, cell by cell.
    """
    if n_cols > 3 or not cells:
        return False
    x_min, x_max = min(c["bbox"][0] for c in cells), max(c["bbox"][2] for c in cells)
    rows: dict[int, list[dict]] = {}
    for c in cells:
        rows.setdefault(c["row"], []).append(c)
    whole = full = 0.0
    for mates in rows.values():
        height = max(c["bbox"][3] for c in mates) - min(c["bbox"][1] for c in mates)
        whole += height
        texts = []
        for c in mates:
            x0, y0, x1, y1 = c["bbox"]
            texts.append((c, [ln for rb in raw_blocks for ln in rb["lines"]
                              if x0 <= (ln["bbox"][0] + ln["bbox"][2]) / 2 <= x1
                              and y0 <= (ln["bbox"][1] + ln["bbox"][3]) / 2 <= y1]))
        size = {id(c): sum(len((sp.get("text") or "").strip()) for ln in lines for sp in ln["spans"]) for c, lines in texts}
        for c, lines in texts:
            x0, _, x1, _ = c["bbox"]
            ends: dict[int, float] = {}
            for ln in lines:
                at = round((ln["bbox"][1] + ln["bbox"][3]) / 12)
                ends[at] = max(ends.get(at, 0.0), ln["bbox"][2])
            if len(ends) < 3:
                continue
            body = max((sp["size"] for ln in lines for sp in ln["spans"]), default=10)
            equations = sum(1 for ln in lines if not _has_words(ln["spans"], body) and any(_is_math_span(sp) for sp in ln["spans"]))
            # lines that stop well before the border with another one under them: written line by
            # line, not one entry that is wrapped
            broken = sum(1 for at in sorted(ends)[:-1] if ends[at] < x0 + 0.8 * (x1 - x0))
            alone = x1 - x0 >= 0.55 * (x_max - x_min) or all(size[id(m)] <= 8 for m in mates if m is not c)
            if equations >= 2 or (alone and (size[id(c)] > 350 or broken >= 2)):
                full += height
                break
    return full >= 0.4 * (whole or 1.0)


def _by_cells(raw_blocks: list[dict], cells: list[list[float]]) -> list[list[dict]]:
    """The text blocks sorted into the cells of framing tables; the first group is what is
    outside of them. A PDF line that reaches over a border is cut there."""
    groups: list[list[dict]] = [[] for _ in range(len(cells) + 1)]

    def home(b: list[float]) -> int:
        cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        for i, (x0, y0, x1, y1) in enumerate(cells):
            if x0 <= cx <= x1 and y0 <= cy <= y1:
                return i + 1
        return 0

    for rb in raw_blocks:
        parts: dict[int, list[dict]] = {}
        for ln in rb["lines"]:
            mine: dict[int, list[dict]] = {}
            last = None
            for sp in ln["spans"]:
                k = home(sp["bbox"]) if (sp.get("text") or "").strip() or last is None else last
                mine.setdefault(k, []).append(sp)
                last = k
            for k, spans in mine.items():
                boxes = [sp["bbox"] for sp in spans if (sp.get("text") or "").strip()]
                if boxes:
                    parts.setdefault(k, []).append({**ln, "bbox": _union(boxes), "spans": spans})
        for k, lines in parts.items():
            groups[k].append({**rb, "bbox": _union([ln["bbox"] for ln in lines]), "lines": lines, 
                              **({"cell": k, "margin": cells[k - 1][2] - 6} if k else {})})
    return groups


def _is_drawn(bbox: list[float], rules: tuple, fills: list[tuple]) -> bool:
    """Does anything on the page draw this table: a rule across most of it, one down most of it,
    or shaded cells? find_tables also takes the bars of fractions for rules — a derivation of
    three equations with a few words between them came out as a table of three columns, its
    sentences cut in two and its fractions gone."""
    x0, y0, x1, y1 = bbox
    w, h = max(x1 - x0, 1.0), max(y1 - y0, 1.0)
    hs, vs = rules
    if any(y0 - 4 <= y <= y1 + 4 and min(b, x1) - max(a, x0) >= 0.5 * w for y, a, b in hs):
        return True
    if any(x0 - 4 <= x <= x1 + 4 and min(b, y1) - max(a, y0) >= 0.5 * h for x, a, b in vs):
        return True
    # rules drawn cell by cell with gaps, or cells told apart by their colour
    across = sum(min(b, x1) - max(a, x0) for y, a, b in hs if y0 - 4 <= y <= y1 + 4 and b - a > 24 and min(b, x1) > max(a, x0))
    if across >= 1.5 * w:
        return True
    area = sum(max(0.0, min(f[2], x1) - max(f[0], x0)) * max(0.0, min(f[3], y1) - max(f[1], y0)) for f in fills)
    return area >= 0.12 * w * h


def _box_edges(page: fitz.Page) -> tuple[list[tuple[float, float, float]], list[tuple[float, float, float]]]:
    """The sides of rectangles drawn with a line: cells, where each is a box of its own."""
    hs: list[tuple[float, float, float]] = []
    vs: list[tuple[float, float, float]] = []
    try:
        for dr in page.get_drawings():
            if "s" not in (dr.get("type") or "") or dr.get("color") is None:
                continue
            for it in dr.get("items", []):
                if it[0] == "re" and it[1].width >= 2 and it[1].height >= 2:
                    r = it[1]
                    hs += [(r.y0, r.x0, r.x1), (r.y1, r.x0, r.x1)]
                    vs += [(r.x0, r.y0, r.y1), (r.x1, r.y0, r.y1)]
    except Exception:
        return [], []
    return hs, vs


def _page_fills(page: fitz.Page) -> list[tuple[float, float, float, float]]:
    """Filled rectangles that are not the page's own ground."""
    out = []
    try:
        for dr in page.get_drawings():
            if dr.get("fill") is None or min(dr["fill"]) > 0.985:
                continue
            for it in dr.get("items", []):
                if it[0] == "re" and it[1].width > 6 and it[1].height > 6 \
                        and it[1].width * it[1].height < 0.8 * page.rect.width * page.rect.height:
                    out.append((it[1].x0, it[1].y0, it[1].x1, it[1].y1))
    except Exception:
        return []
    return out


def _tangled(math_runs: list[dict], raw_blocks: list[dict]) -> set[str]:
    """Formulas whose picture would show words of the text around them. That happens where a PDF
    gives a line in pieces that cannot be put in order again (MathType in old Word files): cut
    out of the page, such pictures laid over the translation made it unreadable."""
    words = [(sp["bbox"], sp.get("text") or "") for rb in raw_blocks for ln in rb["lines"] for sp in ln["spans"]
             if not sp.get("m") and any(w.lower() not in _OP_NAMES for w in _WORD_RE.findall(sp.get("text") or ""))]
    bad = set()
    for m in math_runs:
        x0, y0, x1, y1 = m["bbox"]
        for (a, b, c, d), t in words:
            n = max(1, len(t.strip()))
            inside = max(0.0, min(c, x1 - 1) - max(a, x0 + 1)) / max(c - a, 1.0) * n
            mid = (b + d) / 2
            if inside >= 2.5 and y0 + 0.2 * (y1 - y0) < mid < y1 - 0.2 * (y1 - y0):
                bad.add(m["id"])
                break
    return bad


def _cell_style(spans: list[tuple], bbox: list[float]) -> dict:
    """Dominant text color / boldness / size of spans whose center lies in the cell,
    plus where the text sits in it (inset + horizontal alignment) so translated
    cells can be laid out like the source."""
    x0, y0, x1, y1 = bbox
    colors: dict[int, int] = {}
    sizes: dict[float, int] = {}
    fonts: dict[str, int] = {}
    bases: list[tuple[float, float]] = []
    bold_chars = total = 0
    tb = [1e9, 1e9, -1e9, -1e9]
    for sx0, sy0, sx1, sy1, color, is_bold, n, size, font, base in spans:
        cx, cy = (sx0 + sx1) / 2, (sy0 + sy1) / 2
        if x0 - 1 <= cx <= x1 + 1 and y0 - 1 <= cy <= y1 + 1:
            colors[color] = colors.get(color, 0) + n
            sizes[size] = sizes.get(size, 0) + n
            fonts[font] = fonts.get(font, 0) + n
            bases.append((base, size))
            total += n
            bold_chars += n if is_bold else 0
            tb = [min(tb[0], sx0), min(tb[1], sy0), max(tb[2], sx1), max(tb[3], sy1)]
    if not total:
        return {}
    out = {"color": max(colors, key=colors.get), "bold": bold_chars * 2 > total,
           "size": max(sizes, key=sizes.get)}
    words = {f: n for f, n in fonts.items() if not MATH_FONT_RE.search(f)} or fonts
    out["font"] = max(words, key=words.get)
    # the line its text stands on, from the top of the cell (raised and lowered signs are smaller)
    out["base"] = round(min(b for b, s in bases if s >= 0.85 * out["size"]) - y0, 1)
    # tall math glyph boxes may poke out of the cell — clamp instead of giving up
    lg, rg, tg = tb[0] - x0, max(x1 - tb[2], 0.0), max(tb[1] - y0, 0.0)
    w = x1 - x0
    if lg >= -1:
        lg = max(lg, 0.0)
        out["inset"] = [round(lg, 1), round(tg, 1), round(rg, 1)]
        tw = tb[2] - tb[0]
        if lg > 6 and tw < 0.85 * w and abs(lg - rg) <= max(3.0, 0.06 * w):
            out["align"] = "center"
        elif rg < 0.4 * lg and lg > 0.3 * w and tw < 0.6 * w:
            out["align"] = "right"
    return out


def extract_page(page: fitz.Page, img_dir: Path | None = None) -> dict:
    """Return raw extraction payload for one page.

    {
      "width": pt, "height": pt,
      "raw_blocks": [ {type, bbox, lines:[{bbox, text, spans:[{text,font,size,flags,color,origin}]}]} ],
      "images": [ {bbox, file, width, height} ],
      "tables": [ {bbox, n_rows, n_cols, cells:[{row,col,bbox,text}]} ],
    }
    """
    raw = page.get_text("dict")
    try:
        glyphs = page.get_text("rawdict")
    except Exception:
        glyphs = {}
    dedupe_spans = _page_has_dup_glyphs(glyphs)
    width, height = page.rect.width, page.rect.height

    raw_blocks: list[dict] = []
    images: list[dict] = []
    img_idx = 0
    hidden = _hidden_spans(page)
    turned: list[dict] = []  # lines that do not run from left to right
    printed = _Printed()
    for bi, blk in enumerate(raw.get("blocks", [])):
        if blk.get("type") == 0:
            lines = []
            for li, ln in enumerate(blk.get("lines", [])):
                spans = []
                for si, sp in enumerate(ln.get("spans", [])):
                    if hidden:
                        o = sp.get("origin", (0, 0))
                        key = ((sp.get("text") or "").strip(), round(o[0]), round(o[1]))
                        if hidden.get(key):
                            hidden[key] -= 1
                            continue  # painted over: not visible on the page
                    if printed.before(sp.get("text") or "", *sp.get("origin", (0, 0))):
                        continue
                    spans.append(
                        {
                            "text": _fix_bullets(_fix_text(sp.get("text", ""), dedupe_spans), sp.get("font", "")),
                            "font": sp.get("font", ""),
                            "size": round(sp.get("size", 0), 2),
                            "flags": sp.get("flags", 0),
                            "color": sp.get("color", 0),
                            "origin": list(sp.get("origin", (0, 0))),
                            "bbox": [round(v, 2) for v in _span_box(sp)],
                            "ink": _ink(glyphs, bi, li, si, sp.get("text") or ""),
                        }
                    )
                spans = _absorb_brackets(spans)
                if not spans:
                    continue
                if (ln.get("dir") or (1, 0))[0] < 0.98:
                    # up the margin, or at an angle: a picture of text, not a line of it
                    turned.append({"type": 0, "bbox": list(ln["bbox"]), "turned": True,
                                   "lines": [{"bbox": list(ln["bbox"]), "spans": spans}]})
                    continue
                boxes = [sp["bbox"] for sp in spans if (sp.get("text") or "").strip()]
                lines.append({"bbox": _union(boxes) if boxes else list(ln["bbox"]), "spans": spans})
            line_boxes = [ln["bbox"] for ln in lines if ln["spans"]]
            if not lines:
                continue
            raw_blocks.append({"type": 0, "bbox": _union(line_boxes) if line_boxes else list(blk["bbox"]), "lines": lines})
        elif blk.get("type") == 1:
            data = blk.get("image") or b""
            entry = {"bbox": list(blk["bbox"]), "width": blk.get("width"), "height": blk.get("height")}
            is_web = data[:8] == b"\x89PNG\r\n\x1a\n" or data[:2] == b"\xff\xd8"
            if data and (not is_web or (blk.get("ext") == "jpeg" and blk.get("colorspace") == 4)):
                data = _to_png(data) or data  # jpx/jbig2/CMYK/masked → PNG the browser can show
            if data and img_dir is not None:
                img_dir.mkdir(parents=True, exist_ok=True)
                ext = _sniff_ext(data)
                fname = f"img_{page.number + 1:04d}_{img_idx:02d}.{ext}"
                (img_dir / fname).write_bytes(data)
                entry["file"] = fname
                img_idx += 1
            elif data:
                entry["b64"] = base64.b64encode(data).decode("ascii")
            images.append(entry)

    # span geometry + color for per-cell styling (e.g. white header text on a dark fill)
    span_info: list[tuple] = []
    for blk in raw.get("blocks", []):
        for ln in blk.get("lines", []) if blk.get("type") == 0 else []:
            for sp in ln.get("spans", []):
                txt = (sp.get("text") or "").strip()
                if not txt:
                    continue
                b = _span_box(sp) if sp.get("bbox") else ln["bbox"]
                bold = bool(sp.get("flags", 0) & 16) or "bold" in (sp.get("font") or "").lower()
                span_info.append((b[0], b[1], b[2], b[3], int(sp.get("color", 0)), bold, len(txt),
                                  round(sp.get("size", 0) or 0, 1), sp.get("font") or "",
                                  (sp.get("origin") or (0, b[3] - 0.22 * (sp.get("size") or 10)))[1]))

    _mark_misread_glyphs(raw_blocks)
    _mark_math_fonts(raw_blocks)
    _mark_equation_editor(raw_blocks)
    _mark_decimal_points(raw_blocks)
    found: list[tuple] = []  # (rows, columns, cells) of what is a table
    frames: list[list[float]] = []  # cells of tables that only frame text
    rules: tuple = ([], [])
    words: list[tuple] = []
    try:
        try:  # glyph-accurate boxes: math fonts report huge ascenders otherwise
            words = page.get_text("words", flags=fitz.TEXTFLAGS_WORDS | fitz.TEXT_ACCURATE_BBOXES)
        except Exception:
            words = page.get_text("words")  # (x0,y0,x1,y1,word,block,line,word_no)
        letters = _symbol_letters(raw_blocks)
        printed = _Printed()
        words = [(w[0], w[1], w[2], w[3], _fix_bullets(_fix_text(w[4], dedupe_spans).translate(letters), "Wingdings"))
                 for w in words if not printed.before(w[4], w[0], w[3]) and not any(
                     t["bbox"][0] - 1 <= (w[0] + w[2]) / 2 <= t["bbox"][2] + 1 and t["bbox"][1] - 1 <= (w[1] + w[3]) / 2 <= t["bbox"][3] + 1
                     for t in turned)]
        # find_tables() is by far the slowest step (it indexes every character) — only call it
        # on pages that draw something a table could be made of
        candidates = _find_tables(page) if _has_ruling(page) else []
        rules, fills, edges = _page_rules(page), _page_fills(page), _box_edges(page)
        drawn = (rules[0] + edges[0], rules[1] + edges[1])
        ruled: list[list[float]] = []  # read from its own rules: nothing to improve
        for tbl in candidates:
            if not _is_drawn(list(tbl.bbox), drawn, fills):
                continue
            try:
                n_rows, n_cols, cells = _normalize_table(tbl, words)
                plain = _grid_without_bars(list(tbl.bbox), rules)
                if plain and len(plain[2]) <= len(cells):
                    n_rows, n_cols, cells = plain
                    ruled.append(list(tbl.bbox))
                n_rows, cells = _merge_wrapped_rows(cells, n_rows, rules, words)
                n_rows, cells = _split_by_partial_rules(cells, n_rows, rules)
                n_rows, cells = _split_records(cells, n_rows, words, rules)
            except Exception:
                continue
            if cells and not _is_chart(cells, words):
                found.append((n_rows, n_cols, cells))
        for n_rows, n_cols, cells in _open_tables(rules, words, raw_blocks):
            box = _union([c["bbox"] for c in cells])
            over = [f for f in found if _overlap(_union([c["bbox"] for c in f[2]]), box) > 0]
            if any(_overlap(r, box) > 0 for r in ruled):
                continue
            tall = box[3] - box[1]
            # a grid with its borders is right as it is — but a line or two down a table of
            # thirteen columns are not its columns
            if any(1 < f[1] and n_cols < max(f[1] + 2, 1.6 * f[1])
                   and max(c["bbox"][3] for c in f[2]) - min(c["bbox"][1] for c in f[2]) >= 0.5 * tall for f in over):
                continue
            down = [x for x, a, b in drawn[1] if box[0] + 6 < x < box[2] - 6 and min(b, box[3]) - max(a, box[1]) > 0.3 * tall]
            if not over and (len(down) >= n_cols or any(
                    w[0] < x - 1 and w[2] > x + 1 and box[1] < (w[1] + w[3]) / 2 < box[3] for x in down for w in words)):
                continue  # drawn as something else
            # (or only its shaded head was seen as a table)
            found = [f for f in found if f not in over] + [(n_rows, n_cols, cells)]
        framing = [f for f in found if _is_frame(f[2], f[1], raw_blocks)]
        frames = [list(c["bbox"]) for f in framing for c in f[2]]
        found = [f for f in found if f not in framing]
    except Exception:
        found, frames = [], []
    pieces = _by_cells(raw_blocks, frames) if frames else [raw_blocks]
    raw_blocks = []
    for piece in pieces:
        cell, margin = (piece[0].get("cell"), piece[0].get("margin")) if piece else (None, None)
        piece = _join_split_rows(piece)
        _mark_scripts(piece)
        piece = _merge_math_rows(piece)
        raw_blocks += [{**rb, "cell": cell, "margin": margin} for rb in piece] if cell else piece
    math_runs = _assign_math_runs(raw_blocks, [0])
    try:
        _refine_run_boxes(page, raw_blocks, math_runs)
        _clear_of_text(raw_blocks, math_runs, rules[0])
    except Exception:
        pass  # keep the text-based boxes
    tangled = _tangled(math_runs, raw_blocks)
    sup_fixes = _plain_superscripts(raw_blocks)
    # where each formula's pieces are, for the placeholders of table cells
    run_marks = [(tuple(sp["bbox"]), sp["m"]) for blk in raw_blocks for ln in blk["lines"]
                 for sp in ln["spans"] if sp.get("m") and (sp.get("text") or "").strip()]
    math_spans = [
        (sp["bbox"], len((sp.get("text") or "").replace(" ", "")), bool(sp.get("m")), *_letters(sp))
        for blk in raw_blocks for ln in blk["lines"] for sp in ln["spans"] if (sp.get("text") or "").strip()
    ]

    tables: list[dict] = []
    try:
        for n_rows, n_cols, cells in found:
            def sup_fix(cell: dict, text: str) -> str:
                for sb, tail, plain, sup in sup_fixes:  # "10" + raised "5" came out of the words as "105"
                    if cell["bbox"][0] <= (sb[0] + sb[2]) / 2 <= cell["bbox"][2] \
                            and cell["bbox"][1] <= (sb[1] + sb[3]) / 2 <= cell["bbox"][3]:
                        for glue in ("", " "):
                            if tail + glue + plain in text:
                                text = text.replace(tail + glue + plain, tail + sup, 1)
                                break
                return text

            for cell in cells:
                cell["text"] = sup_fix(cell, _words_in_bbox(words, cell["bbox"]))
                cell.update(_cell_style(span_info, cell["bbox"]))
                # math cell → shown as a crop of the original rendering
                x0, y0, x1, y1 = cell["bbox"]
                tot = mth = prose = formula = 0
                for sb, n, is_m, pl, fl in math_spans:
                    cx, cy = (sb[0] + sb[2]) / 2, (sb[1] + sb[3]) / 2
                    if x0 - 1 <= cx <= x1 + 1 and y0 - 1 <= cy <= y1 + 1:
                        tot += n
                        mth += n if is_m else 0
                        prose += pl
                        formula += fl
                # by characters, or by letters: digits, brackets and "=" of formulas that
                # were not grouped into runs count as text, so a worked answer made of
                # equations with a few words ("hence", "so that") read as "mostly text" and
                # went to the translator in pieces
                if tot and (mth >= 0.5 * tot or (formula >= 8 and prose < 0.3 * (prose + formula))):
                    cell["math"] = True
                elif mth:
                    # text + formula in one cell: protect the formula with a placeholder
                    inside = [
                        m for m in math_runs
                        if x0 - 1 <= (m["bbox"][0] + m["bbox"][2]) / 2 <= x1 + 1
                        and y0 - 1 <= (m["bbox"][1] + m["bbox"][3]) / 2 <= y1 + 1
                    ]
                    if any(m["id"] in tangled for m in inside):
                        cell["math"] = True
                        continue
                    inside.sort(key=lambda m: (round(m["baseline"]), m["bbox"][0]))
                    for m in inside:  # keep the crop off the cell borders
                        mb = m["bbox"]
                        m["bbox"] = [max(mb[0], x0 + 0.8), max(mb[1], y0 + 0.8), min(mb[2], x1 - 0.8), min(mb[3], y1 - 0.8)]
                    ph = None
                    if inside:
                        ph = _cell_placeholders(words, cell["bbox"], run_marks,
                                                {m["id"]: (m["bbox"], m["baseline"]) for m in inside})
                        ph = sup_fix(cell, ph) if ph else restore_placeholders(cell["text"], inside)
                    if ph:
                        cell["ph"] = ph
                        cell["math_ids"] = [m["id"] for m in inside if "{{" + m["id"] + "}}" in ph]
            for cell in cells:  # letters no font table explains: shown from the page
                if _PUA_RE.search(cell.get("ph") or cell["text"]):
                    cell["math"] = True
            if not any(c["text"] for c in cells):
                continue
            tables.append(
                {
                    "bbox": _union([c["bbox"] for c in cells]),
                    "n_rows": n_rows,
                    "n_cols": n_cols,
                    "cells": cells,
                }
            )
    except Exception:
        pass

    return {
        "ver": EXTRACT_VER,
        "width": width,
        "height": height,
        "raw_blocks": raw_blocks + turned,
        "images": images,
        "tables": tables,
        "math_runs": math_runs,
        "tangled": sorted(tangled),
    }
