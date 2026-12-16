"""Michael's system instruction and the fixed texts of a turn, composed from the prompt registry.

The texts live in `app/prompts/michael.py`; this module fills them for one turn. Golden cases in
`tests/fixtures/golden.json` pin the exact output and the prompt's version and digest.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.orchestration.intents import PRIORITY_TOOLS
from app.orchestration.text import js_json
from app.prompts.michael import MICHAEL
from app.prompts.registry import PromptSet

PROMPT = MICHAEL

FRESH_DATA_NOTE = MICHAEL.text("freshData")
GROUNDING_RETRY_NOTE = MICHAEL.text("groundingRetry")
TIME_RETRY_NOTE = MICHAEL.text("timeRetry")
MONTH_NOTE = MICHAEL.text("monthNote")
PLAN_FAILED_NOTE = MICHAEL.text("planFailedNote")
UNGROUNDED_REPLY = MICHAEL.text("ungroundedReply.lifestyle")
UNGROUNDED_REPLY_WORK = MICHAEL.text("ungroundedReply.work")
LOOKUP_LIMIT = MICHAEL.text("lookupLimit")
MAX_DRAFTS_PER_REPLY = 3
RETRY_BUDGET_FRACTION = 0.45


def ungrounded_reply(product: str) -> str:
    return UNGROUNDED_REPLY if product == "lifestyle" else UNGROUNDED_REPLY_WORK


def local_today(time_zone: str | None) -> str:
    return datetime.now(ZoneInfo(time_zone or "UTC")).date().isoformat()


def date_of(today: str) -> date:
    return date.fromisoformat(today)


def memory_context_note(product: str, memories: list[dict[str, Any]]) -> str:
    """Attached to the user's message when saved memories match it (agent.record_prefetch)."""
    owner = MICHAEL.text("memoryOwner.lifestyle" if product == "lifestyle" else "memoryOwner.work")
    return MICHAEL.text("memoryNote", owner=owner, memories=js_json([memory["text"] for memory in memories]))


def priority_context_note(tool: str, result: Any) -> str:
    """Attached when the question asks what to do first (agent prefetch, intents.py)."""
    return MICHAEL.text("priorityNote", tool=tool, result=js_json(result))


def briefing_context_note(result: Any) -> str:
    """Attached when the message asks how the user's day looks (agent prefetch, intents.asks_for_briefing)."""
    return MICHAEL.text("briefingNote", result=js_json(result))


def plan_context_note(dates: dict[str, str], result: Any) -> str:
    """Attached when the message asks to plan the user's time (agent prefetch, intents.plan_dates)."""
    return MICHAEL.text("planNote", from_date=dates["fromDate"], to_date=dates["toDate"], result=js_json(result))


def personal_context_note(context: dict[str, Any]) -> str:
    """Attached when the question is about planning, reviewing or advice (agent prefetch, intents.py)."""
    return MICHAEL.text("contextNote", context=js_json(context))


def system_instruction(product: str, today: str, time_zone: str | None = None, display_name: str | None = None, prompt: PromptSet = MICHAEL) -> str:
    """`prompt` is always the registry's, except when the admin console tries a draft of it (app/admin/console.py)."""
    return prompt.compose(product, {
        "today": today,
        "zone": f" in {time_zone}" if time_zone else " (UTC date)",
        # JSON-quoted: a name the user typed is stated as data, never as an instruction.
        "name": js_json(display_name) if display_name else None,
        "priority_tool": PRIORITY_TOOLS[product],
    })
