"""Finding text in the blocks of one document or of many: the same rules for both."""
from __future__ import annotations

import json
import re


def snippet(text: str, start: int, end: int, width: int = 48) -> dict:
    a = max(0, start - width)
    b = min(len(text), end + width)
    pre = ("…" if a > 0 else "") + text[a:start]
    post = text[end:b] + ("…" if b < len(text) else "")
    return {"pre": pre, "match": text[start:end], "post": post}


def readable(raw: str, block_type: str) -> str:
    """A block's text on one line: table cells side by side, formulas as a box."""
    if block_type == "table":  # markdown grid → readable cells
        raw = "\n".join(ln for ln in raw.splitlines() if not re.fullmatch(r"\s*\|?[\s:|-]+\|?\s*", ln))
        raw = re.sub(r"(\s*\|\s*)+", " · ", raw).strip(" ·")
    return re.sub(r"\{\{m\d+\}\}", "▢", re.sub(r"\s+", " ", raw))


def height_of(row) -> float:
    """How far down its page a block starts, 0 … 1."""
    try:
        return json.loads(row["bbox_json"] or "[0,0,0,0]")[1] / max(row["page_h"] or 842, 1)
    except (ValueError, IndexError, TypeError):
        return 0.0


def hits(row, pat: re.Pattern):
    """Every place in a block (original, then translation) where ``pat`` matches."""
    y = round(height_of(row), 4)
    for field, raw in (("src", row["text"]), ("tgt", row["translation"])):
        if not raw:
            continue
        text = readable(raw, row["type"])
        for m in pat.finditer(text):
            yield {"block_id": row["id"], "page_no": row["page_no"], "field": field, "type": row["type"], "y": y,
                   **snippet(text, m.start(), m.end())}


def library_rows(db, words: list[str], course_id: int | None, any_word: bool = False, limit: int = 4000) -> list:
    """Blocks of a course (None: of every document) that contain all / any of the words."""
    joint = " OR " if any_word else " AND "
    cond = joint.join("(instr(lower(b.text), ?) > 0 OR instr(lower(COALESCE(t.text, '')), ?) > 0)" for _ in words)
    args: list = [w for w in words for _ in (0, 1)]
    where = "b.type NOT IN ('image')" + (f" AND ({cond})" if words else "")
    if course_id is not None:
        where += " AND d.course_id=?"
        args.append(course_id)
    return db.execute(
        "SELECT b.id, b.doc_id, b.page_no, b.order_idx, b.type, b.text, b.bbox_json, p.height AS page_h,"
        " t.text AS translation, d.title, d.week FROM blocks b JOIN pages p ON p.id=b.page_id"
        " JOIN documents d ON d.id=b.doc_id LEFT JOIN translations t ON t.block_id=b.id AND t.lang=d.target_lang"
        f" WHERE {where} ORDER BY (d.week IS NULL), d.week, d.title, d.id, b.page_no, b.order_idx LIMIT ?",
        (*args, limit),
    ).fetchall()


def search_library(db, q: str, course_id: int | None, per_doc: int = 6) -> dict:
    """The phrase in every document; when nobody uses the phrase, blocks with all of its words."""
    q = re.sub(r"\s+", " ", q or "").strip()
    if not q:
        return {"q": q, "how": "phrase", "total": 0, "docs": []}
    words = q.lower().split()
    how = "phrase"
    docs: dict[int, dict] = {}

    listed: set = set()

    def put(row, hit) -> None:
        d = docs.setdefault(row["doc_id"], {"doc_id": row["doc_id"], "title": row["title"], "week": row["week"],
                                            "total": 0, "pages": [], "hits": []})
        d["total"] += 1
        if hit["page_no"] and hit["page_no"] not in d["pages"]:
            d["pages"].append(hit["page_no"])
        # a word used three times in one paragraph is one place to go to
        place = (hit["block_id"], hit["field"], hit["page_no"], hit["pre"] if hit["block_id"] is None else "")
        if len(d["hits"]) < per_doc and place not in listed:
            listed.add(place)
            d["hits"].append(hit)

    rows = library_rows(db, words, course_id)
    pat = re.compile(r"\s".join(re.escape(w) for w in q.split(" ")), re.I)
    for r in rows:
        for h in hits(r, pat):
            put(r, h)
    if not docs and len(words) > 1:
        how = "words"
        pat = re.compile("|".join(re.escape(w) for w in sorted(words, key=len, reverse=True)), re.I)
        for r in rows:
            for h in hits(r, pat):
                put(r, h)
                break  # once per block: the words are scattered over it
    # what the reader wrote
    own = ("SELECT n.doc_id, n.page_no, n.content AS text, d.title, d.week FROM notes n JOIN documents d ON d.id=n.doc_id"
           " WHERE instr(lower(n.content), ?) > 0 {c}"
           " UNION ALL SELECT h.doc_id, h.page_no, h.note, d.title, d.week FROM highlights h JOIN documents d ON d.id=h.doc_id"
           " WHERE instr(lower(h.note), ?) > 0 {c}").format(c="AND d.course_id=?" if course_id is not None else "")
    one = [q.lower()] + ([course_id] if course_id is not None else [])
    for r in db.execute(own, one * 2):
        text = re.sub(r"\s+", " ", r["text"])
        i = text.lower().find(q.lower())
        if i >= 0:
            put(r, {"block_id": None, "page_no": r["page_no"], "field": "note", "type": "note", "y": 0,
                    **snippet(text, i, i + len(q))})
    out = sorted(docs.values(), key=lambda d: (d["week"] is None, d["week"] or 0, d["title"]))
    return {"q": q, "how": how, "total": sum(d["total"] for d in out), "docs": out}
