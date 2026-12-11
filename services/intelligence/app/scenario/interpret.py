"""A what-if question, interpreted (PR 3, Feature B): the model proposes, these checks decide what is kept.

The model may split a question into up to three commitments and name them; its amounts are kept only when the
text states them (rules.stated_minutes / stated_weeks), else they are dropped and asked for. When no model may
read the text, or it fails or answers out of shape, the deterministic rules answer and say why. Either way the
person confirms or edits the assumptions before anything is simulated, and the simulation itself is
deterministic and runs in the app, never here.
"""
from __future__ import annotations

import json
import re
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.prompts.scenario import SCENARIO
from app.providers.base import Provider, ProviderError
from app.scenario import rules

STRICT = ConfigDict(extra="forbid")
_JSON_OBJECT = re.compile(r"\{.*\}", re.DOTALL)


class ModelCommitment(BaseModel):
    model_config = STRICT
    title: str = Field(min_length=1, max_length=80)
    minutesPerWeek: float | None = None
    weeks: float | None = None


class ModelReply(BaseModel):
    model_config = STRICT
    commitments: list[ModelCommitment] = Field(min_length=1, max_length=3)
    questions: list[str] = Field(default_factory=list, max_length=4)


def parse_model_reply(text: str) -> ModelReply | None:
    match = _JSON_OBJECT.search(text or "")
    if not match:
        return None
    try:
        return ModelReply.model_validate(json.loads(match.group(0)))
    except (json.JSONDecodeError, ValidationError):
        return None


def ground(reply: ModelReply, text: str) -> dict[str, Any]:
    """Keeps only amounts the text states; a dropped amount becomes a question."""
    minutes = rules.stated_minutes(text)
    weeks = rules.stated_weeks(text)
    questions = [question.strip()[:200] for question in reply.questions if question.strip()]
    commitments = []
    for item in reply.commitments:
        title = " ".join(item.title.split())[:80]
        per_week = round(item.minutesPerWeek) if item.minutesPerWeek is not None else None
        if per_week is not None and per_week not in minutes:
            per_week = None
        if per_week is None:
            questions.append(f"How many hours a week would “{title}” take?")
        span = round(item.weeks) if item.weeks is not None else None
        stated = span is not None and span in weeks
        commitments.append({"title": title, "minutesPerWeek": per_week, "weeks": span if stated else rules.DEFAULT_WEEKS, "weeksStated": stated})
    if not any(commitment["weeksStated"] for commitment in commitments):
        questions.append(f"For how long? It is set to {rules.DEFAULT_WEEKS} weeks until you change it.")
    return {"commitments": commitments, "questions": list(dict.fromkeys(questions))[:4]}


async def interpret_scenario(*, text: str, provider: Provider | None, model: str | None, timeout_s: float) -> dict[str, Any]:
    if provider is None or model is None:
        return {**rules.interpret(text), "source": "rules", "fallbackReason": None}
    try:
        response = await provider.generate(
            model=model, system_instruction=SCENARIO.text("instruction"),
            messages=[{"role": "user", "content": SCENARIO.text("request", text=text)}], tools=[], timeout_s=timeout_s,
        )
    except ProviderError:
        return {**rules.interpret(text), "source": "rules", "fallbackReason": "MODEL_UNAVAILABLE"}
    reply = parse_model_reply(response.text)
    if reply is None:
        return {**rules.interpret(text), "source": "rules", "fallbackReason": "MODEL_INVALID"}
    return {**ground(reply, text), "source": "model", "fallbackReason": None}
