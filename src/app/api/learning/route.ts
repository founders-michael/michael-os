import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { getLearningSummary } from "@/lib/learning-service";
import { lifeErrorResponse } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/**
 * What Michael has learned from the user's own records: measured observations, proposed changes (each with its
 * evidence and confidence; applied only through POST /api/feedback/proposals) and past decisions. Read-only, and
 * no model runs: proposals come from the engine's deterministic rules.
 */
export async function GET() {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see what Michael has learned." }, { status: 401 });
  try { return privateJson(await getLearningSummary(userId)); }
  catch (error) { return lifeErrorResponse(error, "learning", "We couldn't load what Michael has learned. Please try again."); }
}
