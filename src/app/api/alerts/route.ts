import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { previewAlerts } from "@/lib/proactive-service";
import { lifeErrorResponse } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/**
 * The proactive alerts that fire on the user's records right now, each with the figures it fired on, its action
 * and what the job would do with it (muted, already sent, would send, over the daily limit). Deterministic rules
 * only — no model runs here — and nothing is written.
 */
export async function GET() {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your alerts." }, { status: 401 });
  try { return privateJson(await previewAlerts(userId)); }
  catch (error) { return lifeErrorResponse(error, "alerts", "We couldn't check your alerts. Please try again."); }
}
