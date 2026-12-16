"""Counts what a one-shot model call used (a category, a capture, a what-if), without changing the call.

The usage goes back in a response header, not the body: the body is a contract with strict readers on the other
side, and a server from before this header simply ignores it.
"""
from __future__ import annotations

import json
import time
from typing import Any

from app.providers.base import Provider, ProviderError, ProviderResponse

USAGE_HEADER = "X-Michael-Usage"


class MeteredProvider:
    def __init__(self, provider: Provider):
        self._provider = provider
        self.calls = 0
        self.ms = 0
        self.failure: str | None = None
        self.usage: dict[str, int] = {}

    async def _measure(self, call) -> ProviderResponse:
        started = time.monotonic()
        self.calls += 1
        try:
            response = await call
        except ProviderError as error:
            self.failure = error.code
            raise
        finally:
            self.ms += int((time.monotonic() - started) * 1000)
        for key, value in (response.usage or {}).items():
            if isinstance(value, int) and value >= 0:
                self.usage[key] = self.usage.get(key, 0) + value
        return response

    async def generate(self, **kwargs: Any) -> ProviderResponse:
        return await self._measure(self._provider.generate(**kwargs))

    async def continue_with_tools(self, **kwargs: Any) -> ProviderResponse:
        return await self._measure(self._provider.continue_with_tools(**kwargs))

    def header(self, provider: str, model: str, prompt_version: str) -> str:
        """Names and counts only, as ASCII JSON."""
        return json.dumps({
            "provider": provider, "model": model, "promptVersion": prompt_version, "calls": self.calls, "ms": self.ms, "failure": self.failure,
            "inputTokens": self.usage.get("inputTokens", 0), "outputTokens": self.usage.get("outputTokens", 0),
        }, ensure_ascii=True, separators=(",", ":"))
