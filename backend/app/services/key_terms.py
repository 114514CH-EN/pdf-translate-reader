"""One rendering for each term of a document.

A document is translated in batches, several at a time, and none of them sees what the others
wrote: "drain valve" came out in three different ways in one document. The phrases that keep
coming back are found here, without the model; one short request then settles how each of them
is translated, and every batch is told so.
"""
from __future__ import annotations

import json
import re

from . import prompts

MOST = 40

_WORD = re.compile(r"[A-Za-z][A-Za-z'’]*(?:-[A-Za-z][A-Za-z'’]*)*")
# phrases neither start nor end with one of these, and have none of them inside
_PLAIN = frozenset(
    "a an the this that these those it its he she they them their there here we us our you your i my me his her "
    "and or nor but if then than so as at by for from in into of off on onto out over per to under up upon via with within "
    "without about above across after against along among around before behind below between beyond down during since "
    "through toward towards until while where when which who whom whose what why how is are was were be been being am do "
    "does did done doing have has had having can could may might must shall should will would not no yes only also just "
    "even still yet very more most much many few less least some any each every all both either neither other another "
    "such same own one two three four five six seven eight nine ten first second third last next new old good "
    "following given using used use uses see show shown shows give gives take takes find finds make makes get gets let "
    "write state explain describe discuss compare choose calculate compute determine plot draw mark note say says "
    "however therefore hence thus because although though again too now once et al ie eg etc vs "
    "figure fig table section chapter page question task part step example equation".split())


def _norm(word: str) -> str:
    w = word.lower().replace("’", "'")
    return w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith(("ss", "us", "is")) else w


def candidates(texts: list[str], known: set[str] = frozenset(), most: int = MOST) -> list[str]:
    """Phrases of two to four words that come back in several blocks, the most frequent first.
    ``known`` (lower case): the glossary has them already."""
    count: dict[tuple, int] = {}
    where: dict[tuple, set[int]] = {}
    shown: dict[tuple, dict[str, int]] = {}
    for i, text in enumerate(texts):
        # a phrase does not reach over punctuation or a formula
        for part in re.split(r"[.,;:!?()\[\]{}|/\"“”•·=+*<>\d]+|\s[–—-]+\s", re.sub(r"\{\{m\d+\}\}", " ; ", text)):
            words = _WORD.findall(part)
            for a in range(len(words)):
                for n in range(2, 5):
                    ws = words[a:a + n]
                    if len(ws) < n or ws[-1].lower() in _PLAIN or len(ws[-1]) < 3:
                        continue
                    if any(w.lower() in _PLAIN or len(w) < 2 for w in ws):
                        break
                    key = tuple(_norm(w) for w in ws)
                    count[key] = count.get(key, 0) + 1
                    where.setdefault(key, set()).add(i)
                    form = " ".join(ws)
                    forms = shown.setdefault(key, {})
                    forms[form] = forms.get(form, 0) + 1
    keys = [k for k, n in count.items() if n >= 3 and len(where[k]) >= 2]
    # "gain margin" inside "phase and gain margin plot": only if it also stands by itself
    keys = [k for k in keys if not any(
        len(o) > len(k) and count[o] >= count[k] and any(o[i:i + len(k)] == k for i in range(len(o) - len(k) + 1)) for o in keys)]
    keys.sort(key=lambda k: (-count[k], k))
    out = []
    for k in keys:
        # as it is written most of the time; in lower case, if it ever is
        form = max(shown[k].items(), key=lambda f: (f[0] == f[0].lower(), f[1]))[0]
        if form.lower() not in known:
            out.append(form)
    return out[:most]


def messages(phrases: list[str], *, target_lang: str, title: str, domain: str | None, summary: str | None,
             glossary: list[dict]) -> list[dict]:
    tgt = prompts.TARGET_NAMES.get(target_lang, target_lang)
    system = (
        f"A document is about to be translated into {tgt} in several parts by different translators. You settle its "
        "terminology first, so that all parts agree. For each phrase that is a technical term or a fixed name of something "
        f"in this document, give the ONE {tgt} rendering a specialist in the field would use. Leave out phrases that are "
        "ordinary wording. No explanations, no alternatives, nothing in brackets. "
        'Output STRICT JSON: {"terms":[{"src": "...", "tgt": "..."}]}.'
    )
    user = f"Document: {title!r}. Domain: {domain or 'unknown'}."
    if summary:
        user += f"\nAbout: {summary[:600]}"
    if glossary:
        user += "\nAlready settled (stay in line with these): " + "; ".join(f"{t['src_term']} = {t['tgt_term']}" for t in glossary[:30])
    user += "\n\nPhrases:\n" + "\n".join(f"- {p}" for p in phrases)
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def parse(content: str, phrases: list[str]) -> list[dict]:
    asked = {p.lower(): p for p in phrases}
    out = []
    for t in prompts.parse_terms_response(content):
        src = asked.pop(t["src_term"].lower(), None)
        tgt = re.sub(r"\s*[（(][^（()）]*[)）]\s*$", "", t["tgt_term"]).strip()
        if src and tgt and len(tgt) <= 60 and not re.search(r"[/;；\n]", tgt):
            out.append({"src": src, "tgt": tgt})
    return out


def dumps(terms: list[dict], lang: str) -> str:
    return json.dumps({"lang": lang, "terms": terms}, ensure_ascii=False)


def loads(raw: str | None, lang: str) -> list[dict] | None:
    """None: not settled yet (for this language)."""
    try:
        d = json.loads(raw or "")
        return d["terms"] if d.get("lang") == lang else None
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def in_text(terms: list[dict], text: str, known: set[str] = frozenset()) -> list[dict]:
    low = " ".join(text.lower().split())
    return [t for t in terms if t["src"].lower() not in known and t["src"].lower() in low]
