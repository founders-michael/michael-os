"""Deterministic reading of a what-if question (PR 3, Feature B).

Turns "What if I spend 10 hours a week learning AI?" into structured assumptions: an activity, the time a week
it would take, and for how many weeks. Used when no model may read the text, and as the referee for a model's
answer: `stated_minutes` lists every weekly amount the text supports, so a model value outside it is dropped and
asked for instead of shown as if the person had said it. Nothing here guesses: a missing amount is a question.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

NUMBER_WORDS = {
    "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
    "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "half": 0.5,
}
_NUM = r"(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|half)"
_UNIT = r"(hours?|hrs?|h|minutes?|mins?|m)"
_FLAGS = re.IGNORECASE
_DURATION = re.compile(rf"\b{_NUM}\s*{_UNIT}\b(?:\s+(?:and\s+)?(?:a\s+)?(half))?", _FLAGS)
_PER = r"(?:a|per|each|every)\s+(day|week|weekday)"
_DURATION_PER = re.compile(rf"\b{_NUM}\s*{_UNIT}\s+(?:of\s+\w+\s+)?{_PER}\b", _FLAGS)
_DURATION_DAILY = re.compile(rf"\b{_NUM}\s*{_UNIT}\s+(daily|nightly|weekly)\b", _FLAGS)
_DAYS_A_WEEK = re.compile(rf"\b{_NUM}\s+(?:days?|times|sessions?)\s+(?:a|per|each)\s+week\b", _FLAGS)
_EVERY_DAY = re.compile(r"\b(every\s*day|each\s+day|daily|every\s+morning|every\s+evening|every\s+night)\b", _FLAGS)
_WEEKDAYS = re.compile(r"\b(every\s+weekday|on\s+weekdays|weekdays)\b", _FLAGS)
_FOR_PERIOD = re.compile(rf"\bfor\s+(?:the\s+next\s+)?{_NUM}\s+(weeks?|months?)\b", _FLAGS)
_LEADING = re.compile(r"^\s*(?:what\s+if\s+i|what\s+happens\s+if\s+i|can\s+i|could\s+i|should\s+i|if\s+i|i\s+want\s+to|i'd\s+like\s+to)\s+", _FLAGS)
_VERBS = re.compile(r"^\s*(?:spend|spent|put|dedicate|invest|commit|do|start|begin|add|take\s+on)\s+", _FLAGS)
_FILLER = re.compile(r"\b(?:on|to|for|of|doing|in)\s*$", _FLAGS)
MAX_WEEKS = 52
DEFAULT_WEEKS = 12
MAX_MINUTES_PER_WEEK = 70 * 60


def _number(token: str) -> float:
    token = token.lower()
    return float(NUMBER_WORDS[token]) if token in NUMBER_WORDS else float(token)


def _minutes(amount: str, unit: str, half: str | None = None) -> int:
    value = _number(amount) + (0.5 if half else 0)
    return round(value * 60) if unit.lower().startswith("h") else round(value)


@dataclass
class Reading:
    title: str | None = None
    minutes_per_week: int | None = None
    sessions_per_week: int | None = None
    minutes_per_session: int | None = None
    weeks: int | None = None
    questions: list[str] = field(default_factory=list)


def _title(text: str) -> str | None:
    cleaned = text.strip().rstrip("?.! ")
    for pattern in (_DURATION_PER, _DURATION_DAILY, _DAYS_A_WEEK, _FOR_PERIOD, _EVERY_DAY, _WEEKDAYS, _DURATION):
        cleaned = pattern.sub(" ", cleaned)
    cleaned = _LEADING.sub("", cleaned)
    cleaned = _VERBS.sub("", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,;-")
    cleaned = _FILLER.sub("", cleaned).strip(" ,;-")
    cleaned = re.sub(r"^(?:on|to|for|of|doing)\s+", "", cleaned, flags=_FLAGS)
    cleaned = re.sub(r"^(?:a|an|the)\s+", "", cleaned, flags=_FLAGS)
    if len(cleaned) < 2:
        return None
    return (cleaned[0].upper() + cleaned[1:])[:80]


def read(text: str) -> Reading:
    """One activity's assumptions from the text; missing amounts become questions."""
    reading = Reading(title=_title(text))
    per = _DURATION_PER.search(text)
    daily = _DURATION_DAILY.search(text)
    days_a_week = _DAYS_A_WEEK.search(text)
    if days_a_week:
        reading.sessions_per_week = min(7, max(1, round(_number(days_a_week.group(1)))))
    elif _WEEKDAYS.search(text):
        reading.sessions_per_week = 5
    elif _EVERY_DAY.search(text):
        reading.sessions_per_week = 7
    if per:
        minutes = _minutes(per.group(1), per.group(2))
        period = per.group(3).lower()
        if period == "week":
            reading.minutes_per_week = minutes
        else:
            reading.minutes_per_session = minutes
            reading.sessions_per_week = reading.sessions_per_week or (5 if period == "weekday" else 7)
    elif daily:
        minutes = _minutes(daily.group(1), daily.group(2))
        if daily.group(3).lower() == "weekly":
            reading.minutes_per_week = minutes
        else:
            reading.minutes_per_session = minutes
            reading.sessions_per_week = reading.sessions_per_week or 7
    else:
        duration = _DURATION.search(text)
        if duration and reading.sessions_per_week:
            reading.minutes_per_session = _minutes(duration.group(1), duration.group(2), duration.group(3))
    if reading.minutes_per_week is None and reading.minutes_per_session and reading.sessions_per_week:
        reading.minutes_per_week = reading.minutes_per_session * reading.sessions_per_week
    period = _FOR_PERIOD.search(text)
    if period:
        count = _number(period.group(1))
        reading.weeks = min(MAX_WEEKS, max(1, round(count * (4 if period.group(2).lower().startswith("month") else 1))))
    if reading.minutes_per_week is not None and not 15 <= reading.minutes_per_week <= MAX_MINUTES_PER_WEEK:
        reading.minutes_per_week = None
    if reading.minutes_per_week is None:
        reading.questions.append("How long each time?" if reading.sessions_per_week else "How many hours a week would it take?")
    if reading.title is None:
        reading.questions.append("What would you spend the time on?")
    return reading


def stated_minutes(text: str) -> set[int]:
    """Every weekly amount the text supports: a stated weekly figure, or a stated duration times stated days."""
    amounts: set[int] = set()
    reading = read(text)
    if reading.minutes_per_week:
        amounts.add(reading.minutes_per_week)
    durations = [_minutes(match.group(1), match.group(2), match.group(3)) for match in _DURATION.finditer(text)]
    days = {7} if _EVERY_DAY.search(text) else set()
    if _WEEKDAYS.search(text):
        days.add(5)
    days |= {min(7, max(1, round(_number(match.group(1))))) for match in _DAYS_A_WEEK.finditer(text)}
    for duration in durations:
        amounts.add(duration)
        amounts |= {duration * count for count in days}
    return {amount for amount in amounts if 15 <= amount <= MAX_MINUTES_PER_WEEK}


def stated_weeks(text: str) -> set[int]:
    weeks: set[int] = set()
    for match in _FOR_PERIOD.finditer(text):
        count = _number(match.group(1))
        weeks.add(min(MAX_WEEKS, max(1, round(count * (4 if match.group(2).lower().startswith("month") else 1)))))
    return weeks


def interpret(text: str) -> dict[str, Any]:
    """The rules' answer: one commitment, with questions for whatever the text did not state."""
    reading = read(text)
    commitment = {
        "title": reading.title or "New commitment",
        "minutesPerWeek": reading.minutes_per_week,
        "weeks": reading.weeks or DEFAULT_WEEKS,
        "weeksStated": reading.weeks is not None,
    }
    questions = list(reading.questions)
    if reading.weeks is None:
        questions.append(f"For how long? It is set to {DEFAULT_WEEKS} weeks until you change it.")
    return {"commitments": [commitment], "questions": questions[:4]}
