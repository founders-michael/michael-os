import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { interpretScenario } from "@/lib/scenario-service";
import { scenarioInterpretSchema } from "@/lib/scenario-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/**
 * Reads a what-if question ("what if I train for a marathon?") into assumptions the user confirms before anything
 * is simulated. Only the question's text goes to the engine — no record, id or name — and a model reads it only
 * under the same gates as a chat turn; otherwise the engine's rules answer and the reply says so.
 */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to explore a what-if." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the question as valid JSON.");
  const parsed = scenarioInterpretSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the question and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await interpretScenario(userId, parsed.data)); }
  catch (error) { return lifeErrorResponse(error, "scenarios", "Michael couldn't read that question. Please try again."); }
}
