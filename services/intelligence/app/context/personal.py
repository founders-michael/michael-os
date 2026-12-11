"""`PersonalContext`: what a LifestyleOS user has saved about themselves and their life, as Michael reads it.

Mirrors `shared/intelligence/personal-context.schema.json` (a test keeps the two equal). Built by
`src/lib/personal-context-model.ts` and read only through the get_my_context tool, inside the user's own request.
The engine validates it (extra fields are rejected, so no identity field can ride in), chooses the sections a
question needs (`INTENT_SECTIONS`), and fits it to a character budget before a model sees it. It is a view over
saved records and is never stored here: memories stay in MemoryItem, read through get_my_memories.
"""
from __future__ import annotations

import copy
from typing import Annotated, Any, Literal, Sequence

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from app.orchestration.text import js_json, utf16_length

STRICT = ConfigDict(extra="forbid")
DATE = r"^\d{4}-\d{2}-\d{2}$"
Weekday = Literal["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]
SectionName = Literal["about", "priorities", "routine", "availability", "goals", "tasks", "habits", "calendar", "recent", "knowledge"]
SECTIONS: tuple[str, ...] = ("about", "priorities", "routine", "availability", "goals", "tasks", "habits", "calendar", "recent", "knowledge")

# Which sections each kind of question reads, most important first (the budget keeps the first).
INTENT_SECTIONS: dict[str, tuple[str, ...]] = {
    "plan": ("routine", "availability", "calendar", "tasks", "habits", "priorities", "goals", "about"),
    "review": ("recent", "goals", "habits", "tasks", "priorities"),
    "advice": ("about", "priorities", "goals", "routine", "habits", "tasks", "knowledge"),
    "goals": ("goals", "tasks", "priorities", "knowledge"),
    # "What did I decide about the move?", "Find my notes on sleep": the Knowledge Hub first (PR 3, Feature C).
    "notes": ("knowledge", "about", "goals"),
    "about": ("about", "priorities", "routine"),
    # A planning request the planner answers: its proposal already covers tasks, calendar, availability and
    # habits, so the context adds only who the user is and their anchors (and keeps a local model's prompt short).
    "schedule": ("routine", "priorities", "about"),
}
# Under the 8,000-character tool-result bound with room for the guidance note, so a context is shortened by
# whole items and sections, never cut mid-way.
CONTEXT_BUDGET_CHARS = 7_500
# The list in each section that can be shortened; its section's count (open, active, more) still says how many exist.
LIST_FIELDS = {"priorities": "items", "availability": "windows", "goals": "items", "tasks": "items", "habits": "items", "calendar": "items", "knowledge": "items"}


class AsOf(BaseModel):
    model_config = STRICT
    date: str = Field(pattern=DATE)
    weekday: Weekday
    time: str = Field(max_length=16)
    timeZone: str = Field(min_length=1, max_length=100)


class About(BaseModel):
    model_config = STRICT
    source: Literal["myContext"]
    kind: Literal["stated"]
    preferredName: str = Field(max_length=100)
    text: str | None = Field(max_length=2_000)
    updatedOn: str | None = Field(pattern=DATE)


class Priorities(BaseModel):
    model_config = STRICT
    source: Literal["profile"]
    kind: Literal["stated"]
    items: list[str] = Field(max_length=3)
    updatedOn: str = Field(pattern=DATE)


class Routine(BaseModel):
    model_config = STRICT
    source: Literal["profile"]
    kind: Literal["stated"]
    wakeUp: str = Field(max_length=16)
    bedtime: str = Field(max_length=16)
    workDays: list[Weekday] = Field(max_length=7)
    workHours: str = Field(max_length=40)
    focusSessionMinutes: int = Field(ge=0, le=1_440)
    breakMinutes: int = Field(ge=0, le=1_440)
    planningStyle: Literal["STRUCTURED", "BALANCED", "FLEXIBLE"]
    updatedOn: str = Field(pattern=DATE)


class Window(BaseModel):
    model_config = STRICT
    day: Weekday
    time: str = Field(max_length=160)


class Availability(BaseModel):
    model_config = STRICT
    source: Literal["availability"]
    kind: Literal["stated"]
    configured: bool
    windows: list[Window] = Field(max_length=21)


class Goal(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=200)
    progressPercent: int = Field(ge=0, le=100)
    targetDate: str | None = Field(pattern=DATE)
    milestones: str = Field(max_length=40)
    nextMilestone: str | None = Field(max_length=200)


class Goals(BaseModel):
    model_config = STRICT
    source: Literal["goals"]
    kind: Literal["record"]
    active: int = Field(ge=0)
    items: list[Goal] = Field(max_length=8)


class Task(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=200)
    priority: Literal["LOW", "MEDIUM", "HIGH"]
    status: Literal["to do", "in progress"]
    due: str = Field(max_length=40)
    remainingMinutes: int | None = Field(ge=0)


class Tasks(BaseModel):
    model_config = STRICT
    source: Literal["tasks"]
    kind: Literal["record"]
    open: int = Field(ge=0)
    overdue: int = Field(ge=0)
    dueToday: int = Field(ge=0)
    items: list[Task] = Field(max_length=12)


class Habit(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=200)
    days: str = Field(max_length=80)
    time: str = Field(max_length=40)
    currentStreakDays: int = Field(ge=0)
    bestStreakDays: int = Field(ge=0)


class Habits(BaseModel):
    model_config = STRICT
    source: Literal["habits"]
    kind: Literal["record"]
    active: int = Field(ge=0)
    items: list[Habit] = Field(max_length=10)


class CalendarItem(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=200)
    date: str = Field(pattern=DATE)
    when: str = Field(max_length=60)
    kind: Literal["commitment", "task session", "unavailable time", "event"]


class Calendar(BaseModel):
    model_config = STRICT
    source: Literal["calendar"]
    kind: Literal["record"]
    # "from" is a Python keyword: the field is named for the wire.
    from_: str = Field(alias="from", pattern=DATE)
    to: str = Field(pattern=DATE)
    items: list[CalendarItem] = Field(max_length=20)
    more: int = Field(ge=0)


class Recent(BaseModel):
    model_config = STRICT
    source: Literal["dailyReview"]
    kind: Literal["computed"]
    from_: str = Field(alias="from", pattern=DATE)
    to: str = Field(pattern=DATE)
    planned: int = Field(ge=0)
    completed: int = Field(ge=0)
    completionPercent: int = Field(ge=0, le=100)
    rescheduled: int = Field(ge=0)
    activeDays: int = Field(ge=0, le=7)
    # Planned is not actual (CLAUDE.md §8): how long things took is not recorded, and the context says so.
    actualTimeTracked: Literal[False]


class KnowledgeItem(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=160)
    type: Literal["note", "idea", "decision", "research", "meeting", "reference", "lesson", "reflection"]
    tags: list[Annotated[str, StringConstraints(min_length=1, max_length=32)]] = Field(max_length=10)
    excerpt: str = Field(max_length=400)
    updatedOn: str = Field(pattern=DATE)
    aboutThisQuestion: bool


class Knowledge(BaseModel):
    """A few of the user's own Knowledge Hub entries chosen for one question, never the whole hub (PR 3, Feature C)."""
    model_config = STRICT
    source: Literal["knowledgeHub"]
    kind: Literal["stated"]
    considered: int = Field(ge=0, le=200)
    matchedQuestion: bool
    items: list[KnowledgeItem] = Field(max_length=5)


class PersonalContext(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    asOf: AsOf
    sections: list[SectionName] = Field(max_length=10)
    about: About | None = None
    priorities: Priorities | None = None
    routine: Routine | None = None
    availability: Availability | None = None
    goals: Goals | None = None
    tasks: Tasks | None = None
    habits: Habits | None = None
    calendar: Calendar | None = None
    recent: Recent | None = None
    knowledge: Knowledge | None = None


def parse_context(result: Any) -> dict[str, Any] | None:
    """The tool result as a checked context, or None when it does not match the contract."""
    try:
        parsed = PersonalContext.model_validate(result)
    except ValidationError:
        return None
    context = parsed.model_dump(mode="json", by_alias=True, exclude_unset=True)
    # A section listed must be present, and one present must be listed: the list is what the model is told was read.
    if sorted(context["sections"]) != sorted(name for name in SECTIONS if name in context):
        return None
    return context


def fit_to_budget(context: dict[str, Any], priority: Sequence[str], max_chars: int = CONTEXT_BUDGET_CHARS) -> dict[str, Any]:
    """The context within `max_chars` of compact JSON, shortened by whole items, least important section first.

    Lists of the least important sections lose items one at a time; if that is not enough, whole sections are left
    out, never the most important. `shortenedToFit` and `leftOutToFit` say what was dropped, so the model never takes
    a shortened list for the whole. Deterministic: the same context and order always give the same result.
    """
    fitted = copy.deepcopy(context)
    present = [name for name in fitted.get("sections", []) if name in fitted]
    order = [name for name in priority if name in present] + [name for name in present if name not in priority]
    shortened: dict[str, int] = {}
    left_out: list[str] = []

    def rendered() -> dict[str, Any]:
        # Measured exactly as returned, so the markers count toward the budget too.
        out = {**fitted, "sections": [name for name in fitted["sections"] if name in fitted]}
        kept = {name: count for name, count in shortened.items() if name in fitted}
        if kept:
            out["shortenedToFit"] = kept
        if left_out:
            out["leftOutToFit"] = list(left_out)
        return out

    def size() -> int:
        return utf16_length(js_json(rendered()))

    for name in reversed(order):
        field = LIST_FIELDS.get(name)
        while field and size() > max_chars and len(fitted[name][field]) > 1:
            fitted[name][field].pop()
            shortened[name] = shortened.get(name, 0) + 1
    for name in reversed(order[1:]):
        if size() <= max_chars:
            break
        del fitted[name]
        left_out.append(name)
    return rendered()
