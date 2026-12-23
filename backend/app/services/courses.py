"""课程: which course and which week a handout belongs to."""
from __future__ import annotations

import re
from datetime import date, timedelta

_CN = {c: i for i, c in enumerate("零一二三四五六七八九十")}
_WEEK = re.compile(
    r"(?<![a-z])(?:week|wk|w)[\s_\-.]*0*(\d{1,2})(?!\d)|第\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*周", re.I)


def _chinese(s: str) -> int:
    if "十" in s:
        a, b = s.split("十", 1)
        return (_CN.get(a, 1) if a else 1) * 10 + (_CN.get(b, 0) if b else 0)
    return _CN.get(s, 0)


def guess_week(name: str) -> int | None:
    """"Week 3 Tutorial.pdf", "EE201_wk03", "第三周/讲义.pdf" → 3. The innermost mention counts."""
    found = None
    for m in _WEEK.finditer(name or ""):
        n = int(m.group(1)) if m.group(1) else int(m.group(2)) if m.group(2).isdigit() else _chinese(m.group(2))
        if 0 < n <= 60:
            found = n
    return found


def monday(v: str | None) -> str | None:
    """The Monday of the week a date is in (week 1 may be given by any of its days)."""
    if not v:
        return None
    d = date.fromisoformat(str(v))
    return (d - timedelta(days=d.weekday())).isoformat()


def week_dates(start_on: str | None, week: int | None) -> tuple[str, str] | None:
    if not start_on or not week:
        return None
    a = date.fromisoformat(start_on) + timedelta(weeks=week - 1)
    return a.isoformat(), (a + timedelta(days=6)).isoformat()


def natural(title: str) -> list:
    """Sort key: "Lecture 2" before "Lecture 10"."""
    return [(0, int(x), "") if x.isdigit() else (1, 0, x) for x in re.split(r"(\d+)", title.lower()) if x]
