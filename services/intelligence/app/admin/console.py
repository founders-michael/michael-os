"""What the MichaelOS admin console may ask the engine: what it is running, how it would handle a message, and
how a drafted instruction behaves. Called only by the Next.js server, for an admin it has already authorized.

Nothing here reads a person's data: every message is typed by the admin or comes from the fixed evaluation
datasets. Nothing here changes the engine either: the instruction in use is the registry's, and a draft lives
only for the request that carries it. A prompt is published by a release (app/prompts/registry.py).
"""
from __future__ import annotations

import asyncio
import dataclasses
import json
import time
from string import Template
from typing import Any

from app.config import Limits, ProviderSettings
from app.guards.figure_containment import check_figure_containment
from app.guards.time_containment import check_time_containment
from app.guards.write_claims import review_write_claims
from app.orchestration import agent, intents, routing
from app.orchestration import instruction as inst
from app.orchestration.text import safe_text
from app.prompts.capture import CAPTURE
from app.prompts.classify import CLASSIFY
from app.prompts.michael import MICHAEL
from app.prompts.registry import PromptSet, trace_fields
from app.prompts.scenario import SCENARIO
from app.providers.base import Provider
from app.providers.metered import MeteredProvider
from app.tools.catalog import catalog

# The console is LifestyleOS only: WorkOS sections and replies are left out of everything it is shown.
PRODUCT = "lifestyle"
SETS: tuple[PromptSet, ...] = (MICHAEL, CAPTURE, SCENARIO, CLASSIFY)
GUARDS = ("figures", "times", "save_claims")
EVAL_DATASETS = ("michael-v1", "michael-v2")


class DraftError(Exception):
    """A drafted section the engine could not use: an unknown key, or a placeholder it would not fill."""


class EvaluationUnavailable(Exception):
    """The evaluation datasets are not installed beside this service."""


def estimate_tokens(text: str) -> int:
    """Four characters a token: close enough to compare two drafts, and never shown as a provider's count."""
    return (len(text) + 3) // 4


def _identifiers(text: str) -> list[str]:
    return sorted(set(Template(text).get_identifiers()))


def describe_prompts() -> list[dict[str, Any]]:
    described = []
    for prompt in SETS:
        entries = [
            {"key": section.key, "kind": "section", "text": section.text, "placeholders": _identifiers(section.text), "tokens": estimate_tokens(section.text)}
            for section in prompt.sections if PRODUCT in section.products
        ] + [
            {"key": key, "kind": "text", "text": text, "placeholders": _identifiers(text), "tokens": estimate_tokens(text)}
            for key, text in prompt.texts.items() if not key.endswith(".work")
        ]
        described.append({"name": prompt.name, **trace_fields(prompt), "entries": entries, "tokens": sum(entry["tokens"] for entry in entries)})
    return described


def describe(settings: ProviderSettings, limits: Limits) -> dict[str, Any]:
    return {
        "provider": settings.provider, "model": settings.model, "dataTier": settings.data_tier,
        "limits": {
            "maxToolCalls": limits.max_tool_calls, "maxIterations": limits.max_iterations,
            "timeoutMs": limits.timeout_ms, "maxOutputChars": limits.max_output_chars,
        },
        "guards": list(GUARDS), "routes": list(routing.ROUTES), "prompts": describe_prompts(),
    }


def draft(overrides: dict[str, str]) -> PromptSet:
    """Michael's instruction with some sections reworded. A section keeps its place, its product and its placeholders."""
    if not overrides:
        return MICHAEL
    known = {section.key: section for section in MICHAEL.sections if PRODUCT in section.products}
    for key, text in overrides.items():
        if key not in known:
            raise DraftError(f"{key} is not a section of Michael's instruction.")
        template = Template(text)
        if not template.is_valid():
            raise DraftError("A variable is written ${name}. Write $$ for a dollar sign.")
        unknown = sorted(set(template.get_identifiers()) - set(_identifiers(known[key].text)))
        if unknown:
            raise DraftError(f"This section has no variable called {unknown[0]}.")
    return dataclasses.replace(MICHAEL, version=f"{MICHAEL.version}-draft", sections=tuple(
        dataclasses.replace(section, text=overrides[section.key]) if section.key in overrides and PRODUCT in section.products else section
        for section in MICHAEL.sections
    ))


def _instruction(prompt: PromptSet, time_zone: str) -> str:
    return inst.system_instruction(PRODUCT, inst.local_today(time_zone), time_zone, None, prompt)


def check_reply(reply: str, sources: list[Any]) -> dict[str, Any]:
    """What each guard would decide about a reply, given what was said and looked up."""
    figures = check_figure_containment(reply, sources)
    times = check_time_containment(reply, sources)
    review = review_write_claims(reply, [])
    return {
        "unsupportedFigures": len(figures.uncontained), "inventedTimes": list(times.invented)[:10], "falseSaveClaim": review.corrected,
        # As the engine would answer: a claim is corrected, a reply with made-up figures or times is withheld.
        "outcome": "withheld" if not (figures.contained and times.contained) else "corrected" if review.corrected else "answered",
        "delivered": review.message if figures.contained and times.contained else inst.ungrounded_reply(PRODUCT),
    }


class _NoProvider:
    """Stands in where no model may be called."""

    async def generate(self, **_: Any) -> Any:
        raise AssertionError("a preview never calls a model")

    continue_with_tools = generate


def preview(*, message: str, time_zone: str, allowed_tools: list[str], models: dict[str, Any] | None, reply: str | None, settings: ProviderSettings, limits: Limits) -> dict[str, Any]:
    """How a message would be handled, up to the model: its route, its model and the lookups run first. Calls no model."""
    ctx = agent.StepContext(provider=_NoProvider(), settings=settings, limits=limits)  # type: ignore[arg-type]
    state = agent.new_state(
        product=PRODUCT, time_zone=time_zone, display_name=None, allowed_tools=allowed_tools,
        messages=[{"role": "user", "content": message}], correlation_id="admin-preview", ctx=ctx, models=models or {})
    tools = [catalog()[name].for_model() for name in state["allowedTools"]]
    dates = intents.plan_dates(message, inst.date_of(state["today"]))
    return {
        "route": state["route"], "model": state["model"], "fallbackModel": state["fallbackModel"], "timeoutMs": state["limits"]["timeoutMs"],
        "intents": {
            "planning": intents.asks_to_plan(message), "month": intents.asks_to_plan_month(message), "priorities": intents.asks_for_priorities(message),
            "briefing": intents.asks_for_briefing(message), "context": intents.context_intent(message),
        },
        "planDates": [dates[0].isoformat(), dates[1].isoformat()] if dates else None,
        "lookups": [item["name"] for item in agent.prefetch_queue(state)],
        "estimatedInputTokens": estimate_tokens(_instruction(MICHAEL, time_zone)) + estimate_tokens(json.dumps(tools, ensure_ascii=False)) + estimate_tokens(message),
        "reply": check_reply(reply, [message, state["today"]]) if reply else None,
    }


async def try_prompt(*, message: str, time_zone: str, overrides: dict[str, str], provider: Provider, model: str, limits: Limits) -> dict[str, Any]:
    """One made-up message answered by one model with Michael's instruction, or a draft of it. No tools: the answer
    shows tone and rules, not data, and the guards judge it as they would any reply."""
    prompt = draft(overrides)
    instruction = _instruction(prompt, time_zone)
    metered = MeteredProvider(provider)
    started = time.monotonic()
    response = await metered.generate(
        model=model, system_instruction=instruction, messages=[{"role": "user", "content": message}], tools=[], timeout_s=limits.timeout_ms / 1000)
    text = safe_text(response.text, limits.max_output_chars)
    return {
        "reply": text, "checked": check_reply(text, [message, inst.local_today(time_zone)]) if text else None,
        "model": model, "draft": bool(overrides), **trace_fields(prompt), "instructionTokens": estimate_tokens(instruction),
        "usage": {"inputTokens": metered.usage.get("inputTokens", 0), "outputTokens": metered.usage.get("outputTokens", 0)},
        "ms": int((time.monotonic() - started) * 1000),
    }


def _cases() -> list[Any]:
    try:
        from evals.harness import load
        return [case for name in EVAL_DATASETS for case in load(name).cases if case.product == PRODUCT]
    except (ImportError, OSError) as error:
        raise EvaluationUnavailable() from error


def _sample(cases: list[Any], size: int) -> list[Any]:
    """The first case of each area in turn: the same cases every time, so two runs can be compared."""
    by_area: dict[str, list[Any]] = {}
    for case in cases:
        by_area.setdefault(case.id.split(".")[0], []).append(case)
    chosen: list[Any] = []
    depth = 0
    while len(chosen) < min(size, len(cases)):
        chosen.extend(rows[depth] for _, rows in sorted(by_area.items()) if depth < len(rows))
        depth += 1
    return chosen[:size]


async def evaluate(*, live: bool, sample: int, overrides: dict[str, str], provider: Provider | None, model: str, settings: ProviderSettings, limits: Limits) -> dict[str, Any]:
    """Michael's evaluation cases through the real engine.

    Replay gives every case its reference answer: it proves the lookups and guards let a correct answer through,
    costs nothing and cannot judge a draft. Live asks the model a fixed sample, with the draft when there is one.
    """
    cases = _cases()
    from evals.harness import ReferenceModel, run_case, summarize
    prompt = draft(overrides)
    metered = MeteredProvider(provider) if live and provider is not None else None
    # The harness starts turns with the configured model; a live run measures the one asked for.
    run_settings = dataclasses.replace(settings, model=model)
    if metered is not None:
        cases = _sample(cases, sample)
        gate = asyncio.Semaphore(3)

        async def one(case: Any) -> Any:
            async with gate:
                return await run_case(case, metered, run_settings, limits, prompt)

        outcomes = list(await asyncio.gather(*(one(case) for case in cases)))
    else:
        outcomes = [await run_case(case, ReferenceModel(case), run_settings, limits, prompt) for case in cases]
    return {
        "mode": "live" if live else "replay", "datasets": list(EVAL_DATASETS), "provider": settings.provider,
        "model": model if live else None, "draft": bool(overrides), **trace_fields(prompt), "summary": summarize(outcomes),
        # Case names and which expectation failed: the cases are fictional and written by us.
        "failures": [{"case": outcome.case_id, "reasons": [reason[:200] for reason in outcome.failures[:4]]} for outcome in outcomes if not outcome.passed][:40],
        "usage": {"inputTokens": metered.usage.get("inputTokens", 0), "outputTokens": metered.usage.get("outputTokens", 0)} if metered else None,
    }
