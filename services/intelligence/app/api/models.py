"""Request contract for `POST /v1/agent/step`. Mirrored by `src/lib/intelligence-protocol.ts`.

Identity never appears here: no user id, no organization id. The Next.js server
has already authorized the request and decides which tools it may use; this
service needs only the product boundary, the user's clock and name, and the
conversation.
"""
from __future__ import annotations

from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from app.memory.selection import model as memory_selection_model
from app.tasks.signal import DATE, TaskSignal

STRICT = ConfigDict(extra="forbid")


class Message(BaseModel):
    model_config = STRICT
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=20_000)


# A model's name at its provider. Whether the configured provider can have it is decided in orchestration/routing.py.
ModelName = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$")]


class GenerationOptions(BaseModel):
    model_config = STRICT
    temperature: float = Field(ge=0, le=1)
    maxOutputTokens: int = Field(ge=400, le=4_000)


class Routing(BaseModel):
    """The models published in the admin console. Absent, every message uses the configured model."""
    model_config = STRICT
    general: ModelName | None = None
    planning: ModelName | None = None
    quick: ModelName | None = None
    fallback: ModelName | None = None
    timeoutMs: int | None = Field(default=None, ge=5_000, le=60_000)
    # Generation settings by model name, for the models that have their own.
    options: dict[ModelName, GenerationOptions] = Field(default_factory=dict, max_length=20)


class StartInput(BaseModel):
    model_config = STRICT
    product: Literal["lifestyle", "work"]
    timeZone: str | None = Field(default=None, max_length=64)
    displayName: str | None = Field(default=None, max_length=80)
    allowedTools: list[str] = Field(max_length=32)
    messages: list[Message] = Field(min_length=1, max_length=200)
    # The provider the Next.js server told the user about, and whether they accepted its data terms.
    expectedProvider: Literal["gemini", "ollama"]
    dataUseAcknowledged: bool
    routing: Routing | None = None

    @field_validator("timeZone")
    @classmethod
    def valid_zone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as error:
            raise ValueError("unknown time zone") from error
        return value

    @model_validator(mode="after")
    def boundary(self) -> "StartInput":
        if self.product == "work" and (self.timeZone or self.displayName):
            # WorkOS turns carry no personal LifestyleOS context.
            raise ValueError("work turns carry no personal context")
        if self.messages[-1].role != "user":
            raise ValueError("the last message must be the user's")
        return self


class ClientPayload(BaseModel):
    model_config = STRICT
    kind: Literal["draft", "planningProposal"]
    draftKind: Literal["task", "goal", "habit", "calendarEvent", "memory", "organizationMemory"] | None = None
    # The unsaved draft's fields, so Michael may repeat them. A planning proposal
    # sends nothing: its approval token and internal ids never leave the server.
    draft: dict[str, Any] | None = None

    @model_validator(mode="after")
    def shape(self) -> "ClientPayload":
        if (self.kind == "draft") != (self.draftKind is not None):
            raise ValueError("draftKind belongs to drafts only")
        if self.kind == "planningProposal" and self.draft is not None:
            raise ValueError("a planning proposal carries no data")
        return self


class ToolOutcome(BaseModel):
    model_config = STRICT
    callId: str = Field(min_length=1, max_length=160)
    status: Literal["completed", "failed", "invalid_arguments", "unavailable"]
    modelResult: Any = None
    clientPayload: ClientPayload | None = None


class ResumeInput(BaseModel):
    model_config = STRICT
    state: str = Field(min_length=1, max_length=3_500_000)
    outcome: ToolOutcome | None = None


class StepRequest(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    correlationId: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    start: StartInput | None = None
    resume: ResumeInput | None = None

    @model_validator(mode="after")
    def one_kind(self) -> "StepRequest":
        if (self.start is None) == (self.resume is None):
            raise ValueError("send exactly one of start or resume")
        return self


# ---------------------------------------------------------------- task intelligence (Phase 4)
# Mirrored by `src/lib/intelligence-client.ts`. Like the step contract, these
# carry no identity: the Next.js server has authorized the request and sends
# only the records it is allowed to.


class PrioritizeRequest(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    # "Today" on the owner's clock (LifestyleOS) or the organization's (WorkOS), computed by the server.
    asOfDate: str = Field(pattern=DATE)
    signals: list[TaskSignal] = Field(max_length=200)

    @model_validator(mode="after")
    def one_product_unique_refs(self) -> "PrioritizeRequest":
        if len({signal.product for signal in self.signals}) > 1:
            raise ValueError("one product per request")
        if len({signal.ref for signal in self.signals}) != len(self.signals):
            raise ValueError("refs must be unique")
        return self


class ClassifyRecord(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5_000)


class ClassifyRequest(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    product: Literal["lifestyle", "work"]
    record: ClassifyRecord
    # Same refusals as a chat turn: the provider the user was told about, and their data-terms acknowledgement.
    expectedProvider: Literal["gemini", "ollama"]
    dataUseAcknowledged: bool
    # The published model for quick requests; the configured one when absent or not this provider's.
    model: ModelName | None = None


class CaptureCandidate(BaseModel):
    """One of the person's goals or projects, by a request-local ref: never an id."""
    model_config = STRICT
    ref: str = Field(pattern=r"^[a-z][0-9]{1,3}$")
    title: str = Field(min_length=1, max_length=160)


class CaptureInterpretRequest(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    text: str = Field(min_length=1, max_length=1000)
    today: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    # False when no model may read it (AI off, no consent): the rules answer.
    useModel: bool
    expectedProvider: Literal["gemini", "ollama"] | None = None
    dataUseAcknowledged: bool = False
    # The published model for quick requests; the configured one when absent or not this provider's.
    model: ModelName | None = None
    goals: list[CaptureCandidate] = Field(default_factory=list, max_length=20)
    projects: list[CaptureCandidate] = Field(default_factory=list, max_length=20)


class ScenarioInterpretRequest(BaseModel):
    """One what-if question (PR 3, Feature B): the person's words only, never an id or a record."""
    model_config = STRICT
    schemaVersion: Literal[1]
    text: str = Field(min_length=1, max_length=500)
    # False when no model may read it (AI off, no consent): the rules answer.
    useModel: bool
    expectedProvider: Literal["gemini", "ollama"] | None = None
    dataUseAcknowledged: bool = False
    # The published model for quick requests; the configured one when absent or not this provider's.
    model: ModelName | None = None


_MEMORY_LIMITS = memory_selection_model().limits


class MemoryCandidate(BaseModel):
    model_config = STRICT
    # Request-local ("m1", "m2", ...): never a record id.
    ref: str = Field(pattern=r"^m[0-9]{1,4}$")
    text: str = Field(min_length=1, max_length=_MEMORY_LIMITS["maxTextChars"])
    # Whole days since the memory was saved, on the server's clock; only orders ties.
    ageDays: int = Field(ge=0, le=36_500)


class MemorySelectRequest(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    product: Literal["lifestyle", "work"]
    query: str | None = Field(default=None, max_length=_MEMORY_LIMITS["maxQueryChars"])
    limit: int = Field(default=_MEMORY_LIMITS["defaultLimit"], ge=1, le=_MEMORY_LIMITS["maxLimit"])
    items: list[MemoryCandidate] = Field(max_length=_MEMORY_LIMITS["maxItems"])

    @model_validator(mode="after")
    def unique_refs(self) -> "MemorySelectRequest":
        if len({item.ref for item in self.items}) != len(self.items):
            raise ValueError("refs must be unique")
        return self


class HourOutcomes(BaseModel):
    model_config = STRICT
    hour: int = Field(ge=0, le=23)
    kept: int = Field(ge=0, le=100_000)
    deselected: int = Field(ge=0, le=100_000)


class FocusLengthSession(BaseModel):
    """One completed focus session: its planned and measured minutes and how many days ago it started. No id, no task."""
    model_config = STRICT
    plannedMinutes: int = Field(ge=1, le=240)
    focusedMinutes: int = Field(ge=0, le=240)
    daysAgo: int = Field(ge=0, le=400)


class FocusEvidence(BaseModel):
    model_config = STRICT
    currentMinutes: int = Field(ge=15, le=180)
    sessions: list[FocusLengthSession] = Field(max_length=200)


class WeekdayCheckIns(BaseModel):
    model_config = STRICT
    weekday: int = Field(ge=1, le=7)
    scheduled: int = Field(ge=0, le=1000)
    done: int = Field(ge=0, le=1000)

    @model_validator(mode="after")
    def done_within_scheduled(self) -> "WeekdayCheckIns":
        if self.done > self.scheduled:
            raise ValueError("done exceeds scheduled")
        return self


class HabitEvidence(BaseModel):
    """One habit under a request-local ref: its scheduled weekdays and check-ins per weekday. No id, no title."""
    model_config = STRICT
    ref: str = Field(pattern=r"^h\d{1,3}$")
    weekdays: list[int] = Field(min_length=1, max_length=7)
    byWeekday: list[WeekdayCheckIns] = Field(max_length=7)
    latestDaysAgo: int | None = Field(default=None, ge=0, le=400)

    @model_validator(mode="after")
    def valid_days(self) -> "HabitEvidence":
        if len(set(self.weekdays)) != len(self.weekdays) or any(not 1 <= day <= 7 for day in self.weekdays):
            raise ValueError("weekdays must be distinct ISO weekdays")
        if len({row.weekday for row in self.byWeekday}) != len(self.byWeekday):
            raise ValueError("one row per weekday")
        return self


SUPPRESSIBLE = r"^(avoid_day_part:(morning|evening)|focus_length|habit_weekday:h\d{1,3}:[1-7])$"


class ProposalsRequest(BaseModel):
    model_config = STRICT
    schemaVersion: Literal[1]
    sessionsByHour: list[HourOutcomes] = Field(max_length=24)
    suppressed: list[Annotated[str, StringConstraints(pattern=SUPPRESSIBLE)]] = Field(default_factory=list, max_length=360)
    sessionsLatestDaysAgo: int | None = Field(default=None, ge=0, le=400)
    focus: FocusEvidence | None = None
    habits: list[HabitEvidence] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def one_row_per_hour(self) -> "ProposalsRequest":
        if len({row.hour for row in self.sessionsByHour}) != len(self.sessionsByHour):
            raise ValueError("one row per hour")
        if len({habit.ref for habit in self.habits}) != len(self.habits):
            raise ValueError("refs must be unique")
        return self
