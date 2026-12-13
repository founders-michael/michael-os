"""Michael may state a clock time only if a tool result or the user gave it (E6).

Session times come from the deterministic planner (prepare_schedule_proposal) and every other time from the
user's saved records, already formatted on their clock. A time the model made up — "I'd put the essay at
9:00 AM" when the planner said nothing of the sort — reads as a schedule the planner produced. So a reply
stating a clock time that no source contains is treated like an unsupported figure: retried once with the
grounding note, then withheld (agent._finish_turn).

Matching is by minute of the day: "21:00" and "9:00 PM" are the same time. A time in a reply needs minutes or an
am/pm marker to count, so "3 tasks" is not one; without a marker, "9:00" may be morning or evening and stands for
both. A duration written like a time ("1:30 hours", "0:45 min") is not a clock time. UTC instants in a source
("2026-12-08T08:30:00Z") are not sources: their clock is not the user's, and a model reading one off would state the
wrong time.

People give times as bare hours too ("at 9", "around 7", "from 9 to 11", "9 o'clock"), in what they type and in
what they saved ("Gym at 7"). A bare hour after a time word in a source is a source, for either half of the day, so
"9:00 AM" may repeat the user's "at 9"; a bare number without one ("3 tasks") or with a unit ("by 5%") is not.

The eval harness scores answers with the same functions, so a run and production agree on what a time is.
"""
from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from app.orchestration.text import js_json

ISO_INSTANT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?")
# Clock times as people write them: "9:30", "09:30 AM", "9am", "9 p.m.", "21:00".
CLOCK = re.compile(r"(?<![\d:.])(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)?(?![\w:])", re.IGNORECASE)
# After an H:MM with no am/pm, a duration word: "1:30 hours" is how long, not when.
DURATION_AFTER = re.compile(r"\s*(?:h|hrs?|hours?|mins?|minutes?)\b", re.IGNORECASE)
# A bare hour given as a time: after a time word ("at 9", "around 7", "by 5", "from 9 to 11", "between 9 and 11"), or
# with "o'clock". Never followed by minutes, a decimal or am/pm, which CLOCK reads itself.
_HOUR = r"(\d{1,2})(?!\.\d)(?![\w:%])(?!\s*[ap]\.?m\b)"
STATED_HOUR = re.compile(
    rf"\b(?:at|around|by|from|until|till|before|after|between)\s+{_HOUR}(?:\s*(?:-|–|to|and)\s*{_HOUR})?|\b(\d{{1,2}})\s*o['’]?clock\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class TimeContainment:
    contained: bool
    # As the reply wrote them. Logged only as a count: they may echo user data.
    invented: list[str]


def _minutes_of(hour: int, minute: int, meridiem: str | None) -> set[int]:
    """The minutes of the day a time could mean: one with am/pm, both halves of the day for 0–11 without."""
    if meridiem:
        if not 1 <= hour <= 12:
            return set()
        evening = meridiem.lower().startswith("p")
        return {((hour % 12) + (12 if evening else 0)) * 60 + minute}
    if hour > 23:
        return set()
    return {hour * 60 + minute, ((hour + 12) % 24) * 60 + minute} if hour < 12 else {hour * 60 + minute}


def _times(text: str) -> Iterator[tuple[re.Match[str], set[int]]]:
    """Each clock time in `text` with the minutes of the day it could mean; bare numbers and durations skipped."""
    cleaned = ISO_INSTANT.sub(" ", text)
    for match in CLOCK.finditer(cleaned):
        hour_text, minute_text, meridiem = match.groups()
        if not minute_text and not meridiem:
            continue
        if not meridiem and DURATION_AFTER.match(cleaned, match.end()):
            continue
        minutes = _minutes_of(int(hour_text), int(minute_text or 0), meridiem)
        if minutes:
            yield match, minutes


def clock_times(text: str) -> list[set[int]]:
    """Each clock time in `text` as the minutes of the day it could mean."""
    return [minutes for _, minutes in _times(text)]


def stated_hours(text: str) -> set[int]:
    """The minutes of the day of every bare hour `text` gives as a time ("at 9" → 9:00 and 21:00)."""
    allowed: set[int] = set()
    for match in STATED_HOUR.finditer(ISO_INSTANT.sub(" ", text)):
        for hour_text in match.groups():
            if hour_text is not None:
                allowed |= _minutes_of(int(hour_text), 0, None)
    return allowed


def invented_times(text: str, sources: list[Any]) -> list[str]:
    """Clock times in `text` that no source contains, as `text` wrote them."""
    allowed: set[int] = set()
    for source in sources:
        source_text = source if isinstance(source, str) else js_json(source)
        for minutes in clock_times(source_text):
            allowed |= minutes
        allowed |= stated_hours(source_text)
    return [match.group(0).strip().rstrip(".") for match, minutes in _times(text) if not minutes & allowed]


def check_time_containment(text: str, sources: list[Any]) -> TimeContainment:
    invented = invented_times(text, sources)
    return TimeContainment(contained=not invented, invented=invented)
