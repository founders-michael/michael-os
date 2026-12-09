import assert from "node:assert/strict";
import test from "node:test";
import { AIAgentError } from "@/lib/ai/agent-error";
import { AIProviderError } from "@/lib/ai/provider-error";
import { chatFailureFor, ORGANIZATION_ACCESS_LOST, streamFailureEvent } from "@/lib/ai/chat-failure";
import { IntelligenceConfigurationError } from "@/lib/intelligence-protocol";

test("provider, agent and configuration failures keep the codes clients already handle", () => {
  assert.deepEqual(chatFailureFor(new AIProviderError("RATE_LIMITED")), { status: 429, code: "PROVIDER_RATE_LIMITED", message: "The AI provider is busy. Please wait and retry.", retryAfterSeconds: 30 });
  assert.equal(chatFailureFor(new AIProviderError("TIMEOUT")).code, "AI_TIMEOUT");
  assert.equal(chatFailureFor(new AIProviderError("UNAVAILABLE")).status, 503);
  assert.equal(chatFailureFor(new AIAgentError("REQUEST_TIMEOUT")).code, "AI_TIMEOUT");
  assert.equal(chatFailureFor(new AIAgentError("INVALID_MODEL_RESPONSE")).code, "AI_INVALID_RESPONSE");
  assert.equal(chatFailureFor(new IntelligenceConfigurationError("AI_PROVIDER_UNAVAILABLE")).code, "AI_NOT_CONFIGURED");
  assert.equal(chatFailureFor(new IntelligenceConfigurationError("SOMETHING_ELSE")).code, "AI_CONFIGURATION_ERROR");
  assert.equal(chatFailureFor(new Error("boom")).code, "AI_REQUEST_FAILED");
});

test("a failed stream sends exactly one error event, and lost access is that error", () => {
  const ordinary = streamFailureEvent(new AIProviderError("RATE_LIMITED"), false);
  assert.deepEqual(ordinary, { type: "error", code: "PROVIDER_RATE_LIMITED", message: "The AI provider is busy. Please wait and retry.", retryAfterSeconds: 30 });
  const revoked = streamFailureEvent(new AIProviderError("RATE_LIMITED"), true);
  assert.deepEqual(revoked, { type: "error", code: ORGANIZATION_ACCESS_LOST.code, message: ORGANIZATION_ACCESS_LOST.message });
});

test("error events never carry internal detail", () => {
  const event = streamFailureEvent(new Error("connect ECONNREFUSED 127.0.0.1:8100 for user user-a"), false);
  assert.equal(JSON.stringify(event).includes("user-a"), false);
  assert.equal(JSON.stringify(event).includes("8100"), false);
});
