"""复习: cards made from what was read — terms, highlights, formulas, questions — brought back
just before they would be forgotten.

Terms and highlights need no work from the reader: a few of them join each day, from the
documents read lately. Their text is not copied, the card points at the glossary or highlight
row, so an edit there shows here and a deleted one is gone here too. Formula cards and questions
carry their own content (services/study.py writes them with the assistant's model).
"""
from __future__ import annotations

import json
import random
import re
import zlib
from datetime import date, timedelta

from ..db import get_db
from . import srs
from .glossary_scope import FOR_DOC, RANK
from .sentence_split import auto_align, sentence_units

KINDS = ("term", "highlight", "formula", "quiz")
DEFAULTS = {"per_day": 20, "new_per_day": 6}
RECENT_DAYS = 21  # new terms and highlights come from documents opened this lately
RECENT_DOCS = 8


# ------------------------------------------------------------------ small things
def day_of(v: str | None) -> str:
    """The reader's own date when it is a plausible one (their clock, not the server's)."""
    today = date.today()
    try:
        d = date.fromisoformat(str(v))
    except ValueError:
        return today.isoformat()
    return d.isoformat() if abs((d - today).days) <= 2 else today.isoformat()


def _plus(day: str, n: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def _between(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def prefs(db) -> dict:
    row = db.execute("SELECT value_json FROM settings WHERE key='review'").fetchone()
    try:
        stored = json.loads(row["value_json"]) if row else {}
    except ValueError:
        stored = {}
    return {k: int(stored.get(k, v)) for k, v in DEFAULTS.items()}


def save_prefs(db, change: dict) -> dict:
    out = prefs(db)
    if "per_day" in change:
        out["per_day"] = min(100, max(5, int(change["per_day"])))
    if "new_per_day" in change:
        out["new_per_day"] = min(30, max(0, int(change["new_per_day"])))
    db.execute(
        "INSERT INTO settings (key, value_json) VALUES ('review', ?)"
        " ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
        (json.dumps(out),),
    )
    return out


def flat(s: str | None) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


_LATIN = re.compile(r"[A-Za-z0-9]")


def term_re(term: str) -> re.Pattern:
    """A term as a whole word (plurals too), whatever the line breaks; Chinese terms anywhere."""
    body = r"[\s\-]+".join(re.escape(w) for w in re.split(r"[\s\-]+", term.strip()) if w)
    if _LATIN.search(term[:1]):
        body = r"(?<![A-Za-z0-9])" + body
    if _LATIN.search(term[-1:]):
        body += r"(?:e?s)?(?![A-Za-z0-9])"
    return re.compile(body, re.I)


# ------------------------------------------------------------------ faces of the cards
def _context(db, doc_id: int | None, term: str) -> dict | None:
    """The sentence of the document in which a term is used (running text before headings)."""
    if doc_id is None:
        return None
    rx = term_re(term)
    word = max(re.split(r"\s+", term), key=len)
    best = None
    for r in db.execute(
        "SELECT page_no, type, text FROM blocks WHERE doc_id=? AND type IN ('paragraph','list','heading')"
        " AND instr(lower(text), lower(?)) > 0 ORDER BY (type='heading'), page_no, order_idx LIMIT 12",
        (doc_id, word),
    ):
        if not rx.search(flat(r["text"])):
            continue
        for _, s in sentence_units(r["text"]) or [(0, r["text"])]:
            s = flat(s)
            m = rx.search(s)
            if not m:
                continue
            if len(s) > 260:  # a runaway sentence: the words around the term
                a = max(0, m.start() - 110)
                s = ("…" if a else "") + s[a:m.end() + 110].strip() + "…"
            here = {"text": s, "page": r["page_no"], "heading": r["type"] == "heading"}
            if 40 <= len(s) and not here["heading"]:
                return here
            best = best or here
    return best


def _term_card(db, c: dict) -> dict | None:
    g = db.execute("SELECT * FROM glossary WHERE id=?", (c["ref_id"],)).fetchone()
    if g is None or g["status"] == "rejected" or not flat(g["tgt_term"]):
        return None
    ctx = _context(db, c["doc_id"], g["src_term"])
    return {
        "ask": "这个词是什么意思？",
        "front": flat(g["src_term"]),
        "back": flat(g["tgt_term"]),
        "note": flat(g["note"]),
        "context": ctx["text"] if ctx and not ctx["heading"] else "",
        "page_no": ctx["page"] if ctx else c["page_no"],
    }


def _meaning(db, h: dict) -> str:
    """The other language's side of a highlighted passage."""
    text = flat(h["text"])
    lang = db.execute("SELECT target_lang FROM documents WHERE id=?", (h["doc_id"],)).fetchone()
    rows = db.execute(
        "SELECT b.id, b.text, t.text AS tr FROM blocks b JOIN translations t ON t.block_id=b.id AND t.lang=?"
        " WHERE b.doc_id=? AND b.page_no=? AND t.text!='' ORDER BY b.order_idx",
        ((lang["target_lang"] if lang else None) or "zh", h["doc_id"], h["page_no"]),
    ).fetchall()
    mine, other = (0, 1) if h["pane"] == "src" else (1, 0)
    out: list[str] = []
    for r in rows:
        sides = (flat(r["text"]), flat(r["tr"]))
        if "{{" in sides[1]:  # formula placeholders mean nothing outside the page
            continue
        a = sides[mine]
        if not (text[:24] in a or text[-24:] in a or (len(a) > 20 and a in text)):
            continue
        pairs = [(x["src_text"], x["tgt_text"]) for x in db.execute(
            "SELECT src_text, tgt_text FROM sentences WHERE block_id=? ORDER BY idx", (r["id"],))]
        pairs = pairs or auto_align(r["text"], r["tr"]) or [sides]
        for p in pairs:
            s = flat(p[mine])
            if s and (s in text or text in s or (len(s) > 16 and (text[:16] in s or text[-16:] in s or s[:16] in text))):
                out.append(flat(p[other]))
    return " ".join(out)[:600]


def _cloze(db, h: dict) -> dict | None:
    """The passage with one of its terms left out, when it holds one."""
    text = flat(h["text"])
    field = "src_term" if h["pane"] == "src" else "tgt_term"
    best = None
    for g in db.execute(
        f"SELECT src_term, tgt_term FROM glossary WHERE {FOR_DOC} AND status!='rejected'"
        " AND src_term!='' AND tgt_term!=''", (h["doc_id"], h["doc_id"])
    ):
        term = flat(g[field])
        if len(term) < (4 if h["pane"] == "src" else 2) or len(term) > len(text) * 0.6:
            continue
        m = term_re(term).search(text)
        if m and (best is None or len(term) > len(best[1])):
            best = (m, term, flat(g["tgt_term" if field == "src_term" else "src_term"]))
    if best is None:
        return None
    m, _, hint = best
    return {"text": text[: m.start()] + "____" + text[m.end():], "answer": m.group(0), "hint": hint}


def _highlight_card(db, c: dict) -> dict | None:
    h = db.execute("SELECT * FROM highlights WHERE id=?", (c["ref_id"],)).fetchone()
    if h is None:
        return None
    h = dict(h)
    text, note = flat(h["text"]), flat(h["note"])
    if len(text) < (12 if _LATIN.search(text) else 6):
        return None
    meaning = _meaning(db, h)
    out = {"color": h["color"], "pane": h["pane"], "page_no": h["page_no"], "context": "", "note": note}
    cloze = _cloze(db, h)
    if cloze:
        return {**out, "ask": "空着的是哪个词？", "front": cloze["text"], "hint": cloze["hint"],
                "back": cloze["answer"], "full": text, "meaning": meaning}
    if note:
        return {**out, "ask": "你在这句旁边写过什么？", "front": text, "back": note, "note": "", "meaning": meaning}
    if h["pane"] == "src" and meaning:
        return {**out, "ask": "你划过这句，它在说什么？", "front": text, "back": meaning, "meaning": ""}
    return None  # nothing that could be asked about it


def face(db, c: dict) -> dict | None:
    """What the card shows, or None when there is nothing behind it any more."""
    if c["kind"] == "term":
        body = _term_card(db, c)
    elif c["kind"] == "highlight":
        body = _highlight_card(db, c)
    else:
        try:
            body = json.loads(c["data_json"] or "null")
        except ValueError:
            body = None
        if body is not None:
            body = {**body, "page_no": c["page_no"]}
    if body is None:
        return None
    return {
        "id": c["id"], "kind": c["kind"], "state": c["state"], "doc_id": c["doc_id"],
        "doc_title": c.get("title") or "", "reps": c["reps"], "lapses": c["lapses"],
        "due_on": c["due_on"], "last_on": c["last_on"], **body,
    }


def _load(db, where: str, args: tuple = ()) -> list[dict]:
    return [dict(r) for r in db.execute(
        f"SELECT c.*, d.title FROM cards c LEFT JOIN documents d ON d.id=c.doc_id WHERE {where}", args)]


# ------------------------------------------------------------------ new cards by themselves
def _recent_docs(db) -> list[dict]:
    return [dict(r) for r in db.execute(
        "SELECT id, COALESCE(last_page, 1) AS upto FROM documents WHERE last_opened_at IS NOT NULL"
        " AND last_opened_at >= datetime('now', ?) ORDER BY last_opened_at DESC LIMIT ?",
        (f"-{RECENT_DAYS} days", RECENT_DOCS))]


def _more_highlights(db, docs: list[dict], n: int) -> int:
    made = 0
    if not docs or n <= 0:
        return 0
    marks = ",".join("?" * len(docs))
    for h in db.execute(
        f"SELECT * FROM highlights WHERE doc_id IN ({marks})"
        " AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.kind='highlight' AND c.ref_id=highlights.id)"
        " ORDER BY id DESC LIMIT 60", [d["id"] for d in docs],
    ).fetchall():
        c = {"kind": "highlight", "ref_id": h["id"], "doc_id": h["doc_id"], "page_no": h["page_no"]}
        if _highlight_card(db, c) is None:
            continue
        db.execute("INSERT OR IGNORE INTO cards (kind, ref_id, doc_id, page_no) VALUES ('highlight', ?, ?, ?)",
                   (h["id"], h["doc_id"], h["page_no"]))
        made += 1
        if made >= n:
            break
    return made


def _known_terms(db) -> set[str]:
    return {r[0] for r in db.execute(
        "SELECT lower(trim(g.src_term)) FROM cards c JOIN glossary g ON g.id=c.ref_id WHERE c.kind='term'")}


def _more_terms(db, docs: list[dict], n: int) -> int:
    """Terms of the documents read lately: those on pages already read first, approved ones first."""
    made = 0
    if n <= 0:
        return 0
    known = _known_terms(db)
    for d in docs:
        text = [(r["page_no"], flat(r["text"]).lower()) for r in db.execute(
            "SELECT page_no, text FROM blocks WHERE doc_id=? AND type NOT IN ('image','formula','code')"
            " ORDER BY page_no, order_idx", (d["id"],))]
        found = []
        for g in db.execute(
            f"SELECT * FROM glossary WHERE {FOR_DOC} AND status!='rejected'"
            f" AND trim(src_term)!='' AND trim(tgt_term)!='' ORDER BY {RANK}", (d["id"], d["id"])
        ).fetchall():
            src, tgt = flat(g["src_term"]), flat(g["tgt_term"])
            key = src.lower()
            if key in known or key == tgt.lower() or len(src) < 2:
                continue
            rx = term_re(src)
            word = max(key.split(), key=len)
            page = next((p for p, t in text if word in t and rx.search(t)), None)
            if page is None:
                continue  # a word that is not in this document would come without its sentence
            found.append((page > d["upto"], g["status"] != "approved", page, g["id"], key))
        for _, _, page, gid, key in sorted(found):
            if key in known:
                continue
            known.add(key)
            db.execute("INSERT OR IGNORE INTO cards (kind, ref_id, doc_id, page_no) VALUES ('term', ?, ?, ?)",
                       (gid, d["id"], page))
            made += 1
            if made >= n:
                return made
    return made


def _top_up(db, want: int) -> None:
    """Keep ``want`` new cards waiting: about a third highlights, the rest terms."""
    waiting = db.execute("SELECT COUNT(*) FROM cards WHERE state='new'").fetchone()[0]
    need = want - waiting
    if need <= 0:
        return
    docs = _recent_docs(db)
    if not docs:
        return
    got = _more_highlights(db, docs, max(1, need // 3))
    got += _more_terms(db, docs, need - got)
    if got < need:
        _more_highlights(db, docs, need - got)


# ------------------------------------------------------------------ today
def _faces(db, rows: list[dict], n: int) -> list[dict]:
    """The first ``n`` cards that still have something to show; the others are cleared away."""
    out = []
    for c in rows:
        if len(out) >= n:
            break
        f = face(db, c)
        if f is None:
            db.execute("DELETE FROM cards WHERE id=?", (c["id"],))
        else:
            out.append(f)
    return out


def _streak(db, day: str) -> int:
    days = {r[0] for r in db.execute("SELECT DISTINCT day FROM review_log ORDER BY day DESC LIMIT 400")}
    d = day if day in days else _plus(day, -1)
    n = 0
    while d in days:
        n += 1
        d = _plus(d, -1)
    return n


def _shuffle(cards: list[dict], day: str) -> list[dict]:
    """Kinds and documents mixed, in the same order all day (a reload must not reshuffle)."""
    return sorted(cards, key=lambda c: zlib.crc32(f"{day}:{c['id']}".encode()))


def today(db, day: str, more: int = 0) -> dict:
    p = prefs(db)
    done = db.execute("SELECT COUNT(DISTINCT card_id) FROM review_log WHERE day=?"
                      # questions done right after reading a page are not part of the day's round
                      " AND before_json NOT LIKE '%\"state\": \"kept\"%'", (day,)).fetchone()[0]
    begun = db.execute("SELECT COUNT(*) FROM cards WHERE first_on=? AND kind!='quiz'", (day,)).fetchone()[0]
    room = max(0, p["per_day"] - done) + max(0, more)
    due = _load(db, "c.state='on' AND c.due_on<=? ORDER BY (julianday(?) - julianday(c.last_on)) / MAX(c.stability, 0.1) DESC",
                (day, day))
    old = _faces(db, due, room)
    fresh_n = min(room - len(old), max(0, p["new_per_day"] - begun) + (max(0, more) if len(due) < room else 0))
    fresh: list[dict] = []
    if fresh_n > 0:
        for _ in range(3):  # a waiting card may turn out to be empty: fill up again
            _top_up(db, fresh_n)
            fresh = _faces(db, _load(
                db, "c.state='new' ORDER BY CASE c.kind WHEN 'formula' THEN 0 WHEN 'quiz' THEN 1 ELSE 2 END, c.id"), fresh_n)
            if len(fresh) >= fresh_n:
                break
    cards = _shuffle(old, day) + _shuffle(fresh, day)
    ahead = {r["due_on"]: r["n"] for r in db.execute(
        "SELECT due_on, COUNT(*) AS n FROM cards WHERE state='on' AND due_on>? AND due_on<=? GROUP BY due_on",
        (day, _plus(day, 7)))}
    return {
        "day": day,
        "cards": cards,
        "due": len(due),
        "fresh": len(fresh),
        "done": done,
        "streak": _streak(db, day),
        "ahead": [{"day": _plus(day, i), "n": ahead.get(_plus(day, i), 0)} for i in range(1, 8)],
        "learning": db.execute("SELECT COUNT(*) FROM cards WHERE state='on'").fetchone()[0],
        "prefs": p,
    }


# ------------------------------------------------------------------ answering
_KEPT = ("state", "stability", "difficulty", "reps", "lapses", "first_on", "last_on", "due_on")


def grade(db, card_id: int, g: int, day: str, rnd=random.random) -> dict | None:
    row = db.execute("SELECT * FROM cards WHERE id=?", (card_id,)).fetchone()
    if row is None:
        return None
    c = dict(row)
    before = {k: c[k] for k in _KEPT}
    if c["kind"] == "quiz" and c["state"] in ("new", "kept") and g > srs.AGAIN:
        # answered right on the first go: kept with the page, not asked every few days
        c.update(state="kept", reps=c["reps"] + 1, last_on=day, first_on=c["first_on"] or day, due_on=None)
    else:
        if c["stability"] is None:
            s, d = srs.first(g)
        else:
            s, d = srs.after(c["stability"], c["difficulty"], _between(c["last_on"], day), g)
        c.update(
            state="on", stability=round(s, 4), difficulty=round(d, 4), reps=c["reps"] + 1,
            lapses=c["lapses"] + (g == srs.AGAIN), first_on=c["first_on"] or day, last_on=day,
            due_on=_plus(day, srs.wait_days(s, g, rnd() * 2 - 1)),
        )
    db.execute(f"UPDATE cards SET {', '.join(f'{k}=?' for k in _KEPT)} WHERE id=?", (*(c[k] for k in _KEPT), card_id))
    log = db.execute("INSERT INTO review_log (card_id, day, grade, before_json) VALUES (?, ?, ?, ?)",
                     (card_id, day, g, json.dumps(before))).lastrowid
    return {"log_id": log, "state": c["state"], "due_on": c["due_on"],
            "days": _between(day, c["due_on"]) if c["due_on"] else None}


def outlook(c: dict, day: str) -> dict:
    """How long each answer would put the card off (shown on the buttons)."""
    out = {}
    for g in (srs.AGAIN, srs.HARD, srs.GOOD):
        if c["stability"] is None:
            s, _ = srs.first(g)
        else:
            s, _ = srs.after(c["stability"], c["difficulty"], _between(c["last_on"], day), g)
        out[str(g)] = srs.wait_days(s, g)
    return out


def undo(db, log_id: int) -> bool:
    row = db.execute("SELECT * FROM review_log WHERE id=?", (log_id,)).fetchone()
    if row is None or db.execute(
        "SELECT 1 FROM review_log WHERE card_id=? AND id>?", (row["card_id"], log_id)
    ).fetchone():
        return False
    before = json.loads(row["before_json"])
    db.execute(f"UPDATE cards SET {', '.join(f'{k}=?' for k in _KEPT)} WHERE id=?",
               (*(before[k] for k in _KEPT), row["card_id"]))
    db.execute("DELETE FROM review_log WHERE id=?", (log_id,))
    return True


# ------------------------------------------------------------------ terms from the pet's quiz
def _term_row(db, src: str, doc_id: int | None):
    return db.execute(
        "SELECT * FROM glossary WHERE lower(trim(src_term))=? AND status!='rejected' AND trim(tgt_term)!=''"
        " ORDER BY (doc_id IS ?) DESC, (doc_id IS NULL) DESC, id LIMIT 1", (src.strip().lower(), doc_id)
    ).fetchone()


def term_answered(db, src: str, right: bool, day: str, doc_id: int | None = None) -> bool:
    """A term asked outside the daily review (考术语). Missed: it joins, or comes back tomorrow.
    Right: counts as today's review when it was due."""
    key = src.strip().lower()
    row = db.execute(
        "SELECT c.* FROM cards c JOIN glossary g ON g.id=c.ref_id WHERE c.kind='term' AND lower(trim(g.src_term))=?"
        " ORDER BY c.id LIMIT 1", (key,)).fetchone()
    if row is not None and row["state"] == "off":
        return False
    if right:
        if row is not None and row["state"] == "on" and row["due_on"] <= day and row["last_on"] != day:
            grade(db, row["id"], srs.GOOD, day)
            return True
        return False
    if row is None:
        g = _term_row(db, src, doc_id)
        if g is None:
            return False
        cid = db.execute("INSERT INTO cards (kind, ref_id, doc_id) VALUES ('term', ?, ?)",
                         (g["id"], g["doc_id"] if g["doc_id"] is not None else doc_id)).lastrowid
    elif row["last_on"] == day:
        return True  # already asked today: once is enough
    else:
        cid = row["id"]
    grade(db, cid, srs.AGAIN, day)
    return True


def weak_terms(db) -> list[str]:
    """Terms whose last answer was wrong (考术语 asks them first)."""
    return [r[0] for r in db.execute(
        "SELECT lower(trim(g.src_term)) FROM cards c JOIN glossary g ON g.id=c.ref_id WHERE c.kind='term' AND c.state='on'"
        " AND (SELECT grade FROM review_log l WHERE l.card_id=c.id ORDER BY l.id DESC LIMIT 1)=1")]
