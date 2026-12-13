/**
 * How a failed chat turn reaches the client: the status, code and message the
 * JSON path answers with, and the one `error` event a stream sends. Shared by
 * both paths of /api/ai/chat so they cannot drift, and pure so it is tested.
 *
 * A stream sends exactly one error. When the user's organization access was
 * revoked during the turn, that refusal is the error: it explains every other
 * failure the revocation caused, and the client shows only the last error it
 * receives (the mobile apps and the web chat both do).
 */
import { AIAgentError } from "@/lib/ai/agent-error";
import type { AIStreamEvent } from "@/lib/ai/agent-events";
import { AIProviderError } from "@/lib/ai/provider-error";
import { IntelligenceConfigurationError } from "@/lib/intelligence-protocol";

export type ChatFailure = { status: number; code: string; message: string; retryAfterSeconds?: number };

/** A WorkOS member whose access ended mid-turn; the same words the JSON path's refusal uses. */
export const ORGANIZATION_ACCESS_LOST: ChatFailure = {
  status: 403,
  code: "ORGANIZATION_ACCESS_DENIED",
  message: "You no longer have access to this organization.",
};

/** Maps a turn failure to the status, code and message the client sees. Logs codes only, never content. */
export function chatFailureFor(cause: unknown): ChatFailure {
  if (cause instanceof AIProviderError) {
    if (cause.code === "RATE_LIMITED") return { status: 429, code: "PROVIDER_RATE_LIMITED", message: "The AI provider is busy. Please wait and retry.", retryAfterSeconds: 30 };
    if (cause.code === "TIMEOUT") return { status: 504, code: "AI_TIMEOUT", message: "Michael took too long to respond. Please retry." };
    if (cause.code === "UNAVAILABLE") return { status: 503, code: "AI_UNAVAILABLE", message: "The AI service is temporarily unavailable." };
    if (cause.code === "MODEL_NOT_FOUND") return { status: 503, code: "AI_MODEL_NOT_FOUND", message: "The configured AI model is not installed on the provider. For local development, pull it first (for example: ollama pull qwen2.5)." };
    if (cause.code === "ACCESS_DENIED") return { status: 503, code: "AI_PROJECT_ACCESS_DENIED", message: "Gemini denied access for this project. Check AI Studio project eligibility and API access or billing status." };
    return { status: 502, code: "AI_INVALID_RESPONSE", message: "The AI service returned an unusable response." };
  }
  if (cause instanceof AIAgentError && cause.code === "REQUEST_TIMEOUT") return { status: 504, code: "AI_TIMEOUT", message: "Michael took too long to respond. Please retry." };
  if (cause instanceof AIAgentError) return { status: 502, code: "AI_INVALID_RESPONSE", message: "The AI service returned an unusable response." };
  if (cause instanceof IntelligenceConfigurationError) {
    // The engine's own configuration refusals keep the codes clients already handle.
    if (cause.code === "AI_PROVIDER_UNAVAILABLE") return { status: 503, code: "AI_NOT_CONFIGURED", message: "The AI provider is not configured yet." };
    if (cause.code === "AI_UNPAID_TIER_DISABLED") return { status: 503, code: "AI_PAID_TIER_REQUIRED", message: "AI is disabled in production unless the Gemini project is configured for paid-tier data handling." };
    if (cause.code === "AI_LOCAL_PROVIDER_NOT_FOR_PRODUCTION") return { status: 503, code: "AI_LOCAL_PROVIDER_NOT_FOR_PRODUCTION", message: "The local model provider is for development only." };
    if (cause.code === "DATA_USE_ACKNOWLEDGEMENT_REQUIRED") return { status: 400, code: "DATA_USE_ACKNOWLEDGEMENT_REQUIRED", message: "Confirm that you understand this development conversation may be processed under Gemini's unpaid-tier data terms." };
    console.error(`[ai] The intelligence service is misconfigured (${cause.code}).`);
    return { status: 503, code: "AI_CONFIGURATION_ERROR", message: "The AI service is not configured correctly." };
  }
  console.error("[ai] Assistant request failed.");
  return { status: 500, code: "AI_REQUEST_FAILED", message: "Michael could not complete that request. Please try again." };
}

/** The single `error` event a failed stream sends. Lost organization access wins over the failure it caused. */
export function streamFailureEvent(cause: unknown, organizationAccessLost: boolean): Extract<AIStreamEvent, { type: "error" }> {
  const failure = organizationAccessLost ? ORGANIZATION_ACCESS_LOST : chatFailureFor(cause);
  return { type: "error", code: failure.code, message: failure.message, ...(failure.retryAfterSeconds ? { retryAfterSeconds: failure.retryAfterSeconds } : {}) };
}
