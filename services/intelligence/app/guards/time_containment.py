"""Michael may state a clock time only if a tool result or the user gave it (E6).

Session times come from the deterministic planner (prepare_schedule_proposal) and every other time from the
user's saved records, already formatted on their clock. A time the model made up — "I'd put the essay at
9:00 AM" when the planner said nothing of the sort — reads as a schedule the planner produced. So a reply
stating a clock time that no source contains is treated like an unsupported figure: retried once with the
grounding note, then withheld (agent._finish_turn).

Matching is by minute of the day: "21:00" and "9:00 PM" are the same time. A time needs minutes or an am/pm
marker to count, so "3 tasks" is not one; without a marker, "9:00" may be morning or evening and stands for
both. UTC instants in a source ("2026-12-08T08:30:00Z") are not sources: their clock is not the user's, and a
model reading one off would state the wrong time.

The eval harness scores answers with the same functions, so a run and production agree on what a time is.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from app.orchestration.text import js_json

ISO_INSTANT = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?")
# Clock times as people write them: "9:30", "09:30 AM", "9am", "9 p.m.", "21:00".
CLOCK = re.compile(r"(?<![\d:.])(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)?(?![\w:])", re.IGNORECASE)


@dataclass(frozen=True)
class TimeContainment:
    contained: bool
    # As the reply wrote them. Logged only as a count: they may echo user data.
    invented: list[str]


def clock_times(text: str) -> list[set[int]]:
    """Each clock time in `text` as the minutes of the day it could mean."""
    found: list[set[int]] = []
    for hour_text, minute_text, meridiem in CLOCK.findall(ISO_INSTANT.sub(" ", text)):
        if not minute_text and not meridiem:
            continue
        hour, minute = int(hour_text), int(minute_text or 0)
        if meridiem:
            if not 1 <= hour <= 12:
                continue
            evening = meridiem.lower().startswith("p")
            found.append({((hour % 12) + (12 if evening else 0)) * 60 + minute})
        elif hour <= 23:
            found.append({hour * 60 + minute, ((hour + 12) % 24) * 60 + minute} if hour < 12 else {hour * 60 + minute})
    return found


def invented_times(text: str, sources: list[Any]) -> list[str]:
    """Clock times in `text` that no source contains, as `text` wrote them."""
    allowed: set[int] = set()
    for source in sources:
        for minutes in clock_times(source if isinstance(source, str) else js_json(source)):
            allowed |= minutes
    invented = []
    for match in CLOCK.finditer(ISO_INSTANT.sub(" ", text)):
        candidates = clock_times(match.group(0))
        if candidates and not candidates[0] & allowed:
            invented.append(match.group(0).strip().rstrip("."))
    return invented


def check_time_containment(text: str, sources: list[Any]) -> TimeContainment:
    invented = invented_times(text, sources)
    return TimeContainment(contained=not invented, invented=invented)
