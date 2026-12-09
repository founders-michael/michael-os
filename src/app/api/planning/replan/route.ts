import { PlanningWorkflowError } from "@/lib/planning-service";
import { replanRequestSchema } from "@/lib/planning-validation";
import { privateJson } from "@/lib/private-api-response";
import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { proposeReplan } from "@/lib/replanning-service";

export const instant = false;

/** A planner proposal for the rest of today, with what slipped. Writes nothing: approval goes through plan/apply. */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to replan your day." }, { status: 401 });
  // An empty body is allowed; anything sent must be the empty object.
  let body: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try { body = JSON.parse(text); }
    catch { return Response.json({ error: "Send the replan request as valid JSON.", code: "INVALID_REQUEST" }, { status: 400 }); }
  }
  if (!replanRequestSchema.safeParse(body).success) return Response.json({ error: "A replan takes no options.", code: "INVALID_REQUEST" }, { status: 400 });
  try { return privateJson({ replan: await proposeReplan(userId) }); }
  catch (error) {
    if (error instanceof PlanningWorkflowError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[replan] Could not propose a new plan for today.");
    return Response.json({ error: "We couldn't replan your day. Please try again." }, { status: 502 });
  }
}
