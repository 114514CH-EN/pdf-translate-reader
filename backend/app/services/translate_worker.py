"""Background translation jobs: batching, cache, retry, progress, cancel."""
from __future__ import annotations

import asyncio
import threading
import hashlib
import json
import re
from typing import Any

from ..db import get_db
from . import carry, code_blocks, key_terms, prompts
from .glossary_scope import FOR_DOC, RANK
from .llm_client import ModelReplyError, chat_completion, explain_error, is_hopeless
from .sentence_split import close_sentences, join_units, sentence_units
from .settings_store import load_settings

MAX_SENT_UNITS = 25  # blocks with more sentences are translated as a whole

MAX_BATCH_CHARS = 4000
MAX_BATCH_ITEMS = 12


class _Slots:
    """At most `n` model calls at once across every running translation job.

    Each job runs in its own thread with its own event loop, so an asyncio.Semaphore
    shared between them breaks ("bound to a different event loop") or never wakes a
    waiter from another loop: two documents translated at once failed or hung.
    """

    def __init__(self, n: int):
        self._sem = threading.BoundedSemaphore(n)

    async def __aenter__(self):
        while not self._sem.acquire(blocking=False):
            await asyncio.sleep(0.05)

    async def __aexit__(self, *exc):
        self._sem.release()


SEM = _Slots(3)
WAVE = 3


def _norm_src(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def cache_key(src: str, target_lang: str, model: str, glossary_rev: int) -> str:
    raw = "|".join([_norm_src(src), target_lang, model or "", prompts.PROMPT_VER, str(glossary_rev)])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _job_update(job_id: int, **fields: Any) -> None:
    if not fields:
        return
    cols = ", ".join(f"{k}=?" for k in fields)
    with get_db() as db:
        db.execute(f"UPDATE jobs SET {cols}, updated_at=datetime('now') WHERE id=?", (*fields.values(), job_id))


def set_job_result(job_id: int, **result: Any) -> None:
    """Merge keys into jobs.result_json (failed_ids, changed_ids, …)."""
    with get_db() as db:
        row = db.execute("SELECT result_json FROM jobs WHERE id=?", (job_id,)).fetchone()
        cur = {}
        if row and row["result_json"]:
            try:
                cur = json.loads(row["result_json"])
            except Exception:
                cur = {}
        cur.update(result)
        db.execute("UPDATE jobs SET result_json=? WHERE id=?", (json.dumps(cur, ensure_ascii=False), job_id))


def _job_status(job_id: int) -> str:
    with get_db() as db:
        row = db.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
    return row["status"] if row else "cancelled"


def create_job(doc_id: int, kind: str, total: int, params: dict) -> int:
    with get_db() as db:
        cur = db.execute(
            "INSERT INTO jobs (doc_id, kind, status, total, params_json) VALUES (?, ?, 'running', ?, ?)",
            (doc_id, kind, total, json.dumps(params, ensure_ascii=False)),
        )
        return cur.lastrowid


def cancel_job(job_id: int) -> bool:
    with get_db() as db:
        row = db.execute("SELECT status FROM jobs WHERE id=?", (job_id,)).fetchone()
        if row and row["status"] in ("pending", "running"):
            db.execute("UPDATE jobs SET status='cancelled', updated_at=datetime('now') WHERE id=?", (job_id,))
            return True
    return False


def select_blocks(doc_id: int, scope: str, page_no: int | None, block_ids: list[int] | None) -> list[dict]:
    q = (
        "SELECT b.id, b.text, b.type, b.order_idx, b.page_no, b.meta_json, t.text AS translation, t.edited AS edited,"
        " t.cache_key AS cache_key, s.text AS src_edit FROM blocks b"
        " LEFT JOIN translations t ON t.block_id=b.id AND t.lang=(SELECT target_lang FROM documents WHERE id=b.doc_id)"
        " LEFT JOIN translations s ON s.block_id=b.id AND s.lang='__src__'"
        " WHERE b.doc_id=? AND b.type NOT IN ('image', 'formula')"
    )
    args: list[Any] = [doc_id]
    if scope == "page" and page_no is not None:
        q += " AND b.page_no=?"
        args.append(page_no)
    elif scope == "blocks" and block_ids:
        q += " AND b.id IN (%s)" % ",".join("?" * len(block_ids))
        args.extend(block_ids)
    q += " ORDER BY b.page_no, b.order_idx"
    with get_db() as db:
        rows = db.execute(q, args).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            meta = json.loads(d.pop("meta_json") or "{}")
        except Exception:
            meta = {}
        d["meta"] = meta
        # translate the placeholder text: formulas stay as {{mN}} and are re-inserted verbatim
        d["src"] = meta.get("ph") or d["text"]
        # the reader corrected the original text of this block (edit mode): that is what gets translated
        edited_src = (d.pop("src_edit", None) or "").strip()
        if edited_src and d["type"] not in ("table", "code"):
            d["src"] = d["text"] = edited_src
        d["placeholders"] = PH_RE.findall(d["src"])
        d["keep"] = meta.get("keep")
        out.append(d)
    return out


PH_RE = re.compile(r"\{\{m\d+\}\}")

_CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]")
_PROSE_WORD = re.compile(r"\b[A-Za-z][a-z]{2,}\b")
_EN_RUN = re.compile(r"(?:\b[A-Za-z][A-Za-z'’-]*\b[ ,;:]+){4,}\b[A-Za-z][A-Za-z'’-]*\b")
_NOISE = re.compile(r"\{\{m\d+\}\}|https?://\S+|\S+@\S+|`[^`]*`")


_LETTER = re.compile(r"[A-Za-z\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")


def has_words(src: str) -> bool:
    """Any letters outside formula placeholders (a lone "(1)", "+" or "{{m3}}" has none)."""
    return bool(_LETTER.search(PH_RE.sub(" ", src or "")))


def placeholders_wrong(src: str, tgt: str) -> bool:
    """The translation lost, invented or repeated a formula placeholder."""
    return sorted(PH_RE.findall(src or "")) != sorted(PH_RE.findall(tgt or ""))


def _is_cjk_target(lang: str) -> bool:
    return (lang or "").lower().startswith(("zh", "ja", "ko"))


def left_in_english(src: str, tgt: str, lang: str) -> bool:
    """A translation into Chinese/Japanese/Korean that kept (part of) the English.

    True when the source is prose but the result has no CJK at all, or when it
    still carries a run of 5+ English words copied from the source (a sentence
    the model skipped). Names, formulas, URLs and short terms do not count.
    """
    if not _is_cjk_target(lang) or not tgt:
        return False
    s = _NOISE.sub(" ", src)
    t = _NOISE.sub(" ", tgt)
    if len(_PROSE_WORD.findall(s)) < 3:
        return False
    if not _CJK.search(t):
        return True
    low = " ".join(s.lower().split())
    for m in _EN_RUN.finditer(t):
        run = " ".join(m.group(0).lower().split()).strip(" ,;:")
        if len(_PROSE_WORD.findall(run)) >= 4 and run in low:
            return True
    return False


def cut_short(src: str, tgt: str, lang: str) -> bool:
    """A long text came back as a fraction of itself: the model summed it up or stopped early.
    (An English word usually becomes 1.5 to 2 Chinese characters.)"""
    words = len(_PROSE_WORD.findall(_NOISE.sub(" ", src or "")))
    if words < 20:
        return False
    out = _NOISE.sub(" ", tgt or "")
    if _is_cjk_target(lang):
        return len(_CJK.findall(out)) + len(_PROSE_WORD.findall(out)) < 0.55 * words
    return len(re.findall(r"\w{2,}", out)) < 0.35 * words


_DOTS = re.compile(r"(?:[。.]\s*){3,}")
_SPACED = re.compile(r"([，、])\s*\.\s+\.\s+\.")  # "X1，. . .，Xn" (a list in half-width signs stays as it is)


# "Fig. 2" in one batch and "图 2" in the next; a file called "Fig 2.png" keeps its name
_NUMBERED = re.compile(r"\b(?:(Figs?\.\s?|Fig\s|Figures?\s)|(Tables?\s))(\d+(?:\.\d+)?)(?!\w*\.(?:png|jpe?g|gif|svg|pdf|fig|m|py)\b)")
_LABEL = re.compile(r"^\s*[A-Za-z]+\s+[\dA-Z]{1,3}\s*([–—-])\s+")
_LABEL_ZH = re.compile(r"^(\s*[^\s：:–—-]{1,6}\s*[\dA-Z]{1,3})\s*[：:]\s*")


def same_dash(title: str, src: str) -> str:
    """"Part 1 – …" and "Part 2: …" under one another: the title keeps the dash of its source."""
    m = _LABEL.match(src)
    return _LABEL_ZH.sub(lambda t: f"{t.group(1)} {m.group(1)} ", title, count=1) if m else title


def tidy(text: str, lang: str) -> str:
    """Small things models get wrong however they are asked."""
    if (lang or "").startswith("zh"):
        if len(_CJK.findall(text)) >= 4:
            named = _NUMBERED.sub(lambda m: ("图 " if m.group(1) else "表 ") + m.group(3), text)
            text = text if named == text else re.sub(r"(?<=[\u4e00-\u9fff])[ ]+(?=[图表] \d)", "", named)
        text = _DOTS.sub(lambda m: "……" if "。" in m.group(0) else m.group(0), _SPACED.sub(r"\1……", text))
    return text


def without_notes(text: str, src: str, terms: list[dict]) -> str:
    """"学习成果（实验目标）": the note of a glossary entry is no part of the translation."""
    for t in terms:
        note, tgt = (t.get("note") or "").strip(), (t.get("tgt_term") or "").strip()
        if note and tgt and note in text and note not in src:
            text = re.sub(re.escape(tgt) + r"\s*[（(]\s*" + re.escape(note) + r"\s*[)）]", lambda _m: tgt, text)
    return text


def repair_placeholders(text: str, expected: list[str]) -> str:
    """Drop invented formula placeholders and re-append any the model dropped."""
    if not expected and "{{m" not in text:
        return text
    exp = set(expected)
    text = PH_RE.sub(lambda m: m.group(0) if m.group(0) in exp else "", text)
    missing = [p for p in expected if p not in text]
    if missing:
        text = text.rstrip() + " " + " ".join(missing)
    return text


def _glossary_for_batch(doc_id: int, batch_texts: str) -> list[dict]:
    with get_db() as db:
        rows = db.execute(
            f"SELECT src_term, tgt_term, note, status FROM glossary WHERE {FOR_DOC}"
            f" AND status!='rejected' ORDER BY (status='approved') DESC, {RANK}, frequency DESC, id"
            " LIMIT 240",
            (doc_id, doc_id),
        ).fetchall()
    terms = [dict(r) for r in rows]
    approved = [t for t in terms if t["status"] == "approved"]
    proposed = [t for t in terms if t["status"] == "proposed"]
    low = " ".join(batch_texts.lower().split())
    hit = [t for t in proposed if t["src_term"].lower() in low]
    if len(approved) > 30:
        # a whole course's glossary does not fit: what this batch contains comes first
        here = [t for t in approved if t["src_term"].lower() in low]
        approved = here + [t for t in approved if t not in here][: max(0, 30 - len(here))]
        merged = approved[: len(here)] + hit + approved[len(here):]
    else:
        merged = approved + hit
    seen, out = set(), []
    for t in merged:
        k = t["src_term"].lower()
        if k not in seen:
            seen.add(k)
            out.append(t)
    return out[:40]


def _heading_trail(doc_id: int, page_no: int, order_idx: int) -> list[str]:
    with get_db() as db:
        rows = db.execute(
            "SELECT text, page_no, order_idx FROM blocks WHERE doc_id=? AND type='heading'"
            " AND (page_no < ? OR (page_no = ? AND order_idx <= ?)) ORDER BY page_no DESC, order_idx DESC LIMIT 5",
            (doc_id, page_no, page_no, order_idx),
        ).fetchall()
    return list(reversed([r["text"].split("\n")[0][:80] for r in rows]))


def _prev_digests(doc_id: int, lang: str, before_block_id: int, n: int = 3) -> list[str]:
    with get_db() as db:
        rows = db.execute(
            "SELECT t.text FROM translations t JOIN blocks b ON b.id=t.block_id"
            " WHERE b.doc_id=? AND t.lang=? AND t.block_id < ? ORDER BY t.block_id DESC LIMIT ?",
            (doc_id, lang, before_block_id, n),
        ).fetchall()
    return [re.sub(r"\s+", " ", r["text"])[:80] for r in reversed(rows)]


def plan_blocks(doc_id: int, scope: str, params: dict, target_lang: str, model: str,
                glossary_rev: int) -> tuple[list[dict], list[dict], int]:
    """(all blocks in scope, blocks that need a model call, blocks already done).

    ``only_missing``: what has a translation keeps it, whatever model or glossary it was made
    with; only blocks without one, or with one an update could not fit to them, are done.
    A block that is shown as printed (meta.keep) is marked ``verbatim``, unless it was asked
    for by itself."""
    force = bool(params.get("force"))
    overwrite_edits = bool(params.get("overwrite_edits"))
    only_missing = bool(params.get("only_missing"))
    blocks = select_blocks(doc_id, scope, params.get("page_no"), params.get("block_ids"))
    todo: list[dict] = []
    done_count = 0
    for b in blocks:
        if b["text"].strip() == "":
            done_count += 1
        elif b["edited"] and not overwrite_edits:
            done_count += 1
        elif b["keep"] and scope != "blocks":
            b["verbatim"] = not b["translation"]
            done_count += 1
        elif only_missing and b["translation"] and b["cache_key"] != carry.STALE:
            done_count += 1
        elif only_missing and b["type"] != "code" and not has_words(b["src"]):
            b["verbatim"] = True
            done_count += 1
        elif b["type"] == "code" and not force and code_blocks.translation_fits(b["text"], b["translation"], b["meta"]):
            done_count += 1  # code parts unchanged: any model is fine for the comments
        elif b["type"] == "code":
            todo.append(b)  # an old paragraph-style translation of a listing is redone
        elif not force and b["translation"] and b["cache_key"] == cache_key(b["text"], target_lang, model, glossary_rev) \
                and not left_in_english(b["src"], b["translation"], target_lang):
            done_count += 1  # (a translation that kept English is done again)
        else:
            todo.append(b)
    return blocks, todo, done_count


def batch_sizes(todo: list[dict]) -> list[int]:
    """Number of source characters per model call, as run_translate_job batches them."""
    out: list[int] = []
    cur_n = cur_chars = 0
    for b in todo:
        n = len(b["text"])
        if cur_n and (cur_chars + n > MAX_BATCH_CHARS or cur_n >= MAX_BATCH_ITEMS):
            out.append(cur_chars)
            cur_n, cur_chars = 0, 0
        cur_n += 1
        cur_chars += n
    if cur_n:
        out.append(cur_chars)
    return out


async def run_translate_job(job_id: int, doc_id: int, params: dict) -> None:
    scope = params.get("scope", "doc")
    cfg = {**load_settings(), "_purpose": "translate", "_doc_id": doc_id}
    target_lang = params.get("target_lang") or cfg.get("target_lang") or "zh"
    model = cfg.get("model") or ""
    glossary_rev = int(cfg.get("glossary_rev") or 0)

    with get_db() as db:
        doc = db.execute("SELECT title, domain_guess, summary_md, target_lang FROM documents WHERE id=?", (doc_id,)).fetchone()
    if not doc:
        _job_update(job_id, status="error", error="document not found")
        return
    if params.get("target_lang") is None:
        target_lang = doc["target_lang"] or target_lang

    blocks, todo, done_count = plan_blocks(doc_id, scope, params, target_lang, model, glossary_rev)
    for b in blocks:
        if b.get("verbatim"):
            _store_translation(b, b["text"] if b["keep"] == "refs" else b["src"], target_lang, model, glossary_rev)
    # code listings: only the comments go to the model; a listing without any is kept as is
    no_comments = []
    for b in todo:
        if b["type"] == "code":
            b["units"] = code_blocks.comment_units(b["text"], b["meta"])
            if not b["units"]:
                no_comments.append(b)
    for b in no_comments:
        _store_translation(b, b["text"], target_lang, model, glossary_rev)
        todo.remove(b)
        done_count += 1
    # nothing to translate: "(1)", "+", "10", a formula on its own — kept exactly, no model call
    for b in [b for b in todo if b["type"] != "code" and not has_words(b["src"])]:
        _store_translation(b, b["src"], target_lang, model, glossary_rev)
        todo.remove(b)
        done_count += 1
    for b in todo:
        if b["type"] in ("paragraph", "list"):
            units = sentence_units(b["src"])
            if 2 <= len(units) <= MAX_SENT_UNITS:
                b["segs"] = [seg for seg, _ in units]
                b["units"] = [u for _, u in units]
            elif len(units) == 1:
                b["single_unit"] = units[0][1]
    _job_update(job_id, total=len(blocks), done=done_count)

    batches: list[list[dict]] = []
    cur: list[dict] = []
    cur_chars = 0
    for b in todo:
        n = len(b["text"])
        if cur and (cur_chars + n > MAX_BATCH_CHARS or len(cur) >= MAX_BATCH_ITEMS):
            batches.append(cur)
            cur, cur_chars = [], 0
        cur.append(b)
        cur_chars += n
    if cur:
        batches.append(cur)

    if scope == "doc" and len(batches) > 1:
        await _settle_terms(doc_id, doc, blocks, todo, target_lang, cfg, bool(params.get("force")))

    failed_ids: list[int] = []
    last_error: str | None = None
    # waves of up to 3 concurrent batches (SEM): fast, while later waves still see
    # the previous waves' translations as cohesion context
    waves = [batches[i:i + WAVE] for i in range(0, len(batches), WAVE)]
    lost_waves = 0
    for i, wave in enumerate(waves):
        if _job_status(job_id) == "cancelled":
            return
        outcomes = await asyncio.gather(
            *[_translate_batch(doc_id, doc, b, target_lang, model, glossary_rev, cfg) for b in wave],
            return_exceptions=True,
        )
        for batch, results in zip(wave, outcomes):
            if isinstance(results, BaseException):
                failed_ids.extend(b["id"] for b in batch)
                last_error = explain_error(results)[:500]
                _job_update(job_id, failed=len(failed_ids), error=last_error)
                set_job_result(job_id, failed_ids=failed_ids)
                done_count += len(batch)
                _job_update(job_id, done=done_count)
                continue
            done_count = _store_batch(job_id, batch, results, failed_ids, done_count, target_lang, model, glossary_rev)
        # Stop asking when it is no use: a wrong key fails every batch of a long document, and
        # with the service down each wave takes its full round of retries. What is left counts
        # as failed, so 重试失败项 picks up exactly there.
        lost = [r for r in outcomes if isinstance(r, BaseException)]
        lost_waves = lost_waves + 1 if len(lost) == len(outcomes) else 0
        if any(is_hopeless(e) for e in lost) or lost_waves >= 2:
            rest = [b["id"] for w in waves[i + 1:] for batch in w for b in batch]
            failed_ids.extend(rest)
            done_count += len(rest)
            _job_update(job_id, done=done_count, failed=len(failed_ids))
            break

    set_job_result(job_id, failed_ids=failed_ids)
    if _job_status(job_id) == "cancelled":
        return  # cancelled during the last wave: what arrived is kept, the job stays cancelled
    status = "done" if not failed_ids else "done_with_errors"
    if failed_ids and len(failed_ids) == len(todo) and todo:
        status = "error"  # nothing succeeded (bad key / network) — surface the error
    _job_update(job_id, status=status, error=(last_error if failed_ids else None))


async def _settle_terms(doc_id: int, doc, blocks: list[dict], todo: list[dict], lang: str, cfg: dict, again: bool) -> None:
    """Before a document is translated: how the terms that keep coming back are to be called.
    Not for one that is mostly translated — it has its words already."""
    with get_db() as db:
        raw = db.execute("SELECT terms_json FROM documents WHERE id=?", (doc_id,)).fetchone()
        if not again and raw and key_terms.loads(raw["terms_json"], lang) is not None:
            return
    if len(todo) < 0.7 * len(blocks):
        return
    texts = [b["src"] for b in blocks if b["type"] != "code"]
    known = _glossary_for_batch(doc_id, "\n".join(texts))
    phrases = key_terms.candidates(texts, {t["src_term"].lower() for t in known})
    if not phrases:
        return
    try:
        async with SEM:
            content = await chat_completion(cfg, key_terms.messages(
                phrases, target_lang=lang, title=doc["title"], domain=doc["domain_guess"], summary=doc["summary_md"],
                glossary=known), json_mode=False, temperature=0.1)
        terms = key_terms.parse(content, phrases)
    except Exception:  # noqa: BLE001 — a help, not a condition; a wrong key shows with the first batch
        return
    if terms:
        with get_db() as db:
            db.execute("UPDATE documents SET terms_json=? WHERE id=?", (key_terms.dumps(terms, lang), doc_id))


def _key_terms_for(doc_id: int, lang: str, text: str, glossary: list[dict]) -> list[dict]:
    with get_db() as db:
        row = db.execute("SELECT terms_json FROM documents WHERE id=?", (doc_id,)).fetchone()
    terms = key_terms.loads(row["terms_json"], lang) if row else None
    return key_terms.in_text(terms or [], text, {t["src_term"].lower() for t in glossary})[:30]


def _md_rows(md: str) -> list[list[str]]:
    rows = [ln.strip().strip("|").split("|") for ln in md.splitlines() if ln.strip().startswith("|")]
    return [[c.strip() for c in r] for r in rows if not all(re.fullmatch(r":?-{3,}:?", c.strip()) for c in r)]


def _cut_tables(doc_id: int, batch: list[dict]) -> dict[int, str]:
    """Tables that go on after a page break in the middle of their sentences → the last row of
    the part before: "only slightly wrong." alone was translated as "wrong."."""
    out: dict[int, str] = {}
    for b in batch:
        if b["type"] != "table" or b["page_no"] < 2:
            continue
        rows = _md_rows(b["src"])
        if not rows or not any(re.match(r"[a-z]", c) for c in rows[0]):
            continue
        with get_db() as db:
            before = db.execute(
                "SELECT text, meta_json, type FROM blocks WHERE doc_id=? AND page_no=? AND type!='image' ORDER BY order_idx DESC LIMIT 1",
                (doc_id, b["page_no"] - 1)).fetchone()
            first = db.execute(
                "SELECT id FROM blocks WHERE doc_id=? AND page_no=? AND type!='image' ORDER BY order_idx LIMIT 1", (doc_id, b["page_no"])).fetchone()
        if not before or before["type"] != "table" or not first or first["id"] != b["id"]:
            continue
        last = (_md_rows(json.loads(before["meta_json"] or "{}").get("ph") or before["text"]) or [[]])[-1]
        if len(last) == len(rows[0]) and any(c and not re.search(r"[.!?。！？]$", c) for c in last):
            out[b["id"]] = "| " + " | ".join(last) + " |"
    return out


def _store_batch(job_id, batch, results, failed_ids, done_count, target_lang, model, glossary_rev) -> int:
    for b in batch:
        if b["id"] in results:
            text, sents = results[b["id"]]
            _store_translation(b, text, target_lang, model, glossary_rev, sents)
        else:
            failed_ids.append(b["id"])
    done_count += len(batch)
    _job_update(job_id, done=done_count, failed=len(failed_ids))
    if failed_ids:
        set_job_result(job_id, failed_ids=failed_ids)
    return done_count


async def _translate_batch(
    doc_id: int, doc, batch: list[dict], target_lang: str, model: str, glossary_rev: int, cfg: dict, depth: int = 0
) -> dict[int, tuple[str, list[tuple[str, str]] | None]]:
    """Translate one batch → {block_id: (translation, [(src_sentence, tgt_sentence)] | None)}.

    What the model left out of its answer (it forgot an entry, or the answer broke off) is
    asked for again by itself; a batch it cannot answer at all is tried in two halves."""

    async def again(part: list[dict]) -> dict:
        return await _translate_batch(doc_id, doc, part, target_lang, model, glossary_rev, cfg, depth + 1)

    texts = "\n".join(b["src"] for b in batch)
    terms = _glossary_for_batch(doc_id, texts)
    first = batch[0]
    trail = _heading_trail(doc_id, first["page_no"], first["order_idx"])
    digests = _prev_digests(doc_id, target_lang, first["id"])
    messages = prompts.build_translation_messages(
        batch=[{"id": b["id"], "text": b["src"], "type": b["type"], "units": b.get("units")} for b in batch],
        domain_guess=doc["domain_guess"],
        doc_title=doc["title"],
        target_lang=target_lang,
        style=cfg.get("style") or "academic",
        glossary_terms=terms,
        summary=doc["summary_md"],
        heading_trail=trail,
        prev_digests=digests,
        key_terms=_key_terms_for(doc_id, target_lang, texts, terms),
        cut_tables=_cut_tables(doc_id, batch),
    )
    ids = [b["id"] for b in batch]
    async with SEM:
        content = await chat_completion(cfg, messages, json_mode=False, temperature=0.2)
    parsed = prompts.parse_translation_items(content, ids)
    if not parsed:
        # one strict retry
        messages.append({"role": "assistant", "content": content})
        messages.append({"role": "user", "content": "Your reply was not valid JSON. Reply again with ONLY the JSON object."})
        async with SEM:
            content = await chat_completion(cfg, messages, temperature=0.0)
        parsed = prompts.parse_translation_items(content, ids)
        if not parsed and len(batch) > 1 and depth < 2 and content.strip():
            half = (len(batch) + 1) // 2
            answers = [await _settled(again(part)) for part in (batch[:half], batch[half:])]
            errors = [a for a in answers if isinstance(a, BaseException)]
            if len(errors) == 2:
                raise errors[0]
            return {k: v for a in answers if isinstance(a, dict) for k, v in a.items()}
        if not parsed:
            raise ModelReplyError(
                "模型返回了空内容，请重试或换一个模型" if not content.strip()
                else "模型没有按要求的格式返回译文，请重试或换一个模型"
            )

    # items the model (partly) left in English, cut short, or whose formula placeholders it
    # lost, moved into the wrong count or invented, get one more, explicit try
    def _bad(b, item):
        return _item_left_english(b, item, target_lang) or _item_ph_wrong(b, item) or _item_cut_short(b, item, target_lang)

    stale = [b for b in batch if b["type"] != "code" and _bad(b, parsed.get(b["id"]))]
    if stale:
        names = ", ".join(str(b["id"]) for b in stale)
        eng = [str(b["id"]) for b in stale if _item_left_english(b, parsed.get(b["id"]), target_lang)]
        phs = [b for b in stale if _item_ph_wrong(b, parsed.get(b["id"]))]
        notes = []
        if eng:
            notes.append(
                f"Blocks {', '.join(eng)} still contain untranslated English. Translate them COMPLETELY into "
                f"{prompts.TARGET_NAMES.get(target_lang, target_lang)} — every sentence, including short trailing "
                "phrases — keeping numbers and code as they are."
            )
        short = [str(b["id"]) for b in stale if _item_cut_short(b, parsed.get(b["id"]), target_lang)]
        if short:
            notes.append(
                f"Blocks {', '.join(short)} came back much shorter than their source: parts of the text are missing. "
                "Translate them again completely, sentence by sentence, without summarising."
            )
        for b in phs:
            want = " ".join(PH_RE.findall(b["src"]))
            notes.append(
                f"Block {b['id']} must contain exactly these formula placeholders, each once, where the formula "
                f"belongs in the sentence: {want}. Do not drop, repeat or invent any."
            )
        messages.append({"role": "assistant", "content": content})
        messages.append({"role": "user", "content": (
            " ".join(notes) + f" Reply with the same JSON format, containing only ids {names}."
        )})
        try:
            async with SEM:
                again = await chat_completion(cfg, messages, json_mode=False, temperature=0.1)
            fixed = prompts.parse_translation_items(again, [b["id"] for b in stale])
            for b in stale:
                item = fixed.get(b["id"])
                if item and not _bad(b, item):
                    parsed[b["id"]] = item
        except Exception:
            pass  # keep the first answer (placeholders are then repaired below)

    def clean(text: str, src: str) -> str:
        return without_notes(tidy(text, target_lang), src, terms)

    out: dict[int, tuple[str, list[tuple[str, str]] | None]] = {}
    left_out = [b for b in batch if not parsed.get(b["id"])]
    if left_out and depth < 2:
        more = await _settled(again(left_out))
        if isinstance(more, dict):
            out.update(more)
    for b in batch:
        item = parsed.get(b["id"])
        if not item:
            continue
        sents = item.get("sentences")
        units = b.get("units")
        ph = b.get("placeholders") or []
        if b["type"] == "code":
            if not (sents and len(sents) == len(units or [])):
                # one string back instead of a list: one comment per line
                lines = [x for x in (item.get("translation") or "").split("\n") if x.strip()]
                sents = lines if len(lines) == len(units or []) else None
            if sents:
                out[b["id"]] = (code_blocks.rebuild(b["text"], b["meta"], [str(x) for x in sents]), None)
            continue
        if sents and units and len(sents) == len(units):
            sents = [repair_placeholders(clean(_same_number(u, x), u), PH_RE.findall(u)) for x, u in zip(sents, units)]
            sents = close_sentences(units, b["segs"], sents, target_lang)
            out[b["id"]] = (join_units(b["segs"], sents, target_lang), list(zip(units, sents)))
        elif sents:  # count mismatch: keep the text, drop the alignment
            text = item.get("translation") or join_units([0] * len(sents), sents, target_lang)
            out[b["id"]] = (repair_placeholders(clean(text, b["src"]), ph), None)
        elif item.get("translation") is not None:
            text = repair_placeholders(clean(item["translation"], b["src"]), ph)
            if b["type"] == "heading":
                text = same_dash(text, b["src"])
            pairs = [(b["single_unit"], text.strip())] if b.get("single_unit") else None
            out[b["id"]] = (text, pairs)
    return out


async def _settled(call):
    """Its result, or the error it ended in."""
    try:
        return await call
    except Exception as e:  # noqa: BLE001 — judged by the caller
        return e


def _same_number(src: str, tgt: str) -> str:
    """"[1] …" that is an entry of a list of references keeps the number a label would lose."""
    m = re.match(r"\[\d+\]\s*", src)
    return m.group(0) + tgt if m and tgt and not tgt.startswith("[") else tgt


def _item_cut_short(b: dict, item: dict | None, lang: str) -> bool:
    if not item or b["type"] == "code":
        return False
    sents = item.get("sentences")
    units = b.get("units")
    if sents and units and len(sents) == len(units) and any(has_words(u) and not str(x).strip() for u, x in zip(units, sents)):
        return True  # a sentence came back empty
    text = " ".join(str(x) for x in sents) if sents else item.get("translation") or ""
    return cut_short(b["src"], text, lang)


def _item_ph_wrong(b: dict, item: dict | None) -> bool:
    if not item or "{{m" not in (b.get("src") or ""):
        return False
    sents = item.get("sentences")
    units = b.get("units")
    if sents and units and len(sents) == len(units):
        return any(placeholders_wrong(u, str(x)) for u, x in zip(units, sents))
    text = item.get("translation")
    if text is None and sents:
        text = " ".join(str(x) for x in sents)
    return placeholders_wrong(b["src"], text or "")


def _item_left_english(b: dict, item: dict | None, lang: str) -> bool:
    if not item:
        return False
    sents = item.get("sentences")
    units = b.get("units")
    if sents and units and len(sents) == len(units):
        return any(left_in_english(u, str(x), lang) for u, x in zip(units, sents))
    text = item.get("translation")
    if text is None and sents:
        text = " ".join(str(x) for x in sents)
    return left_in_english(b["src"], text or "", lang)


def store_sentences(db, block_id: int, pairs: list[tuple[str, str]] | None) -> None:
    db.execute("DELETE FROM sentences WHERE block_id=?", (block_id,))
    for i, (src, tgt) in enumerate(pairs or []):
        db.execute(
            "INSERT INTO sentences (block_id, idx, src_text, tgt_text, edited) VALUES (?, ?, ?, ?, 0)",
            (block_id, i, src, tgt),
        )


def _store_translation(
    block: dict, text: str, target_lang: str, model: str, glossary_rev: int,
    pairs: list[tuple[str, str]] | None = None,
) -> None:
    ck = cache_key(block["text"], target_lang, model, glossary_rev)
    with get_db() as db:
        if not db.execute("SELECT 1 FROM blocks WHERE id=?", (block["id"],)).fetchone():
            # the page was read again while this was being translated (an update, an edit
            # to the page): the block is gone, and its replacement is translated on its own
            return
        store_sentences(db, block["id"], pairs)
        db.execute(
            "INSERT INTO translations (block_id, lang, model, prompt_ver, text, edited, cache_key)"
            " VALUES (?, ?, ?, ?, ?, 0, ?)"
            " ON CONFLICT(block_id, lang) DO UPDATE SET text=excluded.text, model=excluded.model,"
            " prompt_ver=excluded.prompt_ver, cache_key=excluded.cache_key, edited=0,"
            " updated_at=datetime('now')",
            (block["id"], target_lang, model, prompts.PROMPT_VER, text, ck),
        )


async def _run_guarded(job_id: int, doc_id: int, params: dict) -> None:
    """A job that dies (the document deleted or re-read under it, the disk full…) must not
    stay "running" for ever: the reader would show it translating with no end."""
    try:
        await run_translate_job(job_id, doc_id, params)
    except Exception as e:  # noqa: BLE001 — recorded on the job instead of killing the thread silently
        try:
            _job_update(job_id, status="error", error=explain_error(e)[:500])
        except Exception:
            pass


def running_jobs(doc_id: int | None = None) -> list[dict]:
    with get_db() as db:
        rows = db.execute(
            "SELECT * FROM jobs WHERE status IN ('pending','running')" + (" AND doc_id=?" if doc_id else "") + " ORDER BY id",
            (doc_id,) if doc_id else ()).fetchall()
    return [dict(r) for r in rows]


_starting = threading.Lock()


def start_translate_job(doc_id: int, params: dict) -> int:
    blocks = select_blocks(doc_id, params.get("scope", "doc"), params.get("page_no"), params.get("block_ids"))
    with _starting:
        if params.get("scope", "doc") == "doc":
            # the whole document is being translated already: once is enough (and paid for once)
            for j in running_jobs(doc_id):
                mine = json.loads(j["params_json"] or "{}")
                if j["kind"] == "translate" and mine.get("scope", "doc") == "doc" and bool(mine.get("force")) >= bool(params.get("force")) \
                        and mine.get("target_lang") == params.get("target_lang") \
                        and bool(mine.get("only_missing")) <= bool(params.get("only_missing")):
                    return j["id"]
        job_id = create_job(doc_id, "translate", len(blocks), params)
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(_run_guarded(job_id, doc_id, params))
    except RuntimeError:
        # no running loop (sync context) — run in a fresh loop on a thread

        def _runner():
            asyncio.run(_run_guarded(job_id, doc_id, params))

        threading.Thread(target=_runner, daemon=True).start()
    return job_id
