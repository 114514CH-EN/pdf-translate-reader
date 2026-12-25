"""Write tests/data/garden-plan.pdf: a made-up plan of ten pages — a ruled table, headings with
points at the right margin, and enough short paragraphs to keep a translation busy for a while
(tools/e2e/jobs.js). Run: python tests/make_garden_fixture.py"""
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
