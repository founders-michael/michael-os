"""Preference proposals from evidence (Phase 6, extended by PR 3 E8).

Deterministic, no model: the rules and thresholds are published in
`shared/intelligence/feedback.json`. The input is one user's counts — applied
plan outcomes per local start hour, the lengths of their completed focus
sessions, and their habits' check-ins per weekday under request-local refs.
Nothing identifies the user, a task, a habit or a date. A proposal is only
ever shown to the user, with its evidence and a confidence label, and is
applied by the Next.js server when — and only when — they press Apply.

Three rules:

- AVOID_DAY_PART: when the user keeps removing the sessions the planner puts
  in one part of the day while keeping most of the others, propose that the
  planner stop using that part (by moving the edge of their availability).
  Both conditions matter: removing everything says nothing about the time of day.
- FOCUS_LENGTH: when most completed focus sessions last about the same time,
  and that time differs clearly from the session length the planner uses,
  propose planning sessions of that length.
- HABIT_WEEKDAY: when a habit is almost never done on one of its scheduled
  weekdays but mostly done on the others, propose dropping that weekday.

Confidence is a label for how much evidence there is (medium at the minimum,
high at `highAtMultiple` times it) — never a probability. Evidence whose
newest item is older than `freshnessDays` proposes nothing: what the user did
two months ago may no longer be how they work.
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from statistics import median
from typing import Any

from app.shared import load_shared_json


@dataclass(frozen=True)
class ProposalModel:
    version: str
    day_parts: dict[str, dict[str, Any]]
    min_in: int
    min_share_in: float
    min_outside: int
    max_share_outside: float
    freshness_days: int
    high_at_multiple: float
    focus: dict[str, Any]
    habit: dict[str, Any]


@lru_cache(maxsize=1)
def model() -> ProposalModel:
    data = load_shared_json("intelligence/feedback.json")
    if data.get("schemaVersion") != 1:
        raise ValueError("unsupported feedback schema")
    proposals = data["proposals"]
    rule = proposals["avoidDayPart"]
    return ProposalModel(
        version=data["modelVersion"], day_parts=rule["dayParts"],
        min_in=int(rule["minProposedInPart"]), min_share_in=float(rule["minDeselectedShareInPart"]),
        min_outside=int(rule["minProposedOutside"]), max_share_outside=float(rule["maxDeselectedShareOutside"]),
        freshness_days=int(proposals["freshnessDays"]), high_at_multiple=float(proposals["confidence"]["highAtMultiple"]),
        focus=proposals["focusLength"], habit=proposals["habitWeekday"],
    )


def _confidence(sample: int, minimum: int) -> str:
    return "high" if sample >= minimum * model().high_at_multiple else "medium"


def _fresh(latest_days_ago: int | None) -> bool:
    """Unknown freshness (an older client) is accepted; known stale evidence is not."""
    return latest_days_ago is None or latest_days_ago <= model().freshness_days


def _avoid_day_part(sessions_by_hour: list[dict[str, int]], suppressed: set[str], latest_days_ago: int | None) -> list[dict[str, Any]]:
    current = model()
    if not _fresh(latest_days_ago):
        return []
    proposals = []
    for part, spec in current.day_parts.items():
        key = f"avoid_day_part:{part}"
        if key in suppressed:
            continue
        first, last = spec["hours"]
        inside = [row for row in sessions_by_hour if first <= row["hour"] <= last]
        outside = [row for row in sessions_by_hour if not first <= row["hour"] <= last]
        proposed_in = sum(row["kept"] + row["deselected"] for row in inside)
        deselected_in = sum(row["deselected"] for row in inside)
        proposed_out = sum(row["kept"] + row["deselected"] for row in outside)
        deselected_out = sum(row["deselected"] for row in outside)
        if proposed_in < current.min_in or proposed_out < current.min_outside:
            continue
        if deselected_in / proposed_in < current.min_share_in or deselected_out / proposed_out > current.max_share_outside:
            continue
        proposals.append({
            "key": key, "kind": "AVOID_DAY_PART", "dayPart": part,
            "change": {"field": spec["change"]["field"], "value": spec["change"]["value"]},
            "evidence": {"proposedInPart": proposed_in, "deselectedInPart": deselected_in, "proposedOutside": proposed_out, "deselectedOutside": deselected_out},
            "confidence": _confidence(proposed_in, current.min_in),
        })
    return proposals


def _focus_length(focus: dict[str, Any] | None, suppressed: set[str]) -> list[dict[str, Any]]:
    rule = model().focus
    if not focus or "focus_length" in suppressed:
        return []
    sessions = focus["sessions"]
    if len(sessions) < rule["minSessions"]:
        return []
    latest = min(row["daysAgo"] for row in sessions)
    if not _fresh(latest):
        return []
    minutes = [row["focusedMinutes"] for row in sessions]
    middle = median(minutes)
    near = sum(1 for value in minutes if abs(value - middle) <= rule["nearMinutes"])
    if near / len(minutes) < rule["minShareNearMedian"]:
        return []
    step = rule["roundToMinutes"]
    proposed = int(min(rule["maxMinutes"], max(rule["minMinutes"], step * round(middle / step))))
    if abs(proposed - focus["currentMinutes"]) < rule["minDifferenceMinutes"]:
        return []
    return [{
        "key": "focus_length", "kind": "FOCUS_LENGTH",
        "change": {"field": "focusSessionMinutes", "value": proposed},
        "evidence": {
            "sessions": len(minutes), "nearMedian": near, "medianMinutes": round(float(middle), 1),
            "currentMinutes": focus["currentMinutes"], "latestDaysAgo": latest,
        },
        "confidence": _confidence(len(minutes), rule["minSessions"]),
    }]


def _habit_weekday(habits: list[dict[str, Any]], suppressed: set[str]) -> list[dict[str, Any]]:
    rule = model().habit
    proposals = []
    for habit in habits:
        if not _fresh(habit.get("latestDaysAgo")):
            continue
        rows = {row["weekday"]: row for row in habit["byWeekday"] if row["weekday"] in habit["weekdays"]}
        if len(rows) < 2:
            continue  # a habit on one weekday has no other days to compare with
        candidates = []
        for weekday, row in rows.items():
            key = f"habit_weekday:{habit['ref']}:{weekday}"
            if key in suppressed or row["scheduled"] < rule["minScheduledOnDay"]:
                continue
            if row["done"] / row["scheduled"] > rule["maxDoneShareOnDay"]:
                continue
            others = [other for day, other in rows.items() if day != weekday]
            scheduled_other = sum(other["scheduled"] for other in others)
            done_other = sum(other["done"] for other in others)
            if scheduled_other < rule["minScheduledOtherDays"] or done_other / scheduled_other < rule["minDoneShareOtherDays"]:
                continue
            candidates.append((row["done"] / row["scheduled"], weekday, row, scheduled_other, done_other, key))
        if not candidates:
            continue
        # One weekday per habit at a time: the clearest one (lowest share, then earliest weekday).
        _, weekday, row, scheduled_other, done_other, key = min(candidates, key=lambda item: (item[0], item[1]))
        proposals.append({
            "key": key, "kind": "HABIT_WEEKDAY", "habitRef": habit["ref"], "weekday": weekday,
            "change": {"field": "weekdays", "value": sorted(day for day in habit["weekdays"] if day != weekday)},
            "evidence": {"scheduledOnDay": row["scheduled"], "doneOnDay": row["done"], "scheduledOtherDays": scheduled_other, "doneOtherDays": done_other},
            "confidence": _confidence(row["scheduled"], rule["minScheduledOnDay"]),
        })
    return proposals


def propose(
    sessions_by_hour: list[dict[str, int]], suppressed: list[str], *,
    sessions_latest_days_ago: int | None = None, focus: dict[str, Any] | None = None, habits: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    silenced = set(suppressed)
    proposals = [
        *_avoid_day_part(sessions_by_hour, silenced, sessions_latest_days_ago),
        *_focus_length(focus, silenced),
        *_habit_weekday(habits or [], silenced),
    ]
    return {"modelVersion": model().version, "proposals": proposals}
