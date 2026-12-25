"""What counts as a paragraph, a table and a formula on a page. All pages are made up here."""
from __future__ import annotations

import re
import sys
from pathlib import Path

import pymupdf as fitz

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.extract import _fix_bullets, extract_page  # noqa: E402
from app.services.structure import build_blocks  # noqa: E402


def page_with(items, rules=(), boxes=()):
    """items: (x, y, text[, font, size]); rules: (x0, y0, x1, y1)."""
    d = fitz.open()
    p = d.new_page(width=595, height=842)
    for it in items:
        x, y, text, font, size = (*it, *("helv", 11)[len(it) - 3:])
        p.insert_text((x, y), text, fontname=font, fontsize=size)
    for r in rules:
        p.draw_line(r[:2], r[2:], width=0.7)
    for b in boxes:
        p.draw_rect(fitz.Rect(b), width=0.7)
    return fitz.open("pdf", d.tobytes())[0]


def read(*args, **kw):
    payload = extract_page(page_with(*args, **kw))
    assert (payload["width"], payload["height"]) == (595, 842)
    return payload, build_blocks(payload, 1)


def grid(block):
    rows: dict[int, dict[int, str]] = {}
    for c in block["meta"]["cells"]:
        rows.setdefault(c["row"], {})[c["col"]] = c.get("ph") or c["text"]
    return [[r.get(k, "") for k in range(max(r) + 1)] for _, r in sorted(rows.items())]


def test_space_between_paragraphs_separates_them():
    _, b = read([
        (72, 100, "The first paragraph of this made-up sheet is long enough to be broken into two"),
        (72, 114, "lines, and it ends here with a full stop."),
        (72, 136, "The second paragraph starts after a little space, as Word sets it by default, and"),
        (72, 150, "it is also two lines long."),
        (72, 172, "The third one is short."),
    ])
    assert [x["text"].split("\n")[0][:12] for x in b] == ["The first pa", "The second p", "The third on"]
    assert b[0]["text"].endswith("full stop.") and len(b) == 3


def test_a_line_that_was_ended_on_purpose_ends_its_paragraph():
    _, b = read([
        (72, 100, "To plant the hedge we put the two rows of holes next to each other just as we did it"),
        (72, 114, "in the last year."),
        (72, 128, "Therefore the gates are at the two places where the rows meet, on the left and on the"),
        (72, 142, "right of the house."),
    ])
    assert len(b) == 2 and b[1]["text"].startswith("Therefore")
    # wrapped text with a ragged edge is left alone, also where a sentence ends at the margin
    _, b = read([
        (72, 100, "This sentence was simply wrapped by the program that wrote the page. Afterwards"),
        (72, 114, "comes the next line, which ends a sentence quite close to the right margin."),
        (72, 128, "Consequently nothing is cut between these two lines although one starts anew."),
    ])
    assert len(b) == 1


def test_table_with_rules_above_and_below_only():
    rules = [(100, 100, 480, 100), (100, 146, 480, 146), (100, 250, 480, 250), (222, 122, 330, 122), (342, 122, 470, 122)]
    payload, b = read([
        (104, 126, "Filter"), (260, 115, "Score"), (380, 115, "Cost of use"),
        (230, 138, "Set A"), (290, 138, "Set B"), (350, 138, "Set A"), (420, 138, "Set B"),
        (104, 162, "Plain"), (230, 162, "12.5"),
        (104, 176, "Deep, long"), (290, 176, "13.1"), (420, 176, "7"),
        (104, 190, "short-term"), (230, 190, "14.0"), (290, 190, "14.2"), (350, 190, "8"), (420, 190, "9"),
        (104, 204, "Mixed"), (230, 204, "15.0"), (290, 204, "15.5"), (380, 204, "both 10"),
        (104, 218, "Last"), (230, 218, "16.0"), (290, 218, "16.5"), (380, 218, "both 11"),
    ], rules)
    assert len(payload["tables"]) == 1
    g = grid(next(x for x in b if x["type"] == "table"))
    assert g[0][0] == "Filter" and g[0][1] == "Score" and g[0][3] == "Cost of use"
    assert g[1] == ["", "Set A", "Set B", "Set A", "Set B"]
    assert g[2] == ["Plain", "12.5", "", "", ""]
    assert g[4] == ["short-term", "14.0", "14.2", "8", "9"]
    assert g[5][:4] == ["Mixed", "15.0", "15.5", "both 10"]
    spans = {(c["row"], c["col"]): c.get("colspan", 1) for c in payload["tables"][0]["cells"]}
    assert spans[(0, 1)] == 2 and spans[(0, 3)] == 2 and spans[(5, 3)] == 2


def test_wrapped_entries_of_an_open_table_stay_one_row():
    rules = [(90, 100, 500, 100), (90, 120, 500, 120), (90, 200, 500, 200)]
    _, b = read([
        (94, 114, "Part"), (180, 114, "Role"), (320, 114, "Remarks"),
        (94, 134, "Gate"), (180, 134, "Opens to the garden and"), (320, 134, "Needs some oil after each"),
        (180, 147, "closes by itself"), (320, 147, "winter."),
        (94, 160, "Fence"), (180, 160, "Stays in place"), (320, 160, "Nothing to check here."),
    ], rules)
    g = grid(next(x for x in b if x["type"] == "table"))
    assert g[1] == ["Gate", "Opens to the garden and closes by itself", "Needs some oil after each winter."]
    assert g[2][0] == "Fence" and len(g) == 3


def test_rules_under_every_row_keep_wrapped_entries_together():
    rules = [(70, y, 490, y) for y in (100, 122, 158, 194, 230)]
    lines = [(74, 116, "Garden"), (160, 116, "Trees")]
    for y, a, b, t in ((137, "North", "side", "Old oaks, 12 rows"), (173, "South", "side", "Apples and pears"), (209, "East", "side", "Birches, still small")):
        lines += [(74, y, a), (74, y + 14, b), (160, y + 7, t)]
    _, b = read(lines, rules)
    assert grid(next(x for x in b if x["type"] == "table")) == [
        ["Garden", "Trees"], ["North side", "Old oaks, 12 rows"], ["South side", "Apples and pears"], ["East side", "Birches, still small"]]


def test_prose_and_listings_between_rules_are_no_tables():
    text = "The two columns of prose that stand here"
    payload, _ = read(
        [(x, y, text, "helv", 9) for y in range(120, 260, 14) for x in (80, 310)] + [(80, 112, "Left head"), (310, 112, "Right head")],
        [(78, 100, 500, 100), (78, 114, 500, 114), (78, 270, 500, 270)])
    assert payload["tables"] == []
    payload, _ = read(
        [(80, 112, "Listing 1"), (200, 112, "a made-up routine")]
        + [(80, 130 + 14 * i, f"{i + 1}:") for i in range(5)] + [(110, 130 + 14 * i, "read the sensor") for i in range(5)],
        [(78, 100, 500, 100), (78, 117, 500, 117), (78, 200, 500, 200)])
    assert payload["tables"] == []


def test_bars_of_fractions_are_not_the_rules_of_a_table():
    payload, b = read(
        [(100, 110, "Hence the speed is"), (240, 104, "a + b", "tiit"), (240, 119, "c + d", "tiit"),
         (100, 150, "and the time becomes"), (240, 144, "p + q", "tiit"), (240, 159, "r + s", "tiit"),
         (300, 110, "for all of them."), (300, 150, "in the same way.")],
        [(238, 107, 272, 107), (238, 147, 272, 147)])
    assert payload["tables"] == []
    assert any("Hence the speed is" in x["text"] for x in b)


def test_a_sheet_framed_by_a_table_is_read_as_text():
    lines = ["Water the young trees in the morning.", "Then sweep the path.", "The rest is", "done as before.", "Check it."]
    items = [(60, 116, "1."), (60, 206, "2.")]
    items += [(100, 116 + 15 * i, t) for i, t in enumerate(lines)] + [(100, 206 + 15 * i, t) for i, t in enumerate(lines)]
    payload, b = read(items, boxes=[(55, 100, 95, 190), (95, 100, 540, 190), (55, 190, 95, 280), (95, 190, 540, 280)])
    assert payload["tables"] == []
    texts = [x["text"] for x in b]
    assert "1." in texts and "2." in texts and texts.count("Then sweep the path.") == 2
    assert texts.count("The rest is\ndone as before.") == 2  # one sentence on two lines
    # a real table of the same size stays one
    payload, _ = read(
        [(60, 116, "Tree"), (300, 116, "Use"), (60, 146, "Oak"), (300, 146, "Beams that carry a heavy roof"), (60, 176, "Pine"), (300, 176, "Boxes")],
        boxes=[(x, y, x2, y + 30) for y in (100, 130, 160) for x, x2 in ((55, 295), (295, 540))])
    assert [(t["n_rows"], t["n_cols"]) for t in payload["tables"]] == [(3, 2)]


def test_text_up_the_margin_is_one_picture():
    d = fitz.open()
    p = d.new_page()
    p.insert_text((40, 400), "demo:2601.00001v2 3 Jan 2026", fontsize=14, rotate=90)
    for i in range(4):
        p.insert_text((200 + 12 * i, 300), f"word{i}", fontsize=9, rotate=90)
    p.insert_text((100, 500), "The text of the page runs from left to right as usual.", fontsize=11)
    b = build_blocks(extract_page(fitz.open("pdf", d.tobytes())[0]), 1)
    assert sorted(x["type"] for x in b) == ["formula", "formula", "paragraph"]


def test_text_printed_twice_is_read_once():
    _, b = read([(72, 100, "Made-up talk about gardens", "helv", 20), (72.4, 100.3, "Made-up talk about gardens", "helv", 20),
                 (72, 140, "Some text below the title.")])
    assert [x["text"] for x in b] == ["Made-up talk about gardens", "Some text below the title."]


def equation(x, y, size=16):
    """"r = 3 x i + k" the way Word's old equation editor sets it: each sign by itself."""
    out = []
    for ch, font, w in (("r", "tibo", 9), ("=", "symb", 13), ("3", "tiro", 9), ("x", "tiit", 9), ("i", "tibo", 8), ("+", "symb", 13), ("k", "tibo", 9)):
        out.append((x, y, ch, font, size))
        x += w
    return out


def test_equation_editor_formulas_are_whole():
    _, b = read([
        (72, 100, "The path of the made-up kite is"), *equation(240, 100), (316, 100, "as long as the wind blows"),
        (72, 124, "while the second one is at"), *equation(206, 124), (282, 124, "until the evening."),
    ])
    ph = "\n".join(x["meta"].get("ph") or x["text"] for x in b)
    ph = re.sub(r"\{\{m\d+\}\}", "#", ph)
    assert [re.sub(r"\s+", " ", ln).strip() for ln in ph.split("\n")] == [
        "The path of the made-up kite is # as long as the wind blows",
        "while the second one is at # until the evening."]


def test_symbol_and_wingdings_keep_different_things_in_the_same_place():
    assert _fix_bullets("\uf071", "Wingdings-Regular") == "❑"
    assert _fix_bullets("\uf071", "SymbolMT") == "\uf071"  # theta: part of a formula
    assert _fix_bullets("\uf0b7", "SymbolMT") == "•"


def test_raised_letters_in_the_text_font_make_a_formula():
    _, b = read([(72, 100, "The matrix"), (130, 100, "U"), (138, 96, "T", "helv", 7), (143, 100, "U"), (156, 100, "is the identity for all of these.")])
    ph = b[0]["meta"].get("ph") or ""
    assert len(b) == 1 and ph.startswith("The matrix {{m") and "is the identity" in ph


def test_a_slide_with_a_background_picture_has_every_block_once():
    d = fitz.open()
    p = d.new_page(width=960, height=540)
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 96, 54), False)
    pix.clear_with(230)
    p.insert_image(p.rect, pixmap=pix)
    p.insert_image(fitz.Rect(600, 0, 960, 540), pixmap=pix)
    p.insert_text((40, 200), "Made-up gardens and their", fontsize=48)
    p.insert_text((40, 255), "fences", fontsize=48)
    p.insert_text((40, 315), "Demo Lecturer", fontsize=20)
    p.insert_text((40, 363), "Part 3: hedges", fontsize=20)
    b = build_blocks(extract_page(fitz.open("pdf", d.tobytes())[0]), 1)
    texts = [x["text"] for x in b if x["type"] != "image"]
    assert len(texts) == len(set(texts)) == 3, texts
    assert [x["type"] for x in b[:1]] == ["image"]


def test_the_grid_of_a_chart_is_no_table():
    payload, b = read([(110, 95, "Height"), (300, 320, "Distance walked")],
                      [(100, y, 500, y) for y in range(100, 301, 40)] + [(x, 100, x, 300) for x in range(100, 501, 80)])
    assert payload["tables"] == [] and "Distance walked" in [x["text"] for x in b]
    # an empty form is one
    payload, _ = read([(104, 120, "Name"), (184, 120, "Mark"), (264, 120, "Date"), (344, 120, "Room"), (424, 120, "Notes")],
                      [(100, y, 500, y) for y in range(100, 301, 40)] + [(x, 100, x, 300) for x in range(100, 501, 80)])
    assert [(t["n_rows"], t["n_cols"]) for t in payload["tables"]] == [(5, 5)]


def test_a_line_down_a_wide_table_does_not_make_its_columns():
    """Variations of a model: a line behind the first column, one before the results, thirteen columns."""
    xs = [130, 165, 200, 235, 270, 305, 360, 395, 430]
    rows = [["1", "512", "8", "64", "0.1", "0.2", "4.92", "25.8", "65"], ["2", "256", "4", "32", "0.1", "0.2", "5.10", "24.9", "60"],
            ["4", "128", "2", "16", "0.1", "0.2", "5.29", "24.1", "58"], ["6", "64", "1", "8", "0.1", "0.2", "5.47", "23.0", "51"]]
    items = [(x, 112, h) for x, h in zip(xs, "NMhkpqPBS")] + [(82, 132, "base"), (82, 158, "(A)")]
    items += [(x, y, t) for y, r in zip((132, 152, 164, 176), rows) for x, t in zip(xs, r)]
    payload, _ = read(items, [(78, y, 470, y) for y in (100, 118, 138, 184)] + [(120, 100, 120, 184), (350, 100, 350, 184)])
    t, = payload["tables"]
    assert t["n_cols"] == 10 and t["n_rows"] == 5
    assert [c["text"] for c in t["cells"] if c["row"] == 2][1:4] == ["2", "256", "4"]
    assert [c["text"] for c in t["cells"] if c["col"] == 0 and c["text"]] == ["base", "(A)"]


def test_the_picture_of_a_formula_stays_out_of_the_next_line():
    payload, _ = read([(72, 100, "The matrix"), (130, 100, "U", "heit"), (138, 96, "T", "heit", 7), (143, 100, "U", "heit"),
                       (156, 100, "is the identity for all of these."),
                       (72, 111.5, "dddd bbbb kkkk llll hhhh dddd bbbb kkkk llll hhhh dddd bbbb kkkk")])
    run, = payload["math_runs"]
    assert run["bbox"][3] < 111.5 - 0.72 * 11  # above the tops of the letters below
    assert run["bbox"][1] < 96 - 0.7 * 7 and run["bbox"][3] > 100


def test_numbered_headings_are_headings_and_large_lists_are_lists():
    body = "Some text of the usual size that says a little more about the garden and its fences."
    _, b = read([(80, 100, "1. The garden", "helv", 16), (72, 122, body), (72, 136, body), (80, 170, "2. The fences", "helv", 16), (72, 192, body), (72, 206, body)])
    assert [x["type"] for x in b] == ["heading", "paragraph", "heading", "paragraph"]
    _, b = read([(80, 100, "1. Oaks", "helv", 20), (80, 128, "2. Pines", "helv", 20), (80, 156, "3. Birches", "helv", 20),
                 (72, 300, body), (72, 314, body), (72, 328, body)])
    assert {x["type"] for x in b if x["text"][0].isdigit()} == {"list"}


def test_an_entry_with_its_text_set_in_ends_where_the_next_label_stands():
    _, b = read([
        (72, 100, "Garden A   runs from the gate to the old pear tree with hedges on both sides of it. Mark the"),
        (150, 114, "turning point of the path and say which hedge is the taller one"),
        (150, 128, "there and why (Fig. 1)."),
        (72, 142, "Garden B   has no hedge at all (Fig. 1)."),
    ])
    assert [x["text"].split("  ")[0] for x in b][-1] == "Garden B"
    assert not any("Garden B" in x["text"] and "turning" in x["text"] for x in b)


def test_the_end_of_a_sentence_in_a_listing_font_is_no_listing():
    items = [
        (72, 100, "The lamp blinks once for every plant that has been watered and for no other. Do not send"),
        (72, 114, "10010 11001", "cour", 11), (152, 114, "or", "helv", 11), (166, 114, "11011.", "cour", 11),
        (72, 160, "Then call the gardener:"),
        (72, 180, "water(bed, 3)", "cour", 11),
    ]
    _, b = read(items)
    assert [x["type"] for x in b] == ["paragraph", "paragraph", "code"]
    assert b[0]["text"].replace("\n", " ").endswith("Do not send 10010 11001 or 11011.")


def test_points_at_the_right_margin_stay_there():
    _, b = read([
        (72, 90, "Exercise 1 - The hedge", "helv", 16), (452, 90, "[25 points]", "helv", 16),
        (72, 120, "This exercise is about the hedge between the two gardens and nothing else in the world."),
        (72, 134, "All that you need for it is in the table of the hedges on the page before this one here."),
    ])
    by = {x["text"].split()[0]: x["style"].get("align") for x in b}
    assert by["[25"] == "right" and by["Exercise"] is None and by["This"] is None


def test_lines_set_in_together_are_not_centred_by_chance():
    _, b = read([
        (72, 100, "2.1.  The hedge is cut twice in a year and every cut is written down in the book of the garden"),
        (108, 114, "with its date."),
        (108, 150, "The cuttings may be left where they fall, the birds like them there."),
        (108, 190, "Nobody walks on the grass while it is wet."),
        (72, 230, "The next part of this sheet is about the roses and it has a long line that ends at the margin"),
    ])
    assert not any(x["style"].get("align") for x in b)


def test_cells_know_their_font_and_the_line_they_stand_on():
    rows = [("Bed", "Size"), ("Hedge", "12 m"), ("Roses", "4 m")]
    _, b = read([(80 + 200 * c, 118 + 27 * r, t, "tiro", 11) for r, row in enumerate(rows) for c, t in enumerate(row)],
                [(72, 100 + 27 * r, 472, 100 + 27 * r) for r in range(4)] + [(x, 100, x, 181) for x in (72, 272, 472)])
    cells = [x for x in b if x["type"] == "table"][0]["meta"]["cells"]
    assert len(cells) == 6 and all("Times" in c["font"] and abs(c["base"] - 18) < 0.6 for c in cells)


def _ruled(rows: list[list[list[str]]], xs: list[int], y: int = 100, pitch: int = 12) -> tuple[list, list]:
    """Cells of several lines each, with rules around the rows and down the columns."""
    items, lines, top = [], [(xs[0], y, xs[-1], y)], y
    for row in rows:
        deep = max(len(c) for c in row)
        for x, cell in zip(xs, row):
            items += [(x + 6, y + 12 + pitch * i, t) for i, t in enumerate(cell) if t]
        y += pitch * deep + 6
        lines.append((xs[0], y, xs[-1], y))
    return items, lines + [(x, top, x, y) for x in xs]


def _rows(blocks: list[dict]) -> list[list[str]]:
    cells = [x for x in blocks if x["type"] == "table"][0]["meta"]["cells"]
    out: dict[int, dict[int, str]] = {}
    for c in cells:
        out.setdefault(c["row"], {})[c["col"]] = c["text"]
    return [[r[k] for k in sorted(r)] for _, r in sorted(out.items())]


def test_records_without_rules_between_them_are_rows():
    items, lines = _ruled([[["Tree"], ["Kind"], ["Height"]],
                           [["Oak by the gate", "Elm at the pond", "Ash"], ["broad leaf", "broad leaf", "broad leaf"], ["12.5", "9.1", "14"]],
                           [["Pine"], ["needles"], ["17.0"]]], [72, 220, 340, 440])
    _, b = read(items, lines)
    assert _rows(b) == [["Tree", "Kind", "Height"], ["Oak by the gate", "broad leaf", "12.5"], ["Elm at the pond", "broad leaf", "9.1"],
                        ["Ash", "broad leaf", "14"], ["Pine", "needles", "17.0"]]
    cells = [x for x in b if x["type"] == "table"][0]["meta"]["cells"]
    assert len({round(c["bbox"][1] + c["base"]) for c in cells if c["row"] in (1, 2, 3)}) == 3  # each on its own line


def test_wrapped_text_beside_numbers_stays_one_row():
    items, lines = _ruled([[["Tree"], ["Seen"], ["Height"]],
                           [["The old oak that", "stands by the gate"], ["in May", "in June"], ["12.5", "13.0"]],
                           [["Pine"], ["in July and once", "more in August"], ["17.0"]]], [72, 220, 340, 440])
    _, b = read(items, lines)
    assert [r[0] for r in _rows(b)] == ["Tree", "The old oak that stands by the gate", "Pine"]


def test_fraction_bars_are_not_rules_of_the_table_around_them():
    items, lines = [], []
    tops = [90, 230, 370, 510]
    for n, y in enumerate(tops[:-1]):
        items.append((80, y + 20, f"{n + 1}."))
        items.append((116, y + 20, "First find where the two paths of the garden meet each other."))
        for k in range(3):
            base = y + 50 + 28 * k
            items += [(130, base, "s = "), (152, base - 6, f"{k + 3}"), (152, base + 8, f"{k + 7}"), (170, base, "+"), (184, base - 6, "5"),
                      (184, base + 8, "12")]
            lines += [(150, base - 3, 162, base - 3), (182, base - 3, 198, base - 3)]
    frame = [(72, y, 520, y) for y in tops] + [(x, tops[0], x, tops[-1]) for x in (72, 108, 520)]
    page = page_with(items, lines + frame)
    from app.services import extract
    cells = extract._grid_without_bars([72, 90, 520, 510], extract._page_rules(page))
    assert cells and cells[:2] == (3, 2) and len(cells[2]) == 6
    _, b = read(items, lines + frame)
    said = [x["text"] for x in b if x["type"] in ("paragraph", "list")]
    assert sum("First find where the two paths of the garden meet each other." in t for t in said) == 3
    assert not any(x["type"] == "table" for x in b)
    # a table without fractions is none of its business
    assert extract._grid_without_bars([72, 90, 520, 510], extract._page_rules(page_with(items, frame))) is None


def test_a_formula_is_shown_once():
    from app.services.structure import _each_formula_once
    f = lambda ph, kind="formula": {"type": kind, "ph": ph}  # noqa: E731
    items = [f("{{m1}}\n{{m2}}"), f("{{m2}}"), f("{{m3}}"), f("{{m3}}"), f("so {{m3}} is", "paragraph"), f(None), f("{{m4}}")]
    assert [x["ph"] for x in _each_formula_once(items)] == ["{{m1}}\n{{m2}}", "{{m3}}", "so {{m3}} is", None, "{{m4}}"]
