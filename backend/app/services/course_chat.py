"""Questions about a whole course: which handouts say something about it, and what they say.

Two calls of the assistant's model. The first turns the question into search words (the handouts
are usually in English, the question is not); the words are then looked up in every document, so
"which lectures mention X" is counted and not guessed. The second call writes the answer from
the passages found, citing them as [2 p5]: page 5 of document number 2.
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from typing import AsyncIterator

from ..db import get_db
from .assistant import _tokens, assistant_settings
from .courses import natural
from .llm_client import chat_completion, chat_completion_stream
from .prompts import TARGET_NAMES
from .review import flat, term_re
from .settings_store import load_settings
from .texjson import loads
from .textsearch import library_rows

MAX_WORDS = 10


def course_docs(db, course_id: int | None) -> list[dict]:
    rows = db.execute("SELECT id, title, week, summary_md FROM documents" + (" WHERE course_id=?" if course_id is not None else ""),
                      (course_id,) if course_id is not None else ()).fetchall()
    out = sorted((dict(r) for r in rows), key=lambda d: (d["week"] is None, d["week"] or 0, natural(d["title"])))
    for i, d in enumerate(out):
        d["n"] = i + 1
    return out


def _from_glossary(db, question: str) -> list[str]:
    """Source terms whose translation (or themselves) the question mentions."""
    low = question.lower()
    out = []
    for g in db.execute("SELECT DISTINCT src_term, tgt_term FROM glossary WHERE status!='rejected' AND src_term!='' AND tgt_term!=''"):
        if (len(g["tgt_term"]) >= 2 and g["tgt_term"].lower() in low) or (len(g["src_term"]) >= 3 and term_re(g["src_term"]).search(question)):
            out.append(g["src_term"])
    return sorted(set(out), key=len, reverse=True)[:6]


async def search_words(cfg: dict, question: str, history: list[dict], given: list[str]) -> list[str]:
    """What to look for: technical terms in the language of the handouts and in the reader's."""
    recent = "\n".join(f"{h['role']}: {h['content'][:300]}" for h in history[-4:])
    messages = [
        {"role": "system", "content": (
            "Turn a student's question about their course handouts into search terms. The handouts may be in English "
            "even when the question is not. Reply with STRICT JSON: {\"words\": [\"…\"]}: up to 8 technical terms or short "
            "phrases as they would be printed in a handout, English first, then the question's own language; include common "
            "synonyms and abbreviations; no question words, no general words like 'lecture' or 'concept'.")},
        {"role": "user", "content": (f"Earlier in the conversation:\n{recent}\n\n" if recent else "") + f"Question: {question}"},
    ]
    try:
        data = loads(await chat_completion({**cfg, "_thinking": "off"}, messages, temperature=0.1, max_tokens=300, attempts=1))
        words = data.get("words") if isinstance(data, dict) else data
        words = [flat(w)[:60] for w in words or [] if isinstance(w, str) and flat(w)]
    except Exception:  # noqa: BLE001 — without them the question itself is searched for
        words = []
    out: list[str] = []
    for w in [*given, *words]:
        if w.lower() not in (x.lower() for x in out):
            out.append(w)
    return out[:MAX_WORDS]


def find(db, course_id: int | None, docs: list[dict], words: list[str], question: str, budget: int) -> dict:
    """{where: [(word, [(n, pages, times)])], passages: [str], pages: {n: [pages]}}"""
    by_id = {d["id"]: d for d in docs}
    keys = [w.lower() for w in words] or [t for t in _tokens(question) if len(t) > 1][:12]
    if not keys:
        return {"where": [], "passages": [], "pages": {}}
    # the longest word of a phrase narrows the rows down, the pattern decides
    probe = sorted({max(k.split(), key=len) for k in keys})
    rows = [r for r in library_rows(db, probe, course_id, any_word=True, limit=20000) if r["doc_id"] in by_id]
    pats = [(w, term_re(w)) for w in (words or keys)]
    where: dict[str, dict[int, Counter]] = {}
    scored = []
    seen_in: Counter = Counter()
    found = []
    for r in rows:
        text = flat(r["text"]) + " " + flat(r["translation"])
        got = {}
        for w, rx in pats:
            k = len(rx.findall(text))
            if k:
                got[w] = k
                where.setdefault(w, {}).setdefault(by_id[r["doc_id"]]["n"], Counter())[r["page_no"]] += k
        if got:
            seen_in.update(got.keys())
            found.append((r, got, len(text)))
    total = max(len(rows), 1)
    for r, got, size in found:
        s = sum(math.log(1 + total / seen_in[w]) * (k * 2.2) / (k + 1.2 * (0.4 + 0.6 * size / 500)) for w, k in got.items())
        if r["type"] == "heading":
            s *= 1.3
        scored.append((s, r))
    scored.sort(key=lambda x: -x[0])
    taken: Counter = Counter()
    chosen, later = [], []
    for _, r in scored:  # no single handout may crowd out the others
        (chosen if taken[r["doc_id"]] < 4 else later).append(r)
        taken[r["doc_id"]] += 1
    passages, pages = [], {}
    for r in [*chosen, *later][:40]:
        d = by_id[r["doc_id"]]
        line = f"[{d['n']} p{r['page_no']}] {flat(r['text'])[:600]}"
        if flat(r["translation"]):
            line += f"\n   (译: {flat(r['translation'])[:300]})"
        if budget - len(line) < 0:
            break
        budget -= len(line)
        passages.append(line)
        p = pages.setdefault(d["n"], [])
        if r["page_no"] not in p:
            p.append(r["page_no"])
    table = [(w, [(n, sorted(c), sum(c.values())) for n, c in sorted(where[w].items())]) for w, _ in pats if w in where]
    return {"where": table, "passages": passages, "pages": pages}


async def stream_answer(course_id: int | None, message: str) -> AsyncIterator[str | dict]:
    cfg = assistant_settings(None)
    lang = TARGET_NAMES.get(cfg["target_lang"] or load_settings().get("target_lang") or "zh", "Simplified Chinese")
    with get_db() as db:
        docs = course_docs(db, course_id)
        if not docs:
            raise ValueError("这门课里还没有文档")
        course = db.execute("SELECT name FROM courses WHERE id=?", (course_id,)).fetchone() if course_id is not None else None
        history = [dict(r) for r in db.execute(
            "SELECT role, content FROM course_messages WHERE course_id IS ? ORDER BY id DESC LIMIT 6", (course_id,))][::-1]
        given = _from_glossary(db, message)
    words = await search_words(cfg, message, history, given)
    yield {"words": words}
    with get_db() as db:
        got = find(db, course_id, docs, words, message, cfg["context_chars"])
    sources = [{"n": d["n"], "doc_id": d["id"], "title": d["title"], "week": d["week"], "pages": sorted(got["pages"].get(d["n"], []))}
               for d in docs]
    yield {"sources": sources}

    listing = "\n".join(f"[{d['n']}] {d['title']}" + (f" (week {d['week']})" if d["week"] else "") for d in docs[:120])
    counts = "\n".join(
        f"- {w}: " + "; ".join(f"[{n}] pages {', '.join(map(str, pages[:14]))}{'…' if len(pages) > 14 else ''} ({k}×)" for n, pages, k in where)
        for w, where in got["where"]) or "(none of the search terms occurs)"
    messages = [
        {"role": "system", "content": (
            f"You are a study assistant for the course {course['name']!r}. " if course else
            "You are a study assistant for a student's library of course handouts. ") + (
            f"Always reply in {lang} unless the user clearly writes in another language. The documents are numbered. "
            "Cite every statement taken from them as [n pM] — document n, page M — exactly in that form, one pair of brackets "
            "per page, e.g. [2 p5][3 p1]. For 'where does it appear' questions use the occurrence table, which is complete, "
            "and say in a few words what each document does with it (first definition, use, exercise). "
            "If the passages do not answer the question, say so in one line and mark general knowledge as such. "
            "Concise Markdown; math in LaTeX ($…$, $$…$$). Never invent documents or pages.")},
        *({"role": h["role"], "content": h["content"][:1800]} for h in history),
        {"role": "user", "content": (
            f"Documents:\n{listing}\n\nWhere the search terms occur (complete):\n{counts}\n\n"
            "Passages:\n" + ("\n".join(got["passages"]) or "(none)") + f"\n\nQuestion: {message}")},
    ]
    chunks: list[str] = []
    try:
        async for c in chat_completion_stream(
            cfg, messages, temperature=cfg["temperature"], max_tokens=cfg["max_tokens"] * (4 if cfg["_thinking"] != "off" else 1)
        ):
            if isinstance(c, dict):
                yield c
                continue
            chunks.append(c)
            yield c
    finally:
        answer = "".join(chunks)
        if answer.strip():
            used = {int(n) for n in re.findall(r"\[(\d+)\s*p\d+", answer)}
            meta = json.dumps({"sources": [s for s in sources if s["n"] in used], "words": words}, ensure_ascii=False)
            with get_db() as db:
                db.execute("INSERT INTO course_messages (course_id, role, content) VALUES (?, 'user', ?)", (course_id, message))
                db.execute("INSERT INTO course_messages (course_id, role, content, meta_json) VALUES (?, 'assistant', ?, ?)",
                           (course_id, answer, meta))
