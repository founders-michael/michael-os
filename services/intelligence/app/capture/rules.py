"""Deterministic interpretation of one capture (PR 2, Feature A).

Used when no model may read the text (AI off, no consent, provider down) and as the referee for a model's
answer: `mentions` lists every date, time, duration and priority the person actually stated, so a model value
that is not among them is dropped rather than shown as if the person had said it.

Everything is resolved against the person's own local `today`. Nothing here guesses: a detail that is not in
the text is left out, and when the kind needs it, a question asks for it.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
_WEEKDAY_SHORT = {name[:3]: index for index, name in enumerate(WEEKDAYS)}
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
_MONTH_SHORT = {name[:3]: index + 1 for index, name in enumerate(MONTHS)}
NUMBER_WORDS = {"once": 1, "one": 1, "twice": 2, "two": 2, "thrice": 3, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7}

_FLAGS = re.IGNORECASE


@dataclass
class Mentions:
    """What the text states, resolved on the person's clock."""
    dates: list[date] = field(default_factory=list)
    times: list[str] = field(default_factory=list)  # HH:mm
    durations: list[int] = field(default_factory=list)  # minutes
    priority: str | None = None
    month_end: date | None = None  # "in December" → the month's last day (a target, not a due date)


def _month_last_day(year: int, month: int) -> date:
    first_next = date(year + (month // 12), (month % 12) + 1, 1)
    return first_next - timedelta(days=1)


def _next_weekday(today: date, index: int, *, strictly_next_week: bool = False) -> date:
    delta = (index - today.weekday()) % 7
    if strictly_next_week:
        # "next Friday": the Friday of next week.
        monday_next_week = today + timedelta(days=7 - today.weekday())
        return monday_next_week + timedelta(days=index)
    return today + timedelta(days=delta)


def _explicit_date(day: int, month: int, today: date) -> date | None:
    for year in (today.year, today.year + 1):
        try:
            candidate = date(year, month, day)
        except ValueError:
            return None
        if candidate >= today - timedelta(days=1):
            return candidate
    return None


def mentions(text: str, today: date) -> Mentions:
    found = Mentions()
    lower = text.lower()

    if re.search(r"\b(today|tonight|this (morning|afternoon|evening))\b", lower):
        found.dates.append(today)
    if re.search(r"\bday after tomorrow\b", lower):
        found.dates.append(today + timedelta(days=2))
    elif re.search(r"\btomorrow\b", lower):
        found.dates.append(today + timedelta(days=1))
    for match in re.finditer(r"\b(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b", lower):
        index = _WEEKDAY_SHORT[match.group(2)[:3]]
        found.dates.append(_next_weekday(today, index, strictly_next_week=bool(match.group(1))))
    if re.search(r"\bthis weekend\b|\bon the weekend\b", lower):
        found.dates.append(_next_weekday(today, 5))
    if re.search(r"\bnext week\b", lower):
        found.dates.append(today + timedelta(days=7 - today.weekday()))
    for match in re.finditer(r"\bin (\d{1,2}|a|one|two|three|four|five|six|seven) (day|days|week|weeks)\b", lower):
        amount_text = match.group(1)
        amount = 1 if amount_text in ("a", "one") else NUMBER_WORDS.get(amount_text) or int(amount_text)
        found.dates.append(today + timedelta(days=amount * (7 if match.group(2).startswith("week") else 1)))
    for match in re.finditer(r"\b(\d{4})-(\d{2})-(\d{2})\b", lower):
        try:
            found.dates.append(date(int(match.group(1)), int(match.group(2)), int(match.group(3))))
        except ValueError:
            pass
    month_names = "|".join(MONTHS + [name[:3] for name in MONTHS])
    for match in re.finditer(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?({month_names})\b", lower):
        resolved = _explicit_date(int(match.group(1)), _MONTH_SHORT[match.group(2)[:3]], today)
        if resolved:
            found.dates.append(resolved)
    for match in re.finditer(rf"\b({month_names})\s+(\d{{1,2}})(?:st|nd|rd|th)?\b", lower):
        resolved = _explicit_date(int(match.group(2)), _MONTH_SHORT[match.group(1)[:3]], today)
        if resolved:
            found.dates.append(resolved)
    for match in re.finditer(r"\b(?:on|by|before)?\s*the\s+(\d{1,2})(st|nd|rd|th)\b(?!\s+(?:of\s+)?(?:" + month_names + r"))", lower):
        day = int(match.group(1))
        for offset in (0, 1):
            month = (today.month - 1 + offset) % 12 + 1
            year = today.year + ((today.month - 1 + offset) // 12)
            try:
                candidate = date(year, month, day)
            except ValueError:
                continue
            if candidate >= today:
                found.dates.append(candidate)
                break
    month_only = re.search(rf"\b(?:in|during|by|for|of|this|next)\s+(?:all of\s+)?({'|'.join(MONTHS)})\b(?!\s*\d)", lower)
    if month_only:
        month = MONTHS.index(month_only.group(1)) + 1
        year = today.year if month >= today.month else today.year + 1
        found.month_end = _month_last_day(year, month)
    if re.search(r"\b(end of (the|this) month)\b", lower):
        found.month_end = _month_last_day(today.year, today.month)

    for match in re.finditer(r"\b(?:at\s+)?(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)", lower):
        hour, minute = int(match.group(1)), int(match.group(2) or 0)
        if 1 <= hour <= 12:
            evening = match.group(3).startswith("p")
            found.times.append(f"{(hour % 12) + (12 if evening else 0):02d}:{minute:02d}")
    for match in re.finditer(r"\b(?:at\s+)([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*(am|pm))", lower):
        found.times.append(f"{int(match.group(1)):02d}:{match.group(2)}")
    if re.search(r"\bat noon\b|\bat midday\b", lower):
        found.times.append("12:00")

    for match in re.finditer(r"\b(?:for\s+)?(\d+(?:\.\d+)?|an?|one|two|three)\s*(hours?|hrs?|h|minutes?|mins?|m)\b", lower):
        raw, unit = match.group(1), match.group(2)
        amount = 1.0 if raw in ("a", "an", "one") else float(NUMBER_WORDS.get(raw, 0) or raw)
        minutes = round(amount * (60 if unit.startswith("h") else 1))
        if 5 <= minutes <= 1440 and not (unit == "m" and raw.isdigit() and int(raw) > 300):
            found.durations.append(minutes)
    if re.search(r"\bhalf an hour\b", lower):
        found.durations.append(30)

    if re.search(r"\b(urgent|urgently|asap|as soon as possible|high priority|important|critical)\b", lower):
        found.priority = "HIGH"
    elif re.search(r"\b(low priority|whenever|someday|no rush)\b", lower):
        found.priority = "LOW"

    # Unique, in the order stated.
    found.dates = list(dict.fromkeys(found.dates))
    found.times = list(dict.fromkeys(found.times))
    found.durations = list(dict.fromkeys(found.durations))
    return found


@dataclass
class Frequency:
    daily: bool = False
    weekdays: list[int] = field(default_factory=list)  # ISO 1..7
    times_per_week: int | None = None


def frequency(text: str) -> Frequency | None:
    lower = text.lower()
    if re.search(r"\b(every ?day|daily|each day|every (morning|evening|night)|each (morning|evening|night))\b", lower):
        return Frequency(daily=True)
    match = re.search(r"\b(\d|once|twice|thrice|one|two|three|four|five|six|seven)\s+(?:times?\s+|days?\s+)?(?:a|per|each|every)\s+week\b", lower)
    if match:
        raw = match.group(1)
        count = NUMBER_WORDS.get(raw) or int(raw)
        return Frequency(daily=count >= 7, times_per_week=None if count >= 7 else count)
    if re.search(r"\b(on |every )?weekdays\b", lower):
        return Frequency(weekdays=[1, 2, 3, 4, 5])
    if re.search(r"\b(on |every )?weekends?\b", lower) and "this weekend" not in lower:
        return Frequency(weekdays=[6, 7])
    listed = re.search(r"\bevery\s+((?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?(?:\s*,\s*|\s+and\s+|\s*&\s*)?)+)", lower)
    if listed:
        days = [WEEKDAYS.index(day) + 1 for day in re.findall(r"monday|tuesday|wednesday|thursday|friday|saturday|sunday", listed.group(1))]
        return Frequency(weekdays=sorted(set(days)))
    return None


EVENT_NOUNS = r"meeting|appointment|dentist|doctor|dinner|lunch|breakfast|class|flight|party|wedding|session with|call with|concert|interview at|standup|stand-up|game|match"
PROJECT_PATTERNS = [
    r"^(plan|organi[sz]e|prepare for|build|launch|create|start|write|renovate|redesign|set up)\b.*\b(vacation|trip|holiday|wedding|party|interview|book|app|website|business|startup|project|portfolio|course|move|renovation|event)\b",
    r"^prepare for\b",
    r"^(plan|organi[sz]e) (a|an|my|the)\b",
]
GOAL_PATTERNS = [
    r"^(learn|master|become|get (fit|better at|good at|in shape)|lose \d|save \d|run (a|my first) (marathon|half marathon|\d+ ?k)|improve|achieve|read \d+ books|speak)\b",
]
NOTE_PATTERNS = [r"^(idea|note|thought)s?:", r"\bi have an idea\b", r"\bidea for\b", r"^(remember that|fyi)\b", r"\bjust a thought\b"]
LEAD_INS = r"^(please\s+)?(remind me (to|about)|i need to|i have to|i should|i must|i want to|i'd like to|todo:|to do:|task:|don't forget to|need to)\s+"


_MONTH_WORDS = "|".join(MONTHS + [name[:3] for name in MONTHS])
_DAY_WORDS = "|".join(WEEKDAYS + ["mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun"])
# Trailing fragments that state when, how long, how often or how important: details, not the title.
_TRAILING = [
    rf"[,;]?\s*(every|on)\s+(({_DAY_WORDS})s?(\s*,\s*|\s+and\s+|\s*&\s*)?)+$",
    r"[,;]?\s*(every ?day|daily|each day|every (morning|evening|night)|each (morning|evening|night)|on weekdays|every weekday|weekdays|on weekends|weekends)$",
    r"[,;]?\s*(\d|once|twice|thrice|one|two|three|four|five|six|seven)\s+(times?\s+|days?\s+)?(a|per|each|every)\s+week$",
    r"[,;]?\s*(urgent|urgently|asap|as soon as possible|important|high priority|low priority|no rush)$",
    r"[,;]?\s*(for\s+)?(\d+(\.\d+)?|an?|one|two|three|half an)\s*(hours?|hrs?|h|minutes?|mins?|hour)$",
    r"\s+(until|till|to|-)\s+\d{1,2}(:\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?$",
    r"[,;]?\s*(at\s+)?\d{1,2}(:\d{2})?\s*(am|pm|a\.m\.|p\.m\.)$",
    r"[,;]?\s*at\s+(\d{1,2}:\d{2}|noon|midday)$",
    r"[,;]?\s*((by|before|on|this|next|for)\s+)?(today|tonight|tomorrow|day after tomorrow|this weekend|the weekend|next week|this week|this month|end of (the|this) month)$",
    rf"[,;]?\s*((by|before|on|this|next)\s+)?({_DAY_WORDS})$",
    rf"[,;]?\s*((by|before|on|in)\s+)?(the\s+)?\d{{1,2}}(st|nd|rd|th)?(\s+of)?\s+({_MONTH_WORDS})$",
    rf"[,;]?\s*((by|before|on|in)\s+)?({_MONTH_WORDS})\s+\d{{1,2}}(st|nd|rd|th)?$",
    rf"[,;]?\s*(in|by|for|during|of|this|next)\s+(all of\s+)?({'|'.join(MONTHS)})$",
    r"[,;]?\s*((on|by|before)\s+)?the\s+\d{1,2}(st|nd|rd|th)$",
    r"[,;]?\s*in\s+(\d{1,2}|a|one|two|three|four|five|six|seven)\s+(days?|weeks?)$",
    r"[,;]?\s*\d{4}-\d{2}-\d{2}$",
]


def clean_title(text: str, *, strip_time: bool = True) -> str:
    title = re.sub(LEAD_INS, "", text.strip(), flags=_FLAGS).strip().rstrip(".!")
    if strip_time:
        # One trailing detail at a time, until none is left: "Dinner with Sam on Dec 20 at 8pm until 10pm" → "Dinner with Sam".
        # The first pattern that matches is stripped, then the search restarts: frequencies ("every Monday and
        # Thursday") are tried before single days, so a list is never cut in half.
        for _ in range(12):
            for pattern in _TRAILING:
                stripped = re.sub(pattern, "", title, flags=_FLAGS).rstrip(" ,;-")
                if stripped != title and stripped:
                    title = stripped
                    break
            else:
                break
    title = title[:160].strip()
    return title[:1].upper() + title[1:] if title else ""


def interpret(text: str, today: date) -> dict[str, Any]:
    """The rules' suggestion: {"kind", "values", "questions"}; values only from what the text states."""
    lower = text.strip().lower()
    stated = mentions(text, today)
    first_date = stated.dates[0].isoformat() if stated.dates else None
    first_time = stated.times[0] if stated.times else None
    questions: list[str] = []

    if any(re.search(pattern, lower, _FLAGS) for pattern in NOTE_PATTERNS):
        body = re.sub(r"^(idea|note|thought)s?:\s*", "", text.strip(), flags=_FLAGS)
        return {"kind": "NOTE", "values": {"title": clean_title(body, strip_time=False)[:120] or "Note", "body": text.strip()[:1000]}, "questions": []}

    if re.search(r"\bremind me\b", lower):
        values: dict[str, Any] = {"title": clean_title(text)}
        if first_date:
            values["date"] = first_date
        if first_time:
            values["time"] = first_time
            values.setdefault("date", today.isoformat() if not stated.dates else first_date)
        if "date" not in values or "time" not in values:
            questions.append("When should I remind you? Give a day and a time.")
        return {"kind": "REMINDER", "values": values, "questions": questions}

    repeat = frequency(text)
    if repeat and not stated.times[1:]:
        values = {"title": clean_title(text), "frequency": "DAILY" if repeat.daily else "SELECTED_DAYS", "weekdays": [] if repeat.daily else repeat.weekdays}
        if repeat.times_per_week:
            values["timesPerWeek"] = repeat.times_per_week
            questions.append(f"Which {repeat.times_per_week} day{'s' if repeat.times_per_week != 1 else ''} of the week?")
        if first_time:
            values["startTime"] = first_time
        return {"kind": "HABIT", "values": values, "questions": questions}

    if re.search(rf"\b({EVENT_NOUNS})\b", lower) and first_time:
        values = {"title": clean_title(text), "startTime": first_time}
        if first_date:
            values["date"] = first_date
        else:
            questions.append("Which day is it on?")
        end = stated.times[1] if len(stated.times) > 1 else None
        if end:
            values["endTime"] = end
        else:
            questions.append("When does it end?")
        return {"kind": "CALENDAR_EVENT", "values": values, "questions": questions}

    if first_time and re.search(r"^(please\s+)?(call|text|email|message|ping|pay|buy|book|check|send|take)\b", re.sub(LEAD_INS, "", lower)):
        values = {"title": clean_title(text), "date": first_date or today.isoformat(), "time": first_time}
        return {"kind": "REMINDER", "values": values, "questions": []}

    if any(re.search(pattern, lower, _FLAGS) for pattern in PROJECT_PATTERNS):
        values = {"name": clean_title(text)}
        target = stated.month_end or (stated.dates[-1] if stated.dates else None)
        if target:
            values["targetDate"] = target.isoformat()
        return {"kind": "PROJECT", "values": values, "questions": []}

    if any(re.search(pattern, lower, _FLAGS) for pattern in GOAL_PATTERNS) and not stated.dates:
        values = {"title": clean_title(text)}
        if stated.month_end:
            values["targetDate"] = stated.month_end.isoformat()
        return {"kind": "GOAL", "values": values, "questions": []}

    values = {"title": clean_title(text) or text.strip()[:160]}
    due = first_date or (stated.month_end.isoformat() if stated.month_end else None)
    if due:
        values["dueDate"] = due
    if stated.durations:
        values["estimatedDurationMinutes"] = stated.durations[0]
    if stated.priority:
        values["priority"] = stated.priority
    if len(lower) < 3:
        questions.append("What would you like to do with this?")
    return {"kind": "TASK", "values": values, "questions": questions}
