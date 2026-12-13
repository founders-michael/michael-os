import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { simulateScenarios } from "@/lib/scenario-service";
import { scenarioSimulateSchema } from "@/lib/scenario-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/**
 * Runs up to three confirmed scenarios against the caller's next twelve weeks: capacity, conflicts, projects and
 * goals affected, tasks likely deferred, target dates, alternatives and a comparison. Deterministic and read-only —
 * this path writes nothing. Each result carries a short-lived approval for exactly that scenario.
 */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to run a what-if." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the scenarios as valid JSON.");
  const parsed = scenarioSimulateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the assumptions and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await simulateScenarios(userId, parsed.data.scenarios)); }
  catch (error) { return lifeErrorResponse(error, "scenarios", "We couldn't run that what-if. Please try again."); }
}
