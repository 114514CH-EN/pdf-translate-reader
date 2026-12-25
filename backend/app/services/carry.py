"""A translation that was made for a whole block, taken apart for the paragraphs the block is now.

A newer extractor may see three paragraphs where an older one saw one block. What was
translated (and paid for) stays: with the pairs of sentences that came with the translation
the cuts are known; without them they are looked for among the ends of sentences, where the
lengths, the formulas and the numbers fit best."""
from __future__ import annotations

import re

from .sentence_split import sentence_units

STALE = "stale"  # cache_key of a kept translation that should be made again when the reader agrees

_PH = re.compile(r"\{\{m\d+\}\}")
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_NAME = re.compile(r"\b[A-Z][A-Za-z]*[A-Z][A-Za-z]*\b|\b[A-Z][a-z]{2,}\b")
_SUBS = str.maketrans("₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹", "01234567890123456789")


def as_printed(meta: dict, text: str, translation: str | None) -> bool:
    """A block that stays as printed (meta.keep) and that nobody has had translated since."""
    if not meta.get("keep"):
        return False
    t = compact(_PH.sub("", translation or ""))
    return not t or t in (compact(text), compact(_PH.sub("", meta.get("ph") or "")))


def compact(text: str) -> str:
    """Letters and digits only in the order they come: line breaks, spaces and the way an
    exponent is written differ from one extractor to the next."""
    return "".join((text or "").translate(_SUBS).split()).lower()


def by_pairs(parts: list[str], pairs: list[tuple[str, str]]) -> list[list[tuple[str, str]]] | None:
    """The pairs (source sentence, translation) of each paragraph; None when a sentence crosses a border."""
    out: list[list[tuple[str, str]]] = []
    left = list(pairs)
    for part in parts:
        want, got, mine = compact(part).replace("-", ""), "", []
        while left and len(got) < len(want):
            got += compact(left[0][0]).replace("-", "")
            mine.append(left.pop(0))
        if got != want:
            return None
        out.append(mine)
    return out if not left else None


# "1.2:", "(a)", "Task 3", "图 4": what a paragraph can begin with in both languages
_LABEL = re.compile(r"^\W*((?:\d+(?:\.\d+)*|[A-Za-z]|[ivx]{1,4})(?=[.:)、：）](?!\d))|(?:[^\W\d_]+\s*)?\d+(?:\.\d+)*(?=\s*[.:：、)）](?!\d)))")


def _label(text: str) -> str:
    """The number (or letter) in front of a paragraph, without its word."""
    m = _LABEL.match(text.strip())
    if not m:
        return ""
    num = re.search(r"\d+(?:\.\d+)*$", m.group(1))
    return num.group(0) if num else m.group(1).lower()


def _units(translation: str) -> list[tuple[int, str]]:
    """Its sentences, also cut behind a colon: "任务 1：1.1：…" can be a title and a paragraph."""
    out: list[tuple[int, str]] = []
    for seg, s in sentence_units(translation):
        rest = s
        while True:
            m = re.match(r"[^：:]{1,40}(?:：|:(?=\s|$|[\u4e00-\u9fff]))", rest)
            if not m or not rest[m.end():].strip():
                break
            out.append((seg, m.group(0).strip()))
            rest = rest[m.end():].strip()
        out.append((seg, rest))
    return out


def _joined(sents: list[tuple[int, str]]) -> str:
    text, last = "", None
    for seg, s in sents:
        if last is not None:
            text += "\n" if seg != last else " " if re.search(r"[A-Za-z0-9.,;:!?)]$", text) and re.match(r"[A-Za-z(]", s) else ""
        text += s
        last = seg
    return text.strip()


def by_fit(parts: list[str], translation: str) -> tuple[list[str], bool] | None:
    """(a piece of the translation for each paragraph, whether that is certain). ``parts``: the
    paragraphs with their formulas as {{mN}}, numbered as in the translation."""
    sents = _units(translation)
    n, k = len(sents), len(parts)
    if n < k:
        return None
    total_t = sum(len(s) for _, s in sents) or 1
    total_p = sum(len(p) for p in parts) or 1
    traits = lambda t: (set(_PH.findall(t)), set(_NUMBER.findall(_PH.sub(" ", t))), set(_NAME.findall(_PH.sub(" ", t))))  # noqa: E731
    want = [traits(p) for p in parts]
    have = [traits(s) for _, s in sents]
    everywhere = traits(translation)
    labels = [_label(p) for p in parts]
    marks = [_label(s) for _, s in sents]

    def cost(j: int, a: int, b: int) -> float:
        size = sum(len(s) for _, s in sents[a:b]) / total_t
        c = 6.0 * abs(size - len(parts[j]) / total_p)
        got = [set().union(*(h[i] for h in have[a:b])) for i in range(3)]
        for i, w in enumerate((4.0, 1.2, 0.8)):
            c += w * (len((want[j][i] & everywhere[i]) - got[i]) + len(got[i] - want[j][i]) * (1.0 if i == 0 else 0.4))
        if marks[a] != labels[j]:
            c += 5.0 * bool(labels[j]) + 2.5 * bool(marks[a])
        if parts[j].rstrip().endswith((":", "：")) != sents[b - 1][1].endswith((":", "：")):
            c += 1.0
        return c

    best = [[1e9] * (n + 1) for _ in range(k + 1)]
    back = [[0] * (n + 1) for _ in range(k + 1)]
    best[0][0] = 0.0
    for j in range(1, k + 1):
        for b in range(j, n - (k - j) + 1):
            for a in range(j - 1, b):
                if best[j - 1][a] < 1e9:
                    c = best[j - 1][a] + cost(j - 1, a, b)
                    if c < best[j][b]:
                        best[j][b], back[j][b] = c, a
    cuts = [n]
    for j in range(k, 0, -1):
        cuts.append(back[j][cuts[-1]])
    cuts.reverse()
    pieces = [sents[a:b] for a, b in zip(cuts, cuts[1:])]
    ratio = total_t / total_p
    sure = True
    for j, (p, piece) in enumerate(zip(parts, pieces)):
        text = "".join(s for _, s in piece)
        r = len(text) / max(1, len(p)) / ratio
        # (a title of two words may well be three times as long in the other language)
        if (len(p) >= 30 and not 0.5 <= r <= 2.0) or set(_PH.findall(text)) != want[j][0] & everywhere[0]:
            sure = False
    return [_joined(p) for p in pieces], sure


def _inside(a: list | None, b: list | None) -> bool:
    if not a or not b:
        return True
    x, y = (a[0] + a[2]) / 2, (a[1] + a[3]) / 2
    return b[0] - 1 <= x <= b[2] + 1 and b[1] - 1 <= y <= b[3] + 1


def refit(text: str, olds: dict[str, dict], news: list[dict], place: dict[str, str]) -> tuple[str, bool]:
    """A kept translation with the formulas of the new reading in place of the old ones.

    ``olds``: old formula id → its run; ``news``: the runs the text has to contain now, each
    once; ``place``: old id → new id where both are at the same spot. What used to be plain
    text may be (part of) a formula now: "ABA{{m66}} BC" becomes "{{m2}}", which is found by
    writing the old formulas out as the characters they were and looking for the new one.
    Returns (text, whether every formula is there exactly once).
    """
    want = [n["id"] for n in news]
    # the text as characters; each knows whether it stood for an old formula
    chars: list[tuple[str, str | None]] = []
    pos = 0
    for m in _PH.finditer(text):
        chars += [(c, None) for c in text[pos:m.start()]]
        old = m.group(0)[2:-2]
        chars += [(c, old) for c in (olds.get(old, {}).get("text") or "\x00")]
        pos = m.end()
    chars += [(c, None) for c in text[pos:]]
    keep = [i for i, (c, _) in enumerate(chars) if not c.isspace()]
    flat = "".join(chars[i][0] for i in keep).translate(_SUBS)
    taken: list[tuple[int, int, str]] = []  # in ``chars``: from, to, new id
    free = lambda a, b: all(b <= x or a >= y for x, y, _ in taken)  # noqa: E731
    latin = lambda k: 0 <= k < len(flat) and flat[k].isascii() and flat[k].isalnum()  # noqa: E731
    for n in sorted(news, key=lambda n: -len("".join((n.get("text") or "").split()))):
        needle = "".join((n.get("text") or "").split()).translate(_SUBS)
        if not needle:
            continue
        hits = []
        at = flat.find(needle)
        while at >= 0:
            a, b = keep[at], keep[at + len(needle) - 1] + 1
            whole = not (latin(at - 1) and needle[0].isalnum() and chars[keep[at - 1]][1] is None and chars[a][1] is None) \
                and not (latin(at + len(needle)) and needle[-1].isalnum() and chars[b - 1][1] is None and chars[keep[at + len(needle)]][1] is None)
            if whole and free(a, b):
                here = {o for _, o in chars[a:b] if o}
                hits.append((0 if any(place.get(o) == n["id"] for o in here) else 1 if not here else 2, a, b))
            at = flat.find(needle, at + 1)
        if hits:
            # the occurrence at the same spot; else the first one, as the original has them
            _, a, b = min(hits)
            taken.append((a, b, n["id"]))
    done = {t[2] for t in taken}
    # formulas that are not to be found by their characters stay where the old one was
    k = 0
    while k < len(chars):
        old = chars[k][1]
        e = k + 1
        while old and e < len(chars) and chars[e][1] == old:
            e += 1
        if old and free(k, e):
            new = place.get(old)
            if new in want and new not in done:
                taken.append((k, e, new))
                done.add(new)
            elif any(_inside(olds.get(old, {}).get("bbox"), n.get("bbox")) for n in news):
                taken.append((k, e, ""))  # a piece of a formula that is in the text already
            # else: plain text now (the point of "0.1"): its characters stand there
        k = e
    out, pos = "", 0
    for a, b, new in sorted(taken):
        if a < pos:
            continue
        out += "".join(c for c, _ in chars[pos:a])
        out += "{{" + new + "}}" if new else ""
        pos = b
    out += "".join(c for c, _ in chars[pos:])
    out = re.sub(r"[ \t]{2,}", " ", out.replace("\x00", "")).strip()
    return out, sorted(x[2:-2] for x in _PH.findall(out)) == sorted(want)
