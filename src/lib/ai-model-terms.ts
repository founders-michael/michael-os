import "server-only";

import { getAIConfiguration } from "@/lib/ai/config";
import { checkAIRateLimit } from "@/lib/ai/rate-limit";
import { getProductConfig } from "@/lib/product-config";
import { hasAiConsent } from "@/lib/ai-consent-service";
import { isMichaelPaused } from "@/lib/admin/platform-settings";
import { isMichaelOverBudget, michaelRuntime } from "@/lib/ai-config";

/**
 * Whether a model may read one request's text, by the same gates as a chat turn: AI enabled, the user's consent
 * to the configured provider (Apple 5.1.2(i)), their acknowledgement of an unpaid tier's terms, and the rate
 * limit, and which model the admin console published for short requests. Otherwise why not, so the deterministic rules answer and the screen can say so. Shared by capture
 * interpretation (PR 2) and what-if interpretation (PR 3).
 */
export type ModelTerms =
  | { useModel: true; provider: "gemini" | "ollama"; dataUseAcknowledged: boolean; model: string | null; plan: string }
  | { useModel: false; fallback: "PROVIDER_TERMS" | "RATE_LIMITED" | null };

export async function modelTerms(userId: string, dataUseAcknowledged: boolean): Promise<ModelTerms> {
  let config;
  try { config = getAIConfiguration(); } catch { return { useModel: false, fallback: null }; }
  if (!config.enabled || await isMichaelPaused() || await isMichaelOverBudget()) return { useModel: false, fallback: null };
  let consented = false;
  try { consented = await hasAiConsent(userId, config.provider); } catch { consented = false; }
  if (!consented) return { useModel: false, fallback: null };
  if (config.dataTier === "unpaid" && !dataUseAcknowledged) return { useModel: false, fallback: "PROVIDER_TERMS" };
  if (!checkAIRateLimit(userId, Date.now(), (await getProductConfig()).michaelPerMinute).allowed) return { useModel: false, fallback: "RATE_LIMITED" };
  const runtime = await michaelRuntime(userId);
  return { useModel: true, provider: config.provider, dataUseAcknowledged, model: runtime.quickModel, plan: runtime.plan };
}
