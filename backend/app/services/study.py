"""What the assistant's model writes for 复习: formula cards and questions about a page.

One call each; what comes back is stored, so looking at it again costs nothing.
"""
from __future__ import annotations

import json
import random
import re

from ..db import get_db
from ..services.settings_store import load_settings
from .assistant import assistant_settings
from .llm_client import ModelReplyError, chat_completion
from .prompts import TARGET_NAMES
from .review import flat
from .texjson import loads

MAX_FORMULAS = 4


def _reader_lang(cfg: dict) -> str:
    return TARGET_NAMES.get(cfg.get("target_lang") or "zh", "Simplified Chinese")


def _s(v, n: int) -> str:
    """Text from a model: a string, trimmed (line breaks kept), never longer than ``n``."""
    return re.sub(r"[ \t]+", " ", str(v)).strip()[:n] if isinstance(v, (str, int, float)) else ""


def _tex(v) -> str:
    t = _s(v, 1200)
    t = re.sub(r"^(\$\$?|\\\[|\\\()\s*|\s*(\$\$?|\\\]|\\\))$", "", t).strip()
    return t


def page_text(doc_id: int, page_no: int, budget: int = 9000) -> str:
    lang = load_settings().get("target_lang") or "zh"
    out, used = [], 0
    with get_db() as db:
        for r in db.execute(
            "SELECT b.type, b.text, t.text AS tr FROM blocks b LEFT JOIN translations t ON t.block_id=b.id AND t.lang=?"
            " WHERE b.doc_id=? AND b.page_no=? AND b.type!='image' ORDER BY b.order_idx", (lang, doc_id, page_no)
        ):
            line = f"[{r['type']}] {flat(r['text'])[:900]}"
            tr = flat(r["tr"])
            if tr and r["type"] != "formula":
                line += f"\n   (译: {tr[:500]})"
            if used + len(line) > budget:
                break
            used += len(line)
            out.append(line)
    return "\n".join(out)


def _title(doc_id: int) -> str:
    with get_db() as db:
        row = db.execute("SELECT title FROM documents WHERE id=?", (doc_id,)).fetchone()
    return row["title"] if row else ""


# ------------------------------------------------------------------ formula cards
def clean_formula(d) -> dict | None:
    if not isinstance(d, dict):
        return None
    tex, name = _tex(d.get("tex")), _s(d.get("name"), 80)
    if not tex or not name:
        return None
    parts = []
    for p in d.get("parts") or []:
        if not isinstance(p, dict):
            continue
        sym, means = _tex(p.get("sym")), _s(p.get("means"), 300)
        if sym and means:
            parts.append({"sym": sym[:80], "name": _s(p.get("name"), 60), "means": means, "unit": _s(p.get("unit"), 40)})
    why, how = _s(d.get("why"), 700), _s(d.get("how"), 900)
    if not parts and not why:
        return None
    return {"name": name, "tex": tex, "parts": parts[:12], "why": why, "how": how,
            "when": _s(d.get("when"), 400), "slip": _s(d.get("slip"), 300)}


async def write_formula_cards(doc_id: int, page_no: int, text: str | None = None) -> list[dict]:
    """Cards for one selected formula, or for the formulas worth knowing on a whole page."""
    cfg = {**assistant_settings(doc_id, "study"), "_thinking": "off"}
    lang = _reader_lang(cfg)
    task = (
        "Write ONE card for the selected formula. The selection was copied out of a PDF: symbols, sub- and "
        "superscripts may be scrambled or lost, so restore it from the page text and your knowledge of the subject."
        if text else
        f"Write a card for each formula on this page that a student has to know for an exam, at most {MAX_FORMULAS}, "
        "the most important first. Leave out intermediate steps and plain number substitutions. "
        "Formulas copied out of a PDF may be scrambled: restore them from the context."
    )
    messages = [
        {"role": "system", "content": (
            "You write study cards about formulas for a university engineering student who finds formulas hard "
            "when the intuition is missing. Reply with STRICT JSON only: "
            '{"cards": [{"name": "<what the formula is called>", "tex": "<the formula in LaTeX, no $>", '
            '"parts": [{"sym": "<symbol in LaTeX, no $>", "name": "<name of the quantity>", '
            '"means": "<what it is, in everyday terms: what you would see, measure or feel>", "unit": "<unit or empty>"}], '
            '"why": "<why this formula is needed: the question that cannot be answered without it>", '
            '"how": "<why it has this shape: what each piece does to the result, what happens when a quantity grows or '
            'shrinks — not a derivation>", "when": "<when it holds and when to use it>", '
            '"slip": "<the most common mistake with it, or empty>"}]}. '
            f"Write everything except the LaTeX in {lang}, short sentences, no filler; math inside sentences as $...$. "
            "List EVERY symbol of the formula in parts, constants and indices included. "
            "In JSON strings write every LaTeX backslash twice (\\\\frac). "
            "If there is no formula, reply {\"cards\": []}."
        )},
        {"role": "user", "content": (
            f"Document: {_title(doc_id)}\nPage {page_no}:\n{page_text(doc_id, page_no)}\n\n"
            + (f"Selected formula:\n\"\"\"\n{text[:1500]}\n\"\"\"\n\n" if text else "") + f"Task: {task}"
        )},
    ]
    content = await chat_completion(cfg, messages, temperature=0.2, max_tokens=max(3000, cfg["max_tokens"]), attempts=2)
    data = loads(content)
    items = data.get("cards") if isinstance(data, dict) else data if isinstance(data, list) else None
    if items is None and isinstance(data, dict) and data.get("tex"):
        items = [data]
    if not isinstance(items, list):
        raise ModelReplyError("模型没有按要求的格式回复，请再试一次")
    out = [c for c in (clean_formula(d) for d in items) if c]
    return out[:1] if text else out[:MAX_FORMULAS]


# ------------------------------------------------------------------ questions about a page
def clean_question(d, rnd=random) -> dict | None:
    if not isinstance(d, dict):
        return None
    q, why = _s(d.get("q"), 600), _s(d.get("why"), 900)
    if not q:
        return None
    options = [_s(o, 300) for o in d.get("options") or [] if _s(o, 300)]
    if len(options) >= 2:
        # "A. …" in front of options that are shuffled below would only confuse
        options = [re.sub(r"^\(?[A-Da-d][.)、．:：]\s*", "", o) for o in options][:5]
        a = d.get("answer")
        if isinstance(a, str):
            t = a.strip()
            if re.fullmatch(r"[A-Ea-e][.)]?", t):
                a = ord(t[0].upper()) - 65
            elif t.isdigit():
                a = int(t)
            else:
                a = next((i for i, o in enumerate(options) if o == re.sub(r"^\(?[A-Da-d][.)、．:：]\s*", "", t)), None)
        if not isinstance(a, int) or not 0 <= a < len(options) or len(set(options)) < len(options):
            return None
        right = options[a]
        rnd.shuffle(options)
        return {"q": q, "options": options, "answer": options.index(right), "why": why}
    answer = _s(d.get("answer"), 900)
    return {"q": q, "options": [], "answer": answer, "why": why} if answer else None


async def write_questions(doc_id: int, page_no: int, avoid: list[str]) -> list[dict]:
    cfg = {**assistant_settings(doc_id, "study"), "_thinking": "off"}
    lang = _reader_lang(cfg)
    body = page_text(doc_id, page_no)
    if not body.strip():
        raise ValueError("这一页没有可以出题的文字")
    messages = [
        {"role": "system", "content": (
            "You write self-test questions for a university engineering student who has just read a page. "
            "Reply with STRICT JSON only: {\"questions\": [{\"q\": \"<question>\", \"options\": [\"<4 options>\"], "
            "\"answer\": <index of the right option, from 0>, \"why\": \"<why it is right, and why the tempting wrong one is not>\"}]}. "
            "Write 4 questions: 3 multiple-choice, and 1 open question with \"options\": [] and \"answer\": \"<model answer>\". "
            "Ask about understanding (what follows, what changes if, why, which applies), not about wording or page layout. "
            "Wrong options must be mistakes a student would really make, and all options of similar length. "
            f"Write in {lang}, keep technical terms in the original language in brackets on first use; math as $...$. "
            "In JSON strings write every LaTeX backslash twice (\\\\frac)."
        )},
        {"role": "user", "content": (
            f"Document: {_title(doc_id)}\nPage {page_no}:\n{body}"
            + ("\n\nAlready asked, do not repeat:\n- " + "\n- ".join(a[:160] for a in avoid[-12:]) if avoid else "")
        )},
    ]
    content = await chat_completion(cfg, messages, temperature=0.5, max_tokens=max(2500, cfg["max_tokens"]), attempts=2)
    data = loads(content)
    items = data.get("questions") if isinstance(data, dict) else data if isinstance(data, list) else None
    if not isinstance(items, list):
        raise ModelReplyError("模型没有按要求的格式回复，请再试一次")
    out = [q for q in (clean_question(d) for d in items) if q]
    if not out:
        raise ModelReplyError("模型没有出可以用的题目，请再试一次")
    return out[:6]


def store_cards(doc_id: int, page_no: int, kind: str, items: list[dict]) -> list[int]:
    with get_db() as db:
        return [db.execute("INSERT INTO cards (kind, doc_id, page_no, data_json) VALUES (?, ?, ?, ?)",
                           (kind, doc_id, page_no, json.dumps(d, ensure_ascii=False))).lastrowid for d in items]
