"""Write tests/data/garden-plan.pdf: a made-up plan of ten pages — a ruled table, headings with
points at the right margin, and enough short paragraphs to keep a translation busy for a while
(tools/e2e/jobs.js); and tests/data/garden-book.pdf, which has bookmarks of its own, like a
document exported from Word (tools/e2e/outline.js). Run: python tests/make_garden_fixture.py"""
from __future__ import annotations

from pathlib import Path

import pymupdf as fitz

OUT = Path(__file__).parent / "data" / "garden-plan.pdf"

ROWS = [("Bed", "Size"), ("North hedge", "12 m"), ("Rose bed", "4 m by 2 m"), ("Water butt", "210 litres"), ("Tool shed", "2 m by 3 m")]
BEDS = ["north hedge", "rose bed", "herb corner", "apple wall", "fern bank", "gravel path", "bean row", "tulip ring", "plum tree", "lavender edge"]
WORK = ["is dug over in the first dry week.", "gets two barrows of compost in spring.", "is watered from the butt every evening.",
        "keeps its old border of flat stones.", "is cut back when the frost has gone.", "needs a new label before the summer.",
        "is shaded by the wall until noon.", "was planted by the neighbours last year.", "shares its water with the next bed.",
        "is left alone while birds nest there."]


BOOK = Path(__file__).parent / "data" / "garden-book.pdf"
SECTIONS = [  # page, height, size, title, what stands at its right
    (1, 100, 18, "Before you start", ""), (1, 220, 15, "What you will learn", ""), (1, 340, 15, "Tools and gloves", ""),
    (1, 460, 15, "How to hand it in", ""), (1, 640, 18, "Your own bed - read this first", ""), (2, 90, 18, "The garden", ""),
    (2, 380, 15, "Bed A - Roses", ""), (3, 60, 15, "Bed B - Beans", ""), (3, 420, 15, "Bed C - Herbs", ""),
    (4, 80, 18, "Exercise 1 - Digging", "[25 points]"), (4, 500, 18, "Exercise 2 - Planting", "[25 points]"), (5, 300, 18, "The end of the year", ""),
]


def book() -> None:
    d = fitz.open()
    for _ in range(5):
        d.new_page(width=595, height=842)
    d[0].insert_text((54, 60), "THE GARDEN BOOK", fontsize=26)
    toc = []
    for n, (page, y, size, title, right) in enumerate(SECTIONS):
        p = d[page - 1]
        p.insert_text((54, y), title, fontsize=size)
        if right:
            p.insert_text((470, y), right, fontsize=size)
        for i in range(3):
            p.insert_text((54, y + 24 + 15 * i), f"Line {i + 1} of part {n + 1}: the {BEDS[(n + i) % 10]} {WORK[(n * 3 + i) % 10]}", fontsize=11)
        toc.append([1 if size == 18 else 2, f"{title}   {right}".strip(), page, {"kind": fitz.LINK_GOTO, "page": page - 1, "to": fitz.Point(52, y - 20)}])
    d.set_toc(toc)
    d.set_metadata({})
    BOOK.write_bytes(d.tobytes(deflate=True, garbage=4))
    print(BOOK, BOOK.stat().st_size)


def main() -> None:
    d = fitz.open()
    p = d.new_page(width=595, height=842)
    p.insert_text((54, 80), "Garden plan", fontsize=22)
    p.insert_text((54, 112), "Exercise 1 - The beds", fontsize=15)
    p.insert_text((468, 112), "[10 points]", fontsize=15)
    y = 150
    for i, (a, b) in enumerate(ROWS):
        p.insert_text((60, y + 27 * i + 18), a, fontsize=11, fontname="hebo" if i == 0 else "helv")
        p.insert_text((306, y + 27 * i + 18), b, fontsize=11, fontname="hebo" if i == 0 else "helv")
    for i in range(len(ROWS) + 1):
        p.draw_line((54, y + 27 * i), (541, y + 27 * i), width=0.7)
    for x in (54, 300, 541):
        p.draw_line((x, y), (x, y + 27 * len(ROWS)), width=0.7)
    for n in range(1, 10):
        p = d.new_page(width=595, height=842)
        p.insert_text((54, 70), f"Part {n} - The {BEDS[n]}", fontsize=15)
        for i in range(11):
            p.insert_text((54, 110 + 60 * i), f"In week {i + 1} of part {n} the {BEDS[(n + i) % 10]} {WORK[(n * 3 + i) % 10]}", fontsize=11)
    d.set_metadata({})
    OUT.write_bytes(d.tobytes(deflate=True, garbage=4))
    print(OUT, OUT.stat().st_size)


if __name__ == "__main__":
    main()
    book()
