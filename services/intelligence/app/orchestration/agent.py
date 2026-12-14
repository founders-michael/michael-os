"""Michael's turn, run one step at a time.

Carried over from the removed TypeScript `runAIAgent`, with one structural change: this
service never runs a tool. When the model asks for one, the step returns
`execute` with the call, and the Next.js server runs it inside the user's own
authenticated request — through the same executors, authorization and domain
services as before — and sends the outcome back in the next step. Python
therefore holds no credentials and has no path to any data; it sees only what
those tools return.

Steps and what the caller does with each:

    execute  -> emit tool-start, run the tool, emit tool-end, resume with the outcome
    compose  -> emit composing, resume with nothing (the model is called next)
    final    -> the reviewed answer
    error    -> a provider, agent or configuration failure, by code

Everything the turn needs between steps travels in a sealed state
(`app.security.state_seal`). The rules carried over unchanged and are pinned by
`tests/fixtures/golden.json` and `tests/test_agent.py`: bounded calls and iterations, one planner
proposal and three drafts per reply, the grounding retry, figure containment and
the write-claim guard. Track 1 added time containment (E6) and the lookups the engine
runs before the model (memories, the ranking, the PersonalContext, the planner), which
execute as attempt 0 so what they hand the client belongs to the accepted attempt.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any, Callable

from app.config import Limits, ProviderSettings
from app.context.personal import INTENT_SECTIONS, fit_to_budget, parse_context
from app.guards.figure_containment import check_figure_containment
from app.guards.time_containment import check_time_containment
from app.guards.write_claims import review_write_claims
from app.orchestration import instruction as inst
from app.orchestration import intents, routing
from app.orchestration.text import bounded_tool_result, safe_text, utf16_slice
from app.prompts.registry import PromptSet, trace_fields
from app.providers.base import Provider, ProviderError, ProviderResponse, ToolResult
from app.tools.catalog import ToolDeclaration, arguments_have_valid_shape, catalog, tools_for

log = logging.getLogger("michael.agent")

PROPOSAL_TOOL = "prepare_schedule_proposal"
# Phase 5: before the model's first call, the engine itself asks for the memories
# that match the user's message, so Michael never answers a question his saved
# memories cover without them. The lookup runs like any tool (in the user's own
# request, filtered in SQL, ranked here); only memories that match are shown to
# the model, attached to the user's message.
MEMORY_TOOLS = {"lifestyle": "get_my_memories", "work": "get_organization_memories"}
MEMORY_PREFETCH_ID = "memory-prefetch"
PRIORITY_PREFETCH_ID = "priority-prefetch"
# E2: a question about planning, reviewing or advice reads the user's saved context first, with the
# sections that kind of question needs (app/context/personal.py), so the answer never depends on the
# model choosing get_my_context.
CONTEXT_TOOL = "get_my_context"
CONTEXT_PREFETCH_ID = "context-prefetch"
# E6: a request to plan the user's own time runs the deterministic planner first, for the dates the request
# names (intents.plan_dates), so session times only ever come from it.
PLAN_PREFETCH_ID = "plan-prefetch"
# Feature D: "brief me" or "how does my day look?" reads the daily overview, with its morning briefing, first.
BRIEFING_PREFETCH_ID = "briefing-prefetch"
# Prefetches run before attempt 1, as attempt 0: what they hand the client (a planner proposal) is delivered
# with whichever attempt's reply is accepted.
PREFETCH_ATTEMPT = 0
MEMORY_QUERY_MAX = 200


class AgentError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass
class StepContext:
    provider: Provider
    settings: ProviderSettings
    limits: Limits
    now_ms: Callable[[], int] = lambda: int(time.time() * 1000)
    # The instruction in use. Only an evaluation of a draft passes another (app/admin/console.py).
    prompt: PromptSet = inst.PROMPT


def _new_turn() -> dict[str, Any]:
    return {
        "activity": [], "seen": [], "draftKinds": [], "proposals": 0,
        "totalCalls": 0, "iteration": 0,
        "continuation": None,
        "pending": [], "cursor": 0, "results": [], "awaiting": None,
    }


def _declarations(state: dict[str, Any]) -> list[ToolDeclaration]:
    known = catalog()
    return [known[name] for name in state["allowedTools"]]


def _system(state: dict[str, Any], ctx: StepContext) -> str:
    return inst.system_instruction(state["product"], state["today"], state.get("timeZone"), state.get("displayName"), ctx.prompt)


def _options(state: dict[str, Any]) -> dict[str, Any]:
    """The model in use's own generation settings, when the published routing gives it some."""
    options = (state.get("options") or {}).get(state["model"])
    return {"options": options} if options else {}


def _remaining_s(state: dict[str, Any], ctx: StepContext) -> float:
    return max(0.0, (state["deadline"] - ctx.now_ms()) / 1000)


def _remaining_ms(state: dict[str, Any], ctx: StepContext) -> int:
    return max(0, state["deadline"] - ctx.now_ms())


def _expired(state: dict[str, Any], ctx: StepContext) -> bool:
    return ctx.now_ms() >= state["deadline"]


def _with_note(messages: list[dict[str, str]], note: str, user_only: bool) -> list[dict[str, str]]:
    if not messages or (user_only and messages[-1]["role"] != "user"):
        return messages
    last = messages[-1]
    return [*messages[:-1], {"role": last["role"], "content": f"{last['content']}\n\n{note}"}]


def _trace(state: dict[str, Any]) -> dict[str, Any]:
    # Pre-trace states (a turn in flight across a deploy) start counting from here.
    return state.setdefault("trace", {"modelCalls": 0, "modelMs": 0, "usage": {}})


def _final(state: dict[str, Any], message: str, activity: list[dict[str, str]], payload_attempt: int | None, reply: str) -> dict[str, Any]:
    """The reviewed answer, with the turn's trace: which prompt, provider and model, how many calls, how long.

    `usage` is the whole reply's: every model call, both attempts, the withheld ones included.
    `reply` is what the guards decided: answered, corrected (a false save claim replaced), withheld, lookup_limit.
    """
    trace = _trace(state)
    response: dict[str, Any] = {"action": "final", "message": message, "toolActivity": activity, "payloadAttempt": payload_attempt}
    if trace["usage"]:
        response["usage"] = dict(trace["usage"])
    response["trace"] = {
        **trace_fields(inst.PROMPT), "provider": state["provider"], "model": state["model"],
        "attempts": state["attempt"], "modelCalls": trace["modelCalls"], "modelMs": trace["modelMs"], "reply": reply,
    }
    # Only for a turn that asked for a routing, so a server from before routing never meets a field it refuses.
    if state.get("route"):
        response["trace"].update(route=state["route"], failover=bool(state.get("failedOver")))
    return response


async def _call_model(state: dict[str, Any], ctx: StepContext, call: Callable[[float], Any]) -> ProviderResponse:
    """A provider call bounded by the turn's deadline; a failure after it is a timeout."""
    if _expired(state, ctx):
        raise AgentError("REQUEST_TIMEOUT")
    trace = _trace(state)
    started = ctx.now_ms()
    try:
        response = await call(_remaining_s(state, ctx))
    except Exception:
        if _expired(state, ctx):
            raise AgentError("REQUEST_TIMEOUT") from None
        raise
    trace["modelCalls"] += 1
    trace["modelMs"] += max(0, ctx.now_ms() - started)
    for key, value in (response.usage or {}).items():
        if isinstance(value, int) and value >= 0:
            trace["usage"][key] = trace["usage"].get(key, 0) + value
    return response


async def _generate(state: dict[str, Any], ctx: StepContext, messages: list[dict[str, str]]) -> ProviderResponse:
    """One attempt's first call, with the turn's model. If that model is down, limited or gone and the published
    routing names another, the attempt starts once more on it. Only here: a later call continues one model's own
    tool exchange, which another model cannot pick up."""
    async def call(timeout: float) -> ProviderResponse:
        return await ctx.provider.generate(
            model=state["model"], system_instruction=_system(state, ctx), messages=messages,
            tools=[d.for_model() for d in _declarations(state)], timeout_s=timeout, **_options(state))

    try:
        return await _call_model(state, ctx, call)
    except ProviderError as error:
        fallback = state.get("fallbackModel")
        if error.code not in routing.FAILOVER_CODES or not fallback or fallback == state["model"] or state.get("failedOver"):
            raise
        log.warning("[ai-agent] The model answered %s; trying the fallback model (%s).", error.code, state["correlationId"])
        state["model"], state["failedOver"] = fallback, True
        return await _call_model(state, ctx, call)


def _latest_user_message(state: dict[str, Any]) -> str:
    return next((m["content"] for m in reversed(state["messages"]) if m["role"] == "user"), "")


def _memory_messages(state: dict[str, Any]) -> list[dict[str, str]]:
    """The conversation as the model sees it: what the engine looked up attached to the latest user message."""
    notes = state.get("contextNotes") or []
    return _with_note(state["messages"], "\n\n".join(notes), user_only=True) if notes else state["messages"]


def _seed_prefetched(state: dict[str, Any]) -> None:
    """Prefetched results are sources of this reply: shown as used, their figures and times may be repeated,
    and a prefetched planner proposal is the reply's one proposal."""
    for prefetched in state.get("prefetchedSources") or []:
        state["turn"]["activity"].append({"name": prefetched["name"], "status": "completed"})
        state["turn"]["seen"].append(prefetched["result"])
    state["turn"]["seen"].extend(state.get("engineFacts") or [])
    state["turn"]["proposals"] += state.get("prefetchedProposals", 0)


def prefetch_queue(state: dict[str, Any]) -> list[dict[str, Any]]:
    """What the engine looks up before the model runs: memories always; the ranking when the question asks for an
    order; the PersonalContext for planning, review, advice and "about me" questions; the planner for a request to
    plan the user's time; the daily overview with its briefing for "how does my day look?" (intents.py)."""
    product = state["product"]
    message = _latest_user_message(state)
    query = utf16_slice(message.strip(), MEMORY_QUERY_MAX).strip()
    queue: list[dict[str, Any]] = []
    memory_tool = MEMORY_TOOLS.get(product)
    if memory_tool in state["allowedTools"] and query:
        queue.append({"id": MEMORY_PREFETCH_ID, "name": memory_tool, "kind": "memory", "arguments": {"about": query}})
    priority_tool = intents.PRIORITY_TOOLS.get(product)
    ranking = priority_tool in state["allowedTools"] and intents.asks_for_priorities(message)
    if ranking:
        queue.append({"id": PRIORITY_PREFETCH_ID, "name": priority_tool, "kind": "priorities", "arguments": {}})
    intent = intents.context_intent(message)
    # "What should I do first?" also reads as advice; the ranking is its answer, so no context is added to it.
    if intent == "advice" and ranking:
        intent = None
    dates = intents.plan_dates(message, inst.date_of(state["today"])) if PROPOSAL_TOOL in state["allowedTools"] else None
    # When the planner answers a planning request, its proposal covers tasks, calendar, availability and habits.
    if dates and intent == "plan":
        intent = "schedule"
    if intent and CONTEXT_TOOL in state["allowedTools"]:
        arguments: dict[str, Any] = {"sections": list(INTENT_SECTIONS[intent])}
        # Knowledge entries are chosen by what the question is about: the user's own words, as for memories.
        if "knowledge" in INTENT_SECTIONS[intent] and query:
            arguments["about"] = query
        queue.append({"id": CONTEXT_PREFETCH_ID, "name": CONTEXT_TOOL, "kind": "context", "intent": intent, "arguments": arguments})
    if dates:
        queue.append({"id": PLAN_PREFETCH_ID, "name": PROPOSAL_TOOL, "kind": "plan", "arguments": {"fromDate": dates[0].isoformat(), "toDate": dates[1].isoformat()}})
    # A request to plan is answered by the planner; otherwise a question about how today looks reads the briefing.
    briefing_tool = intents.BRIEFING_TOOLS.get(product)
    if not dates and briefing_tool in state["allowedTools"] and intents.asks_for_briefing(message):
        queue.append({"id": BRIEFING_PREFETCH_ID, "name": briefing_tool, "kind": "briefing", "arguments": {}})
    return queue


def _execute_next_prefetch(state: dict[str, Any], ctx: StepContext) -> dict[str, Any]:
    item = state["prefetchQueue"].pop(0)
    state["phase"] = "prefetch"
    state["prefetch"] = item
    return {"action": "execute", "call": {"id": item["id"], "name": item["name"], "arguments": item["arguments"]}, "attempt": PREFETCH_ATTEMPT, "remainingMs": _remaining_ms(state, ctx), "state": state}


async def start(state: dict[str, Any], ctx: StepContext) -> dict[str, Any]:
    """Begin attempt 1. `state` was built by `new_state`. Runs the engine's own lookups first, then the model."""
    state["prefetchQueue"] = prefetch_queue(state)
    state["contextNotes"] = []
    state["prefetchedSources"] = []
    # Facts the engine itself tells the model (the planner's 7-day limit) are sources too, like a tool result.
    state["engineFacts"] = []
    # A month is not planned (Track 2): the planner takes 7 days, so Michael is told to offer a week instead.
    if PROPOSAL_TOOL in state["allowedTools"] and intents.asks_to_plan_month(_latest_user_message(state)):
        state["contextNotes"].append(inst.MONTH_NOTE)
        state["engineFacts"].append(inst.MONTH_NOTE)
    if state["prefetchQueue"]:
        return _execute_next_prefetch(state, ctx)
    return await _first_model_call(state, ctx)


def _matched_memories(outcome: dict[str, Any]) -> list[dict[str, Any]]:
    if outcome.get("status") != "completed":
        return []
    result = outcome.get("modelResult")
    memories = result.get("memories") if isinstance(result, dict) else None
    if not isinstance(memories, list):
        return []
    return [
        {"text": m["text"], "writtenOn": m.get("writtenOn")}
        for m in memories
        if isinstance(m, dict) and m.get("aboutThisQuestion") is True and isinstance(m.get("text"), str)
    ]


async def record_prefetch(state: dict[str, Any], outcome: dict[str, Any], ctx: StepContext) -> dict[str, Any]:
    """The server ran one of the engine's lookups. A failure never blocks the answer: the model still has the tool."""
    if _expired(state, ctx):
        raise AgentError("REQUEST_TIMEOUT")
    prefetch = state.get("prefetch")
    if state["phase"] != "prefetch" or not prefetch or outcome["callId"] != prefetch["id"]:
        raise AgentError("INVALID_STATE")
    if prefetch["kind"] == "memory":
        matched = _matched_memories(outcome)
        if matched:
            state["prefetchedSources"].append({"name": prefetch["name"], "result": bounded_tool_result(matched)})
            state["contextNotes"].append(inst.memory_context_note(state["product"], matched))
    elif prefetch["kind"] == "context":
        context = parse_context(outcome.get("modelResult")) if outcome.get("status") == "completed" else None
        if context is not None:
            fitted = fit_to_budget(context, INTENT_SECTIONS[prefetch["intent"]])
            state["prefetchedSources"].append({"name": prefetch["name"], "result": fitted})
            state["contextNotes"].append(inst.personal_context_note(fitted))
        elif outcome.get("status") == "completed":
            log.warning("[ai-agent] A context lookup did not match its contract; answering without it (%s).", state["correlationId"])
    elif prefetch["kind"] == "plan":
        if outcome.get("status") == "completed" and isinstance(outcome.get("modelResult"), dict):
            bounded = bounded_tool_result(catalog()[prefetch["name"]].guide(outcome["modelResult"]))
            state["prefetchedSources"].append({"name": prefetch["name"], "result": bounded})
            state["contextNotes"].append(inst.plan_context_note(prefetch["arguments"], bounded))
            # The reply's one proposal: the model may not prepare a second.
            if (outcome.get("clientPayload") or {}).get("kind") == "planningProposal":
                state["prefetchedProposals"] = 1
        else:
            # The planner was unreachable or timed out: Michael says so instead of planning on his own.
            state["contextNotes"].append(inst.PLAN_FAILED_NOTE)
            state.setdefault("engineFacts", []).append(inst.PLAN_FAILED_NOTE)
    elif prefetch["kind"] == "briefing":
        if outcome.get("status") == "completed" and isinstance(outcome.get("modelResult"), dict):
            bounded = bounded_tool_result(catalog()[prefetch["name"]].guide(outcome["modelResult"]))
            state["prefetchedSources"].append({"name": prefetch["name"], "result": bounded})
            state["contextNotes"].append(inst.briefing_context_note(bounded))
    elif outcome.get("status") == "completed" and isinstance(outcome.get("modelResult"), dict):
        bounded = bounded_tool_result(catalog()[prefetch["name"]].guide(outcome["modelResult"]))
        state["prefetchedSources"].append({"name": prefetch["name"], "result": bounded})
        state["contextNotes"].append(inst.priority_context_note(prefetch["name"], bounded))
    if outcome.get("status") != "completed":
        log.warning("[ai-agent] A prefetch lookup failed; answering without it (%s).", state["correlationId"])
    state["prefetch"] = None
    if state["prefetchQueue"]:
        return _execute_next_prefetch(state, ctx)
    state["phase"] = "model"
    return await _first_model_call(state, ctx)


async def _first_model_call(state: dict[str, Any], ctx: StepContext) -> dict[str, Any]:
    _seed_prefetched(state)
    first = _with_note(_memory_messages(state), inst.FRESH_DATA_NOTE, user_only=True)
    return await _advance(state, await _generate(state, ctx, first), ctx)


def new_state(*, product: str, time_zone: str | None, display_name: str | None, allowed_tools: list[str], messages: list[dict[str, str]], correlation_id: str, ctx: StepContext, models: dict[str, Any] | None = None) -> dict[str, Any]:
    """`models` is the published routing (orchestration/routing.py): a model per kind of message, a fallback and a time limit."""
    tools_for(product, allowed_tools)  # refuses a name outside the product
    started = ctx.now_ms()
    timeout_ms = ctx.limits.timeout_ms
    provider, configured = ctx.settings.provider, ctx.settings.model
    routed: dict[str, Any] = {}
    chosen = configured
    if models is not None:
        route = routing.route_for(next((m["content"] for m in reversed(messages) if m["role"] == "user"), ""))
        chosen = routing.model_for(provider, configured, models.get(route))
        fallback = models.get("fallback")
        routed = {"route": route, "fallbackModel": fallback if routing.fits(provider, fallback) else None, "options": models.get("options") or {}}
        # A local model keeps the longer limit its own configuration gives it.
        if models.get("timeoutMs"):
            timeout_ms = max(models["timeoutMs"], timeout_ms) if provider == "ollama" else models["timeoutMs"]
    return {
        "v": 1, "correlationId": correlation_id, "provider": provider, "model": chosen, "configuredModel": configured, **routed,
        "product": product, "timeZone": time_zone, "displayName": display_name,
        "today": inst.local_today(time_zone), "allowedTools": list(dict.fromkeys(allowed_tools)),
        "limits": {"maxToolCalls": ctx.limits.max_tool_calls, "maxIterations": ctx.limits.max_iterations, "maxOutputChars": ctx.limits.max_output_chars, "timeoutMs": timeout_ms},
        "startedAt": started, "deadline": started + timeout_ms,
        "messages": messages,
        # What the user said may be repeated back; Michael's own earlier replies may not.
        "userStated": [m["content"] for m in messages if m["role"] == "user"],
        "attempt": 1, "firstActivity": None, "turn": _new_turn(), "phase": "model",
        "trace": {"modelCalls": 0, "modelMs": 0, "usage": {}},
    }


async def _advance(state: dict[str, Any], response: ProviderResponse, ctx: StepContext) -> dict[str, Any]:
    turn = state["turn"]
    turn["continuation"] = response.continuation
    if not response.tool_calls:
        return await _finish_turn(state, response.text, ctx, limited=False)
    limits = state["limits"]
    if turn["iteration"] >= limits["maxIterations"] or turn["totalCalls"] >= limits["maxToolCalls"]:
        return await _finish_turn(state, "", ctx, limited=True)
    calls = response.tool_calls[: limits["maxToolCalls"] - turn["totalCalls"]]
    if len(calls) != len(response.tool_calls):
        return await _finish_turn(state, "", ctx, limited=True)
    turn["pending"] = [{"id": call.id, "name": call.name, "arguments": call.arguments} for call in calls]
    turn["cursor"] = 0
    turn["results"] = []
    return _next_call(state, ctx)


def _refuse(turn: dict[str, Any], call: dict[str, Any], status: str, error: str, activity_name: str) -> None:
    turn["activity"].append({"name": activity_name, "status": status})
    turn["results"].append({"callId": call["id"], "name": call["name"], "result": {"error": error}, "isError": True})


def _next_call(state: dict[str, Any], ctx: StepContext) -> dict[str, Any]:
    turn = state["turn"]
    allowed = {d.name: d for d in _declarations(state)}
    while turn["cursor"] < len(turn["pending"]):
        call = turn["pending"][turn["cursor"]]
        turn["cursor"] += 1
        turn["totalCalls"] += 1
        declaration = allowed.get(call["name"])
        if declaration is None:
            _refuse(turn, call, "unavailable", "Tool is not available in this context.", utf16_slice(call["name"], 80))
            continue
        # Drafts are separate payloads, so the one-proposal rule counts only planner proposals.
        if call["name"] == PROPOSAL_TOOL and turn["proposals"] > 0:
            _refuse(turn, call, "failed", "Only one schedule proposal can be prepared in a reply.", declaration.name)
            continue
        if call["name"].startswith("draft_") and len(turn["draftKinds"]) >= inst.MAX_DRAFTS_PER_REPLY:
            _refuse(turn, call, "failed", f"Only {inst.MAX_DRAFTS_PER_REPLY} drafts can be prepared in one reply. Ask the user to save these first.", declaration.name)
            continue
        if not arguments_have_valid_shape(declaration, call["arguments"]):
            _refuse(turn, call, "failed", "Tool arguments were invalid.", declaration.name)
            continue
        turn["awaiting"] = {"id": call["id"], "name": declaration.name}
        state["phase"] = "tool"
        # Time left rather than a clock reading, so the two servers' clocks need not agree.
        return {"action": "execute", "call": {"id": call["id"], "name": declaration.name, "arguments": call["arguments"]}, "attempt": state["attempt"], "remainingMs": _remaining_ms(state, ctx), "state": state}
    if turn["continuation"] is None:
        raise AgentError("INVALID_MODEL_RESPONSE")
    state["phase"] = "compose"
    return {"action": "compose", "remainingMs": _remaining_ms(state, ctx), "state": state}


def record_outcome(state: dict[str, Any], outcome: dict[str, Any], ctx: StepContext) -> dict[str, Any]:
    """The server ran (or refused) the awaited call; record it and pick the next one."""
    if _expired(state, ctx):
        raise AgentError("REQUEST_TIMEOUT")
    turn = state["turn"]
    awaiting = turn["awaiting"]
    if state["phase"] != "tool" or awaiting is None or outcome["callId"] != awaiting["id"]:
        raise AgentError("INVALID_STATE")
    turn["awaiting"] = None
    call = {"id": awaiting["id"], "name": awaiting["name"]}
    status = outcome["status"]
    result = outcome.get("modelResult")
    if status == "completed" and call["name"] == CONTEXT_TOOL:
        # Checked against its contract and fitted by whole items, never cut mid-way. One that does not
        # match is a failed lookup: the model is told the information is unavailable, not shown it.
        context = parse_context(result)
        if context is None:
            log.warning("[ai-agent] A context lookup did not match its contract (%s).", state["correlationId"])
            status = "failed"
        else:
            result = fit_to_budget(context, context["sections"])
    if status == "completed":
        payload = outcome.get("clientPayload")
        if payload is not None:
            if payload["kind"] == "draft":
                turn["draftKinds"].append(payload["draftKind"])
                turn["seen"].append(payload.get("draft"))
            else:
                turn["proposals"] += 1
        # The tool's declared guidance is added here, so the executors return data only.
        bounded = bounded_tool_result(catalog()[call["name"]].guide(result))
        turn["activity"].append({"name": call["name"], "status": "completed"})
        turn["seen"].append(bounded)
        turn["results"].append({"callId": call["id"], "name": call["name"], "result": bounded})
    elif status == "invalid_arguments":
        _refuse(turn, call, "failed", "Tool arguments were invalid.", call["name"])
    elif status == "unavailable":
        _refuse(turn, call, "unavailable", "Tool is not available in this context.", call["name"])
    else:
        _refuse(turn, call, "failed", "This information is currently unavailable.", call["name"])
    return _next_call(state, ctx)


async def compose(state: dict[str, Any], ctx: StepContext) -> dict[str, Any]:
    if state["phase"] != "compose":
        raise AgentError("INVALID_STATE")
    turn = state["turn"]
    results = [ToolResult(r["callId"], r["name"], r["result"], r.get("isError", False)) for r in turn["results"]]
    turn["iteration"] += 1
    response = await _call_model(state, ctx, lambda timeout: ctx.provider.continue_with_tools(
        model=state["model"], system_instruction=_system(state, ctx), tools=[d.for_model() for d in _declarations(state)],
        continuation=turn["continuation"], results=results, timeout_s=timeout, **_options(state)))
    state["phase"] = "model"
    return await _advance(state, response, ctx)


def _user_stated(state: dict[str, Any]) -> list[Any]:
    return [state["today"], *state["userStated"]]


async def _finish_turn(state: dict[str, Any], raw_text: str, ctx: StepContext, *, limited: bool) -> dict[str, Any]:
    turn = state["turn"]
    max_chars = state["limits"]["maxOutputChars"]
    if state["attempt"] == 1:
        if limited:
            return _final(state, inst.LOOKUP_LIMIT, turn["activity"], 1, "lookup_limit")
        if _expired(state, ctx):
            raise AgentError("REQUEST_TIMEOUT")
        text = safe_text(raw_text, max_chars)
        if not text:
            raise AgentError("INVALID_MODEL_RESPONSE")
        sources = [*turn["seen"], *_user_stated(state)]
        containment = check_figure_containment(text, sources)
        # E6: a clock time no tool result or user message gave is a made-up schedule; it is held to its sources too.
        times = check_time_containment(text, sources)
        if containment.contained and times.contained:
            review = review_write_claims(text, turn["draftKinds"])
            if review.corrected:
                log.warning("[ai-agent] Replaced a false claim that a record had been saved (%s).", state["correlationId"])
            return _final(state, review.message, turn["activity"], 1, "corrected" if review.corrected else "answered")
        # A retry is a whole second turn: only worth it with most of the budget left.
        # Logs carry how many figures and times were unsupported, never the values: they come from user data.
        if ctx.now_ms() - state["startedAt"] > state["limits"]["timeoutMs"] * inst.RETRY_BUDGET_FRACTION:
            log.warning("[ai-agent] Withheld a reply with %d unsupported figure(s) and %d invented time(s); no time to retry (%s).", len(containment.uncontained), len(times.invented), state["correlationId"])
            return _final(state, inst.ungrounded_reply(state["product"]), turn["activity"], None, "withheld")
        log.warning("[ai-agent] Retrying a reply with %d unsupported figure(s) and %d invented time(s) (%s).", len(containment.uncontained), len(times.invented), state["correlationId"])
        state["firstActivity"] = turn["activity"]
        state["attempt"] = 2
        state["turn"] = _new_turn()
        _seed_prefetched(state)
        # A made-up time cannot be fixed by another lookup: that retry asks for honesty instead.
        retry_note = inst.GROUNDING_RETRY_NOTE if times.contained else inst.TIME_RETRY_NOTE
        retry = _with_note(_memory_messages(state), retry_note, user_only=False)
        return await _advance(state, await _generate(state, ctx, retry), ctx)
    # The retry turn has finished.
    if _expired(state, ctx):
        raise AgentError("REQUEST_TIMEOUT")
    text = "" if limited else safe_text(raw_text, max_chars)
    sources = [*turn["seen"], *_user_stated(state)]
    if text and check_figure_containment(text, sources).contained and check_time_containment(text, sources).contained:
        review = review_write_claims(text, turn["draftKinds"])
        if review.corrected:
            log.warning("[ai-agent] Replaced a false claim that a record had been saved (%s).", state["correlationId"])
        return _final(state, review.message, turn["activity"], 2, "corrected" if review.corrected else "answered")
    log.warning("[ai-agent] Withheld a reply whose figures no tool result supports (%s).", state["correlationId"])
    return _final(state, inst.ungrounded_reply(state["product"]), state["firstActivity"] or [], None, "withheld")


async def run_step(state: dict[str, Any], ctx: StepContext, outcome: dict[str, Any] | None) -> dict[str, Any]:
    """Dispatch one resumed step. Provider failures surface as ProviderError, agent ones as AgentError."""
    # Against the configured model, not the one in use: a routed turn may run on another (pre-routing states name one).
    if state["provider"] != ctx.settings.provider or state.get("configuredModel", state["model"]) != ctx.settings.model:
        raise AgentError("INVALID_STATE")
    if state["phase"] == "prefetch":
        if outcome is None:
            raise AgentError("INVALID_STATE")
        return await record_prefetch(state, outcome, ctx)
    if state["phase"] == "tool":
        if outcome is None:
            raise AgentError("INVALID_STATE")
        return record_outcome(state, outcome, ctx)
    if state["phase"] == "compose":
        if outcome is not None:
            raise AgentError("INVALID_STATE")
        return await compose(state, ctx)
    raise AgentError("INVALID_STATE")


__all__ = ["AgentError", "ProviderError", "StepContext", "new_state", "prefetch_queue", "start", "run_step"]
