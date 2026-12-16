import "server-only";

import { getAIConfiguration } from "@/lib/ai/config";
import { getProductConfig } from "@/lib/product-config";
import { checkAIRateLimit } from "@/lib/ai/rate-limit";
import { TaskIntelligenceUnavailableError } from "@/lib/intelligence-client";
import { AI_CONSENT_REQUIRED, hasAiConsent } from "@/lib/ai-consent-service";
import { isMichaelPaused, MICHAEL_PAUSED_MESSAGE } from "@/lib/admin/platform-settings";
import { isMichaelOverBudget, MICHAEL_BUDGET_MESSAGE, michaelRuntime } from "@/lib/ai-config";

/**
 * Route helpers shared by the task-intelligence endpoints. A category
 * suggestion sends a record to a model, so it passes the same gates as a chat
 * turn — AI enabled, the user's AI consent, the unpaid-tier acknowledgement
 * and the per-user rate limit — before anything is sent.
 */
export async function suggestionTermsFor(userId: string, dataUseAcknowledged: boolean, product: "lifestyle" | "work" = "lifestyle"): Promise<{ terms: { expectedProvider: "gemini" | "ollama"; dataUseAcknowledged: boolean; model: string | null; plan: string } } | { response: Response }> {
  let config;
  try { config = getAIConfiguration(); }
  catch { return { response: Response.json({ error: "Michael's suggestions are not configured right now.", code: "AI_CONFIGURATION_ERROR" }, { status: 503 }) }; }
  if (!config.enabled) return { response: Response.json({ error: "Michael is currently turned off.", code: "AI_DISABLED" }, { status: 503 }) };
  if (await isMichaelPaused()) return { response: Response.json({ error: MICHAEL_PAUSED_MESSAGE, code: "AI_DISABLED" }, { status: 503 }) };
  // The published models and budget are LifestyleOS's.
  if (product === "lifestyle" && await isMichaelOverBudget()) return { response: Response.json({ error: MICHAEL_BUDGET_MESSAGE, code: "AI_DISABLED" }, { status: 503 }) };
  let consented;
  try { consented = await hasAiConsent(userId, config.provider); }
  catch { return { response: Response.json({ error: "Michael's suggestions are unavailable right now.", code: "MICHAEL_UNAVAILABLE" }, { status: 503 }) }; }
  if (!consented) return { response: Response.json({ error: AI_CONSENT_REQUIRED.message, code: AI_CONSENT_REQUIRED.code }, { status: 403 }) };
  if (config.dataTier === "unpaid" && !dataUseAcknowledged) {
    return { response: Response.json({ error: "Confirm that you understand this task may be processed under Gemini's unpaid-tier data terms.", code: "DATA_USE_ACKNOWLEDGEMENT_REQUIRED" }, { status: 400 }) };
  }
  const limit = checkAIRateLimit(userId, Date.now(), (await getProductConfig()).michaelPerMinute);
  if (!limit.allowed) {
    return { response: Response.json({ error: "Michael needs a moment. Try again shortly.", code: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }) };
  }
  const runtime = await michaelRuntime(userId);
  return { terms: { expectedProvider: config.provider, dataUseAcknowledged, model: product === "lifestyle" ? runtime.quickModel : null, plan: runtime.plan } };
}

/** The intelligence service could not answer: a 503 with no internal detail, or `null` for any other error. */
const UNAVAILABLE_MESSAGES = {
  priorities: "Michael's order is unavailable right now. Your tasks are unchanged.",
  suggestion: "Michael couldn't suggest a category right now. Please try again.",
  proposals: "Michael's suggestions are unavailable right now. Nothing was changed.",
} as const;

export function taskIntelligenceUnavailableResponse(error: unknown, what: keyof typeof UNAVAILABLE_MESSAGES) {
  if (!(error instanceof TaskIntelligenceUnavailableError)) return null;
  console.error(`[task-intelligence] The intelligence service could not produce ${what} (${error.code}).`);
  const message = UNAVAILABLE_MESSAGES[what];
  return Response.json({ error: message, code: "MICHAEL_UNAVAILABLE" }, { status: 503 });
}
