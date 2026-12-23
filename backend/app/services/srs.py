"""When to ask something again: FSRS-4.5 (the open Free Spaced Repetition Scheduler) with its
published default weights.

A card has a *stability* — the number of days after which the chance of still recalling it has
fallen to 90 % — and a *difficulty* from 1 to 10. Asking it when that day comes, and only then,
is what keeps a growing pile of cards down to a few minutes a day.
"""
from __future__ import annotations

import math

AGAIN, HARD, GOOD, EASY = 1, 2, 3, 4

W = (0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461,
     2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755)
DECAY = -0.5
FACTOR = 19 / 81
#: longest wait: a course lasts a term, an exam comes before the year is over
MAX_DAYS = 120


def recall(elapsed: float, stability: float) -> float:
    """Chance of recalling a card ``elapsed`` days after it was last asked."""
    return (1 + FACTOR * max(0.0, elapsed) / max(stability, 0.01)) ** DECAY


def _difficulty(d: float) -> float:
    return min(10.0, max(1.0, d))


def first(grade: int) -> tuple[float, float]:
    return W[grade - 1], _difficulty(W[4] - (grade - 3) * W[5])


def after(stability: float, difficulty: float, elapsed: float, grade: int) -> tuple[float, float]:
    """(stability, difficulty) once the card has been asked again and answered with ``grade``."""
    r = recall(elapsed, stability)
    d = _difficulty(W[7] * W[4] + (1 - W[7]) * (difficulty - W[6] * (grade - 3)))
    if grade == AGAIN:
        s = W[11] * difficulty ** -W[12] * ((stability + 1) ** W[13] - 1) * math.exp(W[14] * (1 - r))
        return max(0.1, min(s, stability)), d
    gain = math.exp(W[8]) * (11 - difficulty) * stability ** -W[9] * (math.exp(W[10] * (1 - r)) - 1)
    if grade == HARD:
        gain *= W[15]
    elif grade == EASY:
        gain *= W[16]
    return stability * (1 + gain), d


def wait_days(stability: float, grade: int, spread: float = 0.0) -> int:
    """Whole days until the next time. ``spread`` (-1 … 1) moves longer waits by up to 8 %, so
    that cards made on one day do not all come back on one day."""
    if grade == AGAIN:
        return 1
    days = stability * (1 + 0.08 * spread) if stability >= 4 else stability
    return int(min(MAX_DAYS, max(1, round(days))))
