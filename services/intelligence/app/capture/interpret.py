"""One capture, interpreted (PR 2, Feature A): the model proposes, these checks decide what is kept.

A model's suggestion is accepted only in the shape of its kind (Pydantic, extra fields rejected), only with
the person's own goal and project refs, and only with dates, times, durations, priorities and days the text
actually states (rules.mentions): anything else is dropped and asked for. When no model may read the text, or
the model fails or answers out of shape, the deterministic rules answer instead and say why.
"""
from __future__ import annotations

import json
import re
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.capture import rules
from app.orchestration.text import js_json
from app.prompts.capture import CAPTURE
from app.providers.base import Provider, ProviderError

STRICT = ConfigDict(extra="forbid")
DATE = r"^\d{4}-\d{2}-\d{2}$"
TIME = r"^([01]\d|2[0-3]):[0-5]\d$"
Kind = Literal["TASK", "GOAL", "HABIT", "REMINDER", "CALENDAR_EVENT", "NOTE", "PROJECT"]


class TaskValues(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=160)
    dueDate: str | None = Field(default=None, pattern=DATE)
    priority: Literal["LOW", "MEDIUM", "HIGH"] | None = None
    estimatedDurationMinutes: int | None = Field(default=None, ge=5, le=1440)
    description: str | None = Field(default=None, max_length=5000)


class ReminderValues(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=160)
    date: str | None = Field(default=None, pattern=DATE)
    time: str | None = Field(default=None, pattern=TIME)


class EventValues(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=160)
    date: str | None = Field(default=None, pattern=DATE)
    startTime: str | None = Field(default=None, pattern=TIME)
    endTime: str | None = Field(default=None, pattern=TIME)


class HabitValues(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=160)
    frequency: Literal["DAILY", "SELECTED_DAYS"] = "DAILY"
    weekdays: list[int] = Field(default_factory=list, max_length=7)
    timesPerWeek: int | None = Field(default=None, ge=1, le=6)
    startTime: str | None = Field(default=None, pattern=TIME)


class GoalValues(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=160)
    targetDate: str | None = Field(default=None, pattern=DATE)


class ProjectValues(BaseModel):
    model_config = STRICT
    name: str = Field(min_length=1, max_length=160)
    targetDate: str | None = Field(default=None, pattern=DATE)


class NoteValues(BaseModel):
    model_config = STRICT
    title: str = Field(default="Note", min_length=1, max_length=120)
    body: str = Field(min_length=1, max_length=1000)


VALUES: dict[str, type[BaseModel]] = {
    "TASK": TaskValues, "REMINDER": ReminderValues, "CALENDAR_EVENT": EventValues, "HABIT": HabitValues,
    "GOAL": GoalValues, "PROJECT": ProjectValues, "NOTE": NoteValues,
}
_JSON_OBJECT = re.compile(r"\{.*\}", re.DOTALL)
WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _drop_none(values: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in values.items() if value is not None and value != []}


def parse_model_reply(text: str, refs: set[str]) -> dict[str, Any] | None:
    """The model's reply in the shape of its kind, with only known refs; None if it is anything else."""
    match = _JSON_OBJECT.search(text or "")
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict) or data.get("kind") not in VALUES or not isinstance(data.get("values"), dict):
        return None
    try:
        values = VALUES[data["kind"]].model_validate(_drop_none(data["values"])).model_dump(exclude_none=True)
    except ValidationError:
        return None
    if data["kind"] == "HABIT" and any(not 1 <= day <= 7 for day in values.get("weekdays", [])):
        return None
    questions = [str(question)[:200] for question in (data.get("questions") or []) if isinstance(question, str) and question.strip()][:3]
    link = None
    for key in ("goal", "project"):
        ref = data.get(key)
        if isinstance(ref, str) and ref in refs:
            link = {f"{key}Ref": ref}
            break
    return {"kind": data["kind"], "values": values, "questions": questions, "link": link}


def ground(suggestion: dict[str, Any], text: str, today: date) -> dict[str, Any]:
    """Keeps only details the text states. A dropped detail the kind needs becomes a question."""
    stated = rules.mentions(text, today)
    dates = {value.isoformat() for value in stated.dates} | ({stated.month_end.isoformat()} if stated.month_end else set())
    values = dict(suggestion["values"])
    questions = list(suggestion["questions"])
    kind = suggestion["kind"]
    for field in ("dueDate", "targetDate", "date"):
        if field in values and values[field] not in dates:
            del values[field]
            if kind in ("REMINDER", "CALENDAR_EVENT"):
                questions.append("Which day is it?")
    for field in ("time", "startTime", "endTime"):
        if field in values and values[field] not in stated.times:
            del values[field]
            if kind == "REMINDER" or (kind == "CALENDAR_EVENT" and field != "endTime"):
                questions.append("At what time?")
            elif kind == "CALENDAR_EVENT":
                questions.append("When does it end?")
    if "estimatedDurationMinutes" in values and values["estimatedDurationMinutes"] not in stated.durations:
        del values["estimatedDurationMinutes"]
    if "priority" in values and values["priority"] != stated.priority:
        del values["priority"]
    if kind == "HABIT":
        stated_days = rules.frequency(text)
        allowed = set(stated_days.weekdays) if stated_days else set()
        if any(day not in allowed for day in values.get("weekdays", [])):
            values["weekdays"] = []
        if values.get("frequency") == "SELECTED_DAYS" and not values.get("weekdays"):
            count = values.get("timesPerWeek") or (stated_days.times_per_week if stated_days else None)
            questions.append(f"Which {count} days of the week?" if count else "Which days of the week?")
    return {**suggestion, "values": values, "questions": list(dict.fromkeys(questions))[:4]}


def _rules_link(text: str, goals: list[dict[str, str]], projects: list[dict[str, str]]) -> dict[str, str] | None:
    lower = text.lower()
    for key, candidates in (("projectRef", projects), ("goalRef", goals)):
        for candidate in candidates:
            if len(candidate["title"]) >= 4 and candidate["title"].lower() in lower:
                return {key: candidate["ref"]}
    return None


def _from_rules(text: str, today: date, goals: list[dict[str, str]], projects: list[dict[str, str]], fallback: str | None) -> dict[str, Any]:
    result = rules.interpret(text, today)
    return {**result, "link": _rules_link(text, goals, projects), "source": "rules", "fallbackReason": fallback}


async def interpret_capture(
    *, text: str, today: date, goals: list[dict[str, str]], projects: list[dict[str, str]],
    provider: Provider | None, model: str | None, timeout_s: float,
) -> dict[str, Any]:
    if provider is None or model is None:
        return _from_rules(text, today, goals, projects, None)
    request = CAPTURE.text(
        "request", today=today.isoformat(), weekday=WEEKDAY_NAMES[today.weekday()],
        goals=js_json(goals), projects=js_json(projects), text=text,
    )
    try:
        response = await provider.generate(model=model, system_instruction=CAPTURE.text("instruction"), messages=[{"role": "user", "content": request}], tools=[], timeout_s=timeout_s)
    except ProviderError:
        return _from_rules(text, today, goals, projects, "MODEL_UNAVAILABLE")
    parsed = parse_model_reply(response.text, {item["ref"] for item in [*goals, *projects]})
    if parsed is None:
        return _from_rules(text, today, goals, projects, "MODEL_INVALID")
    return {**ground(parsed, text, today), "source": "model", "fallbackReason": None}
