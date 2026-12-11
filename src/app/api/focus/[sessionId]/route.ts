import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { actOnFocus } from "@/lib/focus-service";
import { focusActionSchema } from "@/lib/focus-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ sessionId: string }> };

/**
 * Pause, resume, record a distraction, finish with an outcome, abandon, or record a stale session as interrupted.
 * Finishing never completes the task; the reply only says whether to ask. Another user's session is 404.
 */
export async function POST(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to use Focus." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the action as valid JSON.");
  const parsed = focusActionSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the action and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await actOnFocus(userId, (await context.params).sessionId, parsed.data)); }
  catch (error) { return lifeErrorResponse(error, "focus", "We couldn't update that session. Please try again."); }
}
