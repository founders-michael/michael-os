"""Which model answers a message, when the admin console has published a routing.

The server sends the published model names with a turn (`StartInput.routing`); this module decides which of them
the message gets, and whether another may be tried when it fails. Nothing here calls a model, and a turn without
a routing uses the configured model exactly as before.

Two rules keep a published routing from breaking a deployment. A model name that cannot belong to the configured
provider is ignored, so routes published for Gemini never reach a developer's local model. And the provider itself
is never chosen here: people consent to one provider by name, so changing it is a deployment, not a setting.
"""
from __future__ import annotations

import re
from typing import Literal

from app.config import ProviderName
from app.orchestration import intents

Route = Literal["general", "planning", "quick"]
ROUTES: tuple[Route, ...] = ("general", "planning", "quick")

# Failures another model may not share. A refusal, a malformed reply or a timeout would cost the user a second
# wait for the same result, so those are reported as before.
FAILOVER_CODES = frozenset({"RATE_LIMITED", "UNAVAILABLE", "MODEL_NOT_FOUND"})

# "Add milk to my tasks", "Remind me to call Asha at 5", "Can you create a habit for reading?": one short request
# that ends in a draft. Planning wording is checked first, so "create a routine for tomorrow" is planning.
QUICK_MAX_CHARS = 200
_QUICK = re.compile(
    r"^\s*(?:hey|hi|ok(?:ay)?|please|michael|,|\s)*(?:(?:can|could|will|would) you\s+)?(?:please\s+)?"
    r"(?:add|create|make|set|new|log|note|save|remember|remind|draft|jot)\b",
    re.IGNORECASE,
)


def route_for(message: str) -> Route:
    if intents.asks_to_plan(message) or intents.asks_to_plan_month(message) or intents.context_intent(message) == "plan":
        return "planning"
    if len(message) <= QUICK_MAX_CHARS and _QUICK.match(message):
        return "quick"
    return "general"


def fits(provider: ProviderName, model: str | None) -> bool:
    """Whether a model name can belong to the provider: Gemini's all start with `gemini-`, and no local one does."""
    return bool(model) and (str(model).startswith("gemini-") == (provider == "gemini"))


def model_for(provider: ProviderName, configured: str, requested: str | None) -> str:
    return requested if requested and fits(provider, requested) else configured
