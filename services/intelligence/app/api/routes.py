from __future__ import annotations

import logging
from datetime import date
from typing import Any, Callable

from fastapi import APIRouter, Depends, HTTPException, Response

from app.api.models import CaptureInterpretRequest, ClassifyRequest, MemorySelectRequest, PrioritizeRequest, ProposalsRequest, StepRequest, ScenarioInterpretRequest
from app.config import ConfigurationError, limits, provider_settings, service_token
from app.orchestration import agent
from app.orchestration.routing import model_for
from app.providers.base import Provider, ProviderError
from app.providers.factory import create_provider
from app.providers.metered import USAGE_HEADER, MeteredProvider
from app.security.authentication import MIN_TOKEN_LENGTH, require_service_token
from app.security.state_seal import StateError, seal, unseal
from app.capture.interpret import interpret_capture
from app.scenario.interpret import interpret_scenario
from app.prompts.capture import CAPTURE
from app.prompts.classify import CLASSIFY
from app.prompts.scenario import SCENARIO
from app.feedback.proposals import propose
from app.memory.selection import select as select_memories
from app.tasks.classification import suggest_category
from app.tasks.prioritization import prioritize
from app.tools.catalog import CatalogError, catalog

router = APIRouter()
log = logging.getLogger("michael.api")

# Replaced in tests with a scripted model; production always builds from settings.
provider_factory: Callable[..., Provider] = create_provider


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/ready")
def ready() -> dict[str, Any]:
    checks: dict[str, Any] = {"authentication": len(service_token()) >= MIN_TOKEN_LENGTH}
    try:
        checks["tools"] = len(catalog())
    except (OSError, ValueError, CatalogError):
        checks["tools"] = 0
    try:
        settings = provider_settings()
        checks["provider"] = settings.provider
    except ConfigurationError as error:
        checks["provider"] = None
        checks["providerError"] = error.code
    ok = checks["authentication"] and checks["tools"] > 0 and checks["provider"] is not None
    if not ok:
        raise HTTPException(status_code=503, detail={"status": "not_ready", **checks})
    return {"status": "ready", **checks}


def _error(kind: str, code: str) -> dict[str, str]:
    return {"action": "error", "kind": kind, "code": code}


def _sealed(response: dict[str, Any]) -> dict[str, Any]:
    if "state" in response:
        response = {**response, "state": seal(response["state"])}
    return response


@router.post("/v1/agent/step", dependencies=[Depends(require_service_token)])
async def step(request: StepRequest) -> dict[str, Any]:
    try:
        settings = provider_settings()
        ctx = agent.StepContext(provider=provider_factory(settings), settings=settings, limits=limits(settings.provider))
    except ConfigurationError as error:
        return _error("configuration", error.code)
    except ProviderError as error:
        return _error("provider", error.code)

    try:
        if request.start is not None:
            start = request.start
            # Refuse before any data reaches a model the user was not told about.
            if start.expectedProvider != settings.provider:
                return _error("configuration", "AI_PROVIDER_MISMATCH")
            if settings.data_tier == "unpaid" and not start.dataUseAcknowledged:
                return _error("configuration", "DATA_USE_ACKNOWLEDGEMENT_REQUIRED")
            try:
                state = agent.new_state(
                    product=start.product, time_zone=start.timeZone, display_name=start.displayName,
                    allowed_tools=start.allowedTools, messages=[m.model_dump() for m in start.messages],
                    correlation_id=request.correlationId, ctx=ctx,
                    models=start.routing.model_dump() if start.routing else None)
            except CatalogError as error:
                raise HTTPException(status_code=400, detail={"error": "TOOL_SCOPE_INVALID", "message": "A requested tool is outside this product."}) from error
            return _sealed(await agent.start(state, ctx))
        resume = request.resume
        assert resume is not None
        try:
            state = unseal(resume.state)
        except StateError as error:
            raise HTTPException(status_code=400, detail={"error": "STATE_INVALID", "message": "The turn state was not issued by this service."}) from error
        if state.get("correlationId") != request.correlationId:
            raise HTTPException(status_code=400, detail={"error": "STATE_INVALID", "message": "The turn state belongs to another request."})
        outcome = resume.outcome.model_dump(exclude_none=False) if resume.outcome else None
        if outcome and outcome.get("clientPayload") is None:
            outcome.pop("clientPayload", None)
        return _sealed(await agent.run_step(state, ctx, outcome))
    except ProviderError as error:
        return _error("provider", error.code)
    except agent.AgentError as error:
        if error.code == "INVALID_STATE":
            raise HTTPException(status_code=409, detail={"error": "STATE_INVALID", "message": "That step does not fit the turn's state."}) from error
        return _error("agent", error.code)


@router.post("/v1/tasks/prioritize", dependencies=[Depends(require_service_token)])
def prioritize_tasks(request: PrioritizeRequest) -> dict[str, Any]:
    """Deterministic: no model, no provider configuration needed."""
    return {"schemaVersion": 1, **prioritize(request.signals, request.asOfDate)}


@router.post("/v1/memory/select", dependencies=[Depends(require_service_token)])
def select_memory(request: MemorySelectRequest) -> dict[str, Any]:
    """Deterministic ranking of one scope's memories for a question: no model, no provider needed."""
    items = [item.model_dump() for item in request.items]
    return {"schemaVersion": 1, **select_memories(request.query, items, request.limit)}


@router.post("/v1/feedback/proposals", dependencies=[Depends(require_service_token)])
def feedback_proposals(request: ProposalsRequest) -> dict[str, Any]:
    """Deterministic preference proposals from one user's counts (plan outcomes, focus lengths, habit weekdays): no model, no ids."""
    rows = [row.model_dump() for row in request.sessionsByHour]
    return {"schemaVersion": 1, **propose(
        rows, list(request.suppressed), sessions_latest_days_ago=request.sessionsLatestDaysAgo,
        focus=request.focus.model_dump() if request.focus else None, habits=[habit.model_dump() for habit in request.habits],
    )}


@router.post("/v1/tasks/classify", dependencies=[Depends(require_service_token)])
async def classify_task(request: ClassifyRequest, response: Response) -> dict[str, Any]:
    """One category suggestion for one task, chosen only from the registry."""
    try:
        settings = provider_settings()
        provider = MeteredProvider(provider_factory(settings))
    except ConfigurationError as error:
        return _error("configuration", error.code)
    except ProviderError as error:
        return _error("provider", error.code)
    # Refuse before any record reaches a model the user was not told about.
    if request.expectedProvider != settings.provider:
        return _error("configuration", "AI_PROVIDER_MISMATCH")
    if settings.data_tier == "unpaid" and not request.dataUseAcknowledged:
        return _error("configuration", "DATA_USE_ACKNOWLEDGEMENT_REQUIRED")
    model = model_for(settings.provider, settings.model, request.model)
    try:
        suggestion = await suggest_category(
            provider=provider, provider_name=settings.provider, model=model, product=request.product,
            title=request.record.title, description=request.record.description,
            timeout_s=limits(settings.provider).timeout_ms / 1000,
        )
    except ProviderError as error:
        return _error("provider", error.code)
    finally:
        response.headers[USAGE_HEADER] = provider.header(settings.provider, model, CLASSIFY.version)
    return {
        "action": "suggestion",
        "categoryKey": suggestion.category_key,
        "confidence": suggestion.confidence,
        "sourceRef": suggestion.source_ref,
    }


@router.post("/v1/capture/interpret", dependencies=[Depends(require_service_token)])
async def interpret_capture_route(request: CaptureInterpretRequest, response: Response) -> dict[str, Any]:
    """One capture, interpreted: by the model when the person allows it, else by the deterministic rules."""
    try:
        today = date.fromisoformat(request.today)
    except ValueError as error:
        raise HTTPException(status_code=400, detail={"error": "INVALID_DATE", "message": "today must be a real date."}) from error
    provider = None
    settings = None
    if request.useModel:
        try:
            settings = provider_settings()
            provider = MeteredProvider(provider_factory(settings))
        except (ConfigurationError, ProviderError):
            provider = None
        if settings is not None and provider is not None:
            # Same refusals as a chat turn: only the provider the person was told about, with their acknowledgement.
            if request.expectedProvider != settings.provider:
                return _error("configuration", "AI_PROVIDER_MISMATCH")
            if settings.data_tier == "unpaid" and not request.dataUseAcknowledged:
                return _error("configuration", "DATA_USE_ACKNOWLEDGEMENT_REQUIRED")
    model = model_for(settings.provider, settings.model, request.model) if settings and provider else None
    goals = [candidate.model_dump() for candidate in request.goals]
    projects = [candidate.model_dump() for candidate in request.projects]
    result = await interpret_capture(
        text=request.text, today=today, goals=goals, projects=projects,
        provider=provider, model=model,
        timeout_s=min(20.0, limits(settings.provider).timeout_ms / 1000) if settings and provider else 0,
    )
    if settings and provider and model:
        response.headers[USAGE_HEADER] = provider.header(settings.provider, model, CAPTURE.version)
    if request.useModel and provider is None:
        result = {**result, "fallbackReason": "MODEL_UNAVAILABLE"}
    return {"schemaVersion": 1, "action": "interpretation", **result, "promptVersion": CAPTURE.version}


@router.post("/v1/scenario/interpret", dependencies=[Depends(require_service_token)])
async def interpret_scenario_route(request: ScenarioInterpretRequest, response: Response) -> dict[str, Any]:
    """A what-if question as structured assumptions, for the person to confirm before any simulation."""
    provider = None
    settings = None
    if request.useModel:
        try:
            settings = provider_settings()
            provider = MeteredProvider(provider_factory(settings))
        except (ConfigurationError, ProviderError):
            provider = None
        if settings is not None and provider is not None:
            if request.expectedProvider != settings.provider:
                return _error("configuration", "AI_PROVIDER_MISMATCH")
            if settings.data_tier == "unpaid" and not request.dataUseAcknowledged:
                return _error("configuration", "DATA_USE_ACKNOWLEDGEMENT_REQUIRED")
    model = model_for(settings.provider, settings.model, request.model) if settings and provider else None
    result = await interpret_scenario(
        text=request.text, provider=provider, model=model,
        timeout_s=min(20.0, limits(settings.provider).timeout_ms / 1000) if settings and provider else 0,
    )
    if settings and provider and model:
        response.headers[USAGE_HEADER] = provider.header(settings.provider, model, SCENARIO.version)
    if request.useModel and provider is None:
        result = {**result, "fallbackReason": "MODEL_UNAVAILABLE"}
    return {"schemaVersion": 1, "action": "interpretation", **result, "promptVersion": SCENARIO.version}
