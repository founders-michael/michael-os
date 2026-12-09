import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { commitScenario } from "@/lib/scenario-service";
import { scenarioCommitSchema } from "@/lib/scenario-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";

export const instant = false;

/**
 * Turns a simulated scenario into a real plan after the user's explicit confirmation: one Life Project per
 * commitment with its weekly allocations. Accepts only the approval issued with that simulation, for this user,
 * within fifteen minutes; a repeat of the same approval replays the first answer instead of creating twice.
 */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to make this your plan." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the approval as valid JSON.");
  const parsed = scenarioCommitSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Run the what-if again before making it your plan.", parsed.error.flatten().fieldErrors);
  try { return await commitScenario(userId, parsed.data.token); }
  catch (error) { return lifeErrorResponse(error, "scenarios", "We couldn't make that your plan. Please try again."); }
}
