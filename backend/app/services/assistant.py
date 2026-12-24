"""Reading assistant: document summary, suggested questions, grounded Q&A."""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from typing import AsyncIterator

from ..db import get_db, lang_of_doc
from .glossary_scope import FOR_DOC, RANK
from .llm_client import chat_completion, chat_completion_stream, has_credentials
from .settings_store import load_settings

STOP = {
    "the", "a", "an", "and", "or", "of", "to", "in", "is", "are", "for", "on", "with",
    "this", "that", "these", "those", "be", "by", "as", "at", "from", "it", "its",
}


_CJK_RUN = re.compile(r"[\u4e00-\u9fff]+")


def _tokens(text: str) -> list[str]:
    """English words + CJK character bigrams (so Chinese questions match translations)."""
    low = (text or "").lower()
    toks = [t for t in re.findall(r"[a-z0-9]{2,}", low) if t not in STOP]
    for run in _CJK_RUN.findall(low):
        if len(run) == 1:
            toks.append(run)
        toks.extend(run[i:i + 2] for i in range(len(run) - 1))
    return toks


def _doc_lang(doc_id: int | None) -> str | None:
    if not doc_id:
        return None
    with get_db() as db:
        return lang_of_doc(db, doc_id)


def retrieve_blocks(doc_id: int, query: str, k: int = 8, lang: str = "zh") -> list[dict]:
    """BM25-ish retrieval over source text AND translation of every block."""
    with get_db() as db:
        rows = db.execute(
            "SELECT b.id, b.page_no, b.order_idx, b.type, b.text, t.text AS translation FROM blocks b"
            " LEFT JOIN translations t ON t.block_id=b.id AND t.lang=?"
            " WHERE b.doc_id=? AND b.text != '' AND b.type NOT IN ('image')",
            (lang, doc_id),
        ).fetchall()
    q_terms = _tokens(query)
    if not q_terms:
        return []
    df: Counter = Counter()
    docs = []
    for r in rows:
        toks = _tokens(r["text"]) + _tokens(r["translation"] or "")
        docs.append((dict(r), toks))
        df.update(set(toks))
    n = max(len(docs), 1)
    scored = []
    for d, toks in docs:
        tf = Counter(toks)
        score = 0.0
        for t in set(q_terms):
            if t in tf:
                idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
                score += idf * (tf[t] * 2.2) / (tf[t] + 1.2 * (0.25 + 0.75 * len(toks) / 60))
        if d["type"] == "heading":
            score *= 1.2
        if score > 0:
            scored.append((score, d))
    scored.sort(key=lambda x: -x[0])
    return [d for _, d in scored[:k]]


class AssistantNotConfigured(Exception):
    """The reading assistant has no API configured (it never borrows the translation API)."""


ASSISTANT_DEFAULTS = {
    "provider": "deepseek",
    "base_url": "",
    "model": "",
    "api_key": None,
    "temperature": 0.3,
    "max_tokens": 2048,
    "context_chars": 12000,
    "reply_lang": "",  # "" → the document's translation target language
}


def assistant_config() -> dict:
    """The assistant's own settings (defaults filled in, key decrypted)."""
    stored = (load_settings().get("assistant")) or {}
    a = {**ASSISTANT_DEFAULTS, **{k: v for k, v in stored.items() if v is not None or k == "api_key"}}
    a.pop("same_as_translation", None)  # legacy option: the assistant is always configured separately
    return a


def assistant_settings(doc_id: int | None = None, purpose: str = "assistant") -> dict:
    """LLM cfg for the assistant — its own provider/key/model only."""
    base = load_settings()
    a = assistant_config()
    if a.get("provider") in ("custom", "ollama", "lmstudio") and not (a.get("base_url") or "").strip():
        raise AssistantNotConfigured("阅读助手还没有设置：请在 设置 → 阅读助手 里填写接口地址和模型（本地 AI 可以不填 Key）")
    if not has_credentials(a):
        raise AssistantNotConfigured("阅读助手还没有设置：请在 设置 → 阅读助手 里填写 API Key")
    from .llm_client import PRESETS

    preset = PRESETS.get(a.get("provider") or "", {})
    if not (a.get("model") or preset.get("default_model")):
        raise AssistantNotConfigured("阅读助手还没有选模型：请在 设置 → 阅读助手 里选择")
    return {
        "provider": a.get("provider"),
        "base_url": a.get("base_url") or preset.get("base_url") or "",
        "model": a.get("model") or preset.get("default_model") or "",
        "api_key": a.get("api_key"),
        # without a language of its own it answers in the one the document is translated into
        "target_lang": a.get("reply_lang") or _doc_lang(doc_id) or base.get("target_lang") or "zh",
        "temperature": float(a.get("temperature") or 0.3),
        "max_tokens": int(a.get("max_tokens") or 2048),
        "context_chars": int(a.get("context_chars") or 12000),
        "pricing": base.get("pricing"),
        "_thinking": a.get("thinking") or "off",
        "_purpose": purpose,
        "_doc_id": doc_id,
    }


async def ensure_summary(doc_id: int) -> dict:
    with get_db() as db:
        doc = db.execute(
            "SELECT title, summary_md, questions_json, domain_guess FROM documents WHERE id=?", (doc_id,)
        ).fetchone()
        if doc is None:
            return {"summary_md": "", "questions": []}
        if doc["summary_md"] and doc["questions_json"]:
            return {"summary_md": doc["summary_md"], "questions": json.loads(doc["questions_json"] or "[]")}
        heads = [
            r["text"].split("\n")[0]
            for r in db.execute(
                "SELECT text FROM blocks WHERE doc_id=? AND type='heading' ORDER BY page_no, order_idx LIMIT 60",
                (doc_id,),
            ).fetchall()
        ]
        body = [
            r["text"]
            for r in db.execute(
                "SELECT text FROM blocks WHERE doc_id=? AND type IN ('paragraph','list') ORDER BY page_no, order_idx LIMIT 60",
                (doc_id,),
            ).fetchall()
        ]

    from . import scan_job

    if not (heads or body) or scan_job.busy(doc_id):
        # nothing to read yet, or only the first of its scanned pages: a summary made from that
        # would stay (the page asks again when the reading is done)
        return {"summary_md": "", "questions": []}

    sample = "\n".join([f"TITLE: {doc['title']}"] + [f"# {h}" for h in heads] + body)
    cfg = {**assistant_settings(doc_id, "summary"), "_thinking": "off"}
    from .prompts import TARGET_NAMES

    reader_lang = TARGET_NAMES.get(cfg.get("target_lang") or "zh", "Simplified Chinese")
    messages = [
        {
            "role": "system",
            "content": (
                "You are a reading assistant helping a university engineering student study a document. "
                "From the document sample produce STRICT JSON: "
                f'{{"summary_md": "<Markdown in {reader_lang}: one sentence on what the document is, then 3-6 '
                'bullet points with the key content / tasks / requirements; keep it under 160 words>", '
                f'"questions": ["<4 short, specific questions in {reader_lang} a student would ask about THIS '
                'document (concepts, how to do a task, what is required)>"]}. '
                "Use $...$ for any math. No commentary outside JSON."
            ),
        },
        {"role": "user", "content": sample[:9000]},
    ]
    content = await chat_completion(cfg, messages, temperature=0.3, attempts=2)
    txt = content.strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    m = re.search(r"\{[\s\S]*\}", txt)
    data = json.loads(m.group(0) if m else txt)
    summary = str(data.get("summary_md") or "").strip()
    questions = [str(q).strip() for q in data.get("questions") or [] if str(q).strip()][:5]
    with get_db() as db:
        db.execute(
            "UPDATE documents SET summary_md=?, questions_json=?, updated_at=datetime('now') WHERE id=?",
            (summary, json.dumps(questions, ensure_ascii=False), doc_id),
        )
    return {"summary_md": summary, "questions": questions}


MODES = {
    "ask": "",
    "explain": (
        "The reader selected the quoted passage and wants it explained: say what it means in plain words, "
        "define the technical terms, and say why it matters in this document."
    ),
    "formula": (
        "The reader selected a formula / derivation step. Explain every symbol, what the formula expresses, "
        "and how it is derived or used here, step by step with LaTeX math."
    ),
    "translate": "Translate the quoted passage faithfully, then add short notes on any tricky terms.",
    "page": "Summarise the current page: its purpose, the key points / tasks, and anything easy to miss.",
    "quiz": "Write 3 short self-test questions (with answers hidden under a 'Answers' heading) about the current page.",
    "paper": (
        "Interpret this paper for a reader meeting it for the first time, from the section digest above. "
        "Use these parts, each as a short Markdown heading in the reader's language: "
        "(1) the paper in one sentence; (2) the problem and why it matters; (3) the method — the core idea, "
        "the key steps, and the key equations in LaTeX; (4) experiments and results — the setup, data and "
        "metrics, the main numbers, and which table or figure shows them; (5) the contributions; "
        "(6) limitations and questions worth asking; (7) how to read it — which sections and pages first. "
        "Be specific to this paper (names, numbers, terms it uses); no generic filler. Cite pages like [p3]."
    ),
    "section": (
        "Explain the section quoted above as a guide reading along with the student: what it sets out to do, "
        "its argument step by step, the key terms and equations (LaTeX, every symbol explained), how it "
        "connects to the rest of the paper, and what to check while reading it. Cite pages like [p3]."
    ),
}


def _with_neighbours(doc_id: int, hits: list[dict], lang: str) -> list[dict]:
    """Add the block right before each hit (headings / lead-in sentences give context)."""
    if not hits:
        return hits
    with get_db() as db:
        out: list[dict] = []
        for h in hits:
            prev = db.execute(
                "SELECT b.id, b.page_no, b.type, b.text, t.text AS translation FROM blocks b"
                " LEFT JOIN translations t ON t.block_id=b.id AND t.lang=?"
                " WHERE b.doc_id=? AND (b.page_no < ? OR (b.page_no = ? AND b.order_idx < ?))"
                " AND b.type NOT IN ('image') ORDER BY b.page_no DESC, b.order_idx DESC LIMIT 1",
                (lang, doc_id, h["page_no"], h["page_no"], h.get("order_idx", 0)),
            ).fetchone()
            if prev:
                out.append(dict(prev))
            out.append(h)
    return out


_REF_HEAD = re.compile(r"^\s*(?:[IVX\d]+\.?\s*)?(references|bibliography|works cited|参考文献)\s*$", re.I)


def _reading_rows(doc_id: int, lang: str) -> list[dict]:
    with get_db() as db:
        return [dict(r) for r in db.execute(
            "SELECT b.id, b.page_no, b.order_idx, b.type, b.text, t.text AS translation FROM blocks b"
            " LEFT JOIN translations t ON t.block_id=b.id AND t.lang=?"
            " WHERE b.doc_id=? AND b.type NOT IN ('image', 'formula') ORDER BY b.page_no, b.order_idx",
            (lang, doc_id),
        )]


def _sections(rows: list[dict]) -> list[tuple[dict | None, list[dict]]]:
    """The document cut at its headings (the reference list and what follows it left out)."""
    out: list[tuple[dict | None, list[dict]]] = [(None, [])]
    for r in rows:
        first = (r["text"] or "").strip().split("\n", 1)[0]
        if r["type"] == "heading" and _REF_HEAD.match(first):
            break
        if r["type"] == "heading":
            out.append((r, []))
        elif (r["text"] or "").strip():
            out[-1][1].append(r)
    return [s for s in out if s[0] is not None or s[1]]


def paper_digest(doc_id: int, lang: str, budget: int) -> tuple[str, list[int]]:
    """Every section of the paper, each cut to its share of the budget (beginnings kept: they
    say what a section is about), so an interpretation sees the whole paper."""
    secs = _sections(_reading_rows(doc_id, lang))
    if not secs:
        return "", []
    share = max(300, budget // len(secs))
    parts, pages = [], []
    for head, body in secs:
        title = re.sub(r"\s+", " ", head["text"])[:120] if head else "(before the first heading)"
        page = head["page_no"] if head else (body[0]["page_no"] if body else 0)
        text = " ".join(re.sub(r"\s+", " ", b["text"]) for b in body)
        if len(text) > share:
            text = text[:share].rsplit(" ", 1)[0] + " …"
        parts.append(f"## {title} [p{page}]\n{text}")
        if page and page not in pages:
            pages.append(page)
    return "\n\n".join(parts)[: budget + 2000], pages


def section_text(doc_id: int, heading_id: int, lang: str, budget: int) -> tuple[str, str, list[int]]:
    """A section in full (up to the budget): its heading, its text with translations, its pages."""
    secs = _sections(_reading_rows(doc_id, lang))
    for head, body in secs:
        if head and head["id"] == heading_id:
            lines, pages, used = [], [head["page_no"]], 0
            for b in body:
                tr = re.sub(r"\s+", " ", b.get("translation") or "")[:600]
                line = f"[p{b['page_no']}] " + re.sub(r"\s+", " ", b["text"]) + (f"\n   (译: {tr})" if tr else "")
                if used + len(line) > budget:
                    lines.append("…")
                    break
                used += len(line)
                lines.append(line)
                if b["page_no"] not in pages:
                    pages.append(b["page_no"])
            return re.sub(r"\s+", " ", head["text"]).strip(), "\n".join(lines), pages
    raise ValueError("没有找到这一节")


async def stream_chat(
    doc_id: int,
    message: str,
    page_no: int | None = None,
    *,
    mode: str = "ask",
    quote: str | None = None,
    section_id: int | None = None,
) -> AsyncIterator[str | dict]:
    """Grounded answer stream. Yields {"sources": [...]} first, then text chunks; persists the exchange."""
    from .prompts import TARGET_NAMES

    cfg = assistant_settings(doc_id)
    lang = _doc_lang(doc_id) or "zh"
    reader_lang = TARGET_NAMES.get(cfg["target_lang"], "Simplified Chinese")
    query = " ".join(x for x in (message, quote or "") if x)
    hits = retrieve_blocks(doc_id, query, k=8, lang=lang)
    with get_db() as db:
        doc = db.execute(
            "SELECT title, domain_guess, summary_md FROM documents WHERE id=?", (doc_id,)
        ).fetchone()
        history = db.execute(
            "SELECT role, content FROM chat_messages WHERE doc_id=? ORDER BY id DESC LIMIT 10", (doc_id,)
        ).fetchall()
        heads = [
            f"p{r['page_no']} {r['text'].splitlines()[0][:80]}"
            for r in db.execute(
                "SELECT page_no, text FROM blocks WHERE doc_id=? AND type='heading' ORDER BY page_no, order_idx LIMIT 80",
                (doc_id,),
            )
        ]
        page_rows = []
        if page_no:
            page_rows = [
                dict(r)
                for r in db.execute(
                    "SELECT b.id, b.page_no, b.order_idx, b.type, b.text, t.text AS translation FROM blocks b"
                    " LEFT JOIN translations t ON t.block_id=b.id AND t.lang=?"
                    " WHERE b.doc_id=? AND b.page_no=? AND b.type NOT IN ('image') ORDER BY b.order_idx",
                    (lang, doc_id, page_no),
                )
            ]
    if doc is None:
        raise ValueError("文档不存在")

    def fmt(d: dict) -> str:
        src = re.sub(r"\s+", " ", d["text"])[:700]
        tr = re.sub(r"\s+", " ", d.get("translation") or "")[:400]
        return f"[p{d['page_no']}] {src}" + (f"\n   (译: {tr})" if tr else "")

    # the current page first for page-level modes, retrieval first otherwise
    ordered = (page_rows + _with_neighbours(doc_id, hits, lang)) if mode in ("page", "quiz") \
        else (_with_neighbours(doc_id, hits, lang) + page_rows)
    seen: set = set()
    parts, pages_used = [], []
    budget = cfg["context_chars"]
    for d in ordered:
        if d["id"] in seen:
            continue
        seen.add(d["id"])
        line = fmt(d)
        if budget - len(line) < 0:
            break
        budget -= len(line)
        parts.append(line)
        if d["page_no"] not in pages_used:
            pages_used.append(d["page_no"])
    context = "\n".join(parts)
    if mode == "paper":
        # the whole paper, section by section, instead of the passages nearest the question
        context, pages_used = paper_digest(doc_id, lang, cfg["context_chars"])
    elif mode == "section" and section_id:
        title, body, pages_used = section_text(doc_id, section_id, lang, cfg["context_chars"])
        quote = f"Section “{title}”:\n{body}"
        context = ""
    yield {"sources": sorted(p for p in pages_used if p)[:12]}

    sys_prompt = (
        f"You are a patient study assistant for the document {doc['title']!r} "
        f"(domain: {doc['domain_guess'] or 'general'}); the reader is a university engineering student. "
        f"Always reply in {reader_lang} unless the user clearly writes in another language. "
        "Ground the answer in the excerpts and cite pages like [p3]. If the excerpts do not cover the question, "
        "say so in one short line and still help from general subject knowledge, clearly marked "
        "(e.g. “（以下为一般知识，文档未直接说明）”). "
        "Format: concise Markdown — short paragraphs, lists, **bold** key terms. Write math in LaTeX: "
        "$...$ inline and $$...$$ for display equations (e.g. $T_{samp}$, $$G(f)e^{-j2\\pi f t_0}$$). "
        "Do not invent page numbers."
    )
    messages = [{"role": "system", "content": sys_prompt}]
    for h in reversed(history):
        messages.append({"role": h["role"], "content": h["content"][:2500]})
    ctx_head = []
    with get_db() as db:
        prow = db.execute("SELECT paper_json FROM documents WHERE id=?", (doc_id,)).fetchone()
    try:
        paper = json.loads(prow["paper_json"]) if prow and prow["paper_json"] else None
    except ValueError:
        paper = None
    if paper:
        who = ", ".join((paper.get("authors") or [])[:8])
        where = " ".join(str(x) for x in (paper.get("venue"), paper.get("year")) if x)
        ctx_head.append(
            f"Paper: {paper.get('title', '')}" + (f" — {who}" if who else "") + (f" ({where})" if where else "")
            + (f"\nAbstract: {paper['abstract'][:2000]}" if paper.get("abstract") else "")
        )
    if doc["summary_md"]:
        ctx_head.append(f"Document summary: {doc['summary_md']}")
    if heads:
        ctx_head.append("Outline: " + " | ".join(heads[:50]))
    if page_no:
        ctx_head.append(f"The reader is currently on page {page_no}.")
    task = MODES.get(mode, "")
    q_parts = []
    if quote and mode == "section":
        q_parts.append(f"The section to explain:\n\"\"\"\n{quote}\n\"\"\"")
    elif quote:
        q_parts.append(f"Selected passage (page {page_no or '?'}):\n\"\"\"\n{quote[:3000]}\n\"\"\"")
    if task:
        q_parts.append(f"Task: {task}")
    q_parts.append(f"Question: {message}")
    messages.append(
        {
            "role": "user",
            "content": "\n".join(ctx_head) + f"\n\nDocument excerpts:\n{context or '(none matched)'}\n\n"
            + "\n\n".join(q_parts),
        }
    )
    chunks: list[str] = []
    try:
        async for chunk in chat_completion_stream(
            cfg, messages, temperature=cfg["temperature"],
            # thinking tokens count against max_tokens on DeepSeek — leave room for the answer
            max_tokens=cfg["max_tokens"] * (4 if cfg["_thinking"] != "off" else 1),
        ):
            if isinstance(chunk, dict):
                yield chunk  # {"reasoning": …}
                continue
            chunks.append(chunk)
            yield chunk
    finally:
        answer = "".join(chunks)
        if answer.strip():  # keep what was generated, also when the reader pressed stop
            user_text = message if not quote or mode == "section" else f"> {quote[:600]}\n\n{message}"
            meta = json.dumps({"sources": sorted(p for p in pages_used if p)[:12], "mode": mode})
            with get_db() as db:
                db.execute("INSERT INTO chat_messages (doc_id, role, content) VALUES (?, 'user', ?)",
                           (doc_id, user_text))
                db.execute(
                    "INSERT INTO chat_messages (doc_id, role, content, meta_json) VALUES (?, 'assistant', ?, ?)",
                    (doc_id, answer, meta),
                )


async def lookup(doc_id: int, text: str, page_no: int | None, mode: str = "auto") -> str:
    """Selection lookup with the *translation* API: a word → dictionary entry in context,
    a phrase/sentence → translation. Short, non-streaming."""
    from .prompts import TARGET_NAMES

    base = load_settings()
    if not has_credentials(base):
        raise ValueError("翻译服务还没有设置：请在 设置 → 翻译 里填写 API Key")
    cfg = {**base, "_purpose": "lookup", "_doc_id": doc_id}
    lang = _doc_lang(doc_id) or base.get("target_lang") or "zh"
    tgt = TARGET_NAMES.get(lang, "Simplified Chinese")
    text = re.sub(r"\s+", " ", text).strip()[:1500]
    context = ""
    with get_db() as db:
        row = None
        if page_no:
            probe = text[:40]
            row = db.execute(
                "SELECT text FROM blocks WHERE doc_id=? AND page_no=? AND instr(replace(text, char(10), ' '), ?) > 0 LIMIT 1",
                (doc_id, page_no, probe),
            ).fetchone()
        if row:
            context = re.sub(r"\s+", " ", row["text"])[:900]
        glossary = db.execute(
            f"SELECT src_term, tgt_term FROM glossary WHERE {FOR_DOC} AND status='approved'"
            f" AND instr(lower(?), lower(src_term)) > 0 ORDER BY {RANK} LIMIT 10",
            (doc_id, doc_id, text),
        ).fetchall()
    is_word = mode == "define" or (mode == "auto" and len(text.split()) <= 3 and len(text) <= 40)
    gl = "; ".join(f"{g['src_term']} → {g['tgt_term']}" for g in glossary)
    if is_word:
        task = (
            f"Give a compact dictionary entry in {tgt} for the term below: pronunciation (IPA) if it is an English "
            "word, part of speech, the meaning IN THIS CONTEXT first (bold), 1-2 other common meanings, and "
            "one short example. Use Markdown, max 90 words."
        )
    else:
        task = (
            f"Translate the passage below into {tgt} accurately (technical register). Output the translation, "
            "then — only if useful — one line '术语：' listing up to 3 key terms with their translations."
        )
    messages = [
        {"role": "system", "content": "You are a precise bilingual technical dictionary and translator. "
                                      "Write math as LaTeX in $...$."},
        {"role": "user", "content": task + (f"\nGlossary to follow: {gl}" if gl else "")
         + (f"\n\nContext sentence: {context}" if context else "") + f"\n\nText: {text}"},
    ]
    return (await chat_completion(cfg, messages, temperature=0.1, max_tokens=600, attempts=2)).strip()
