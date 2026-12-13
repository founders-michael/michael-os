import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { getCurrentFocus, startFocus } from "@/lib/focus-service";
import { focusStartSchema } from "@/lib/focus-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** The caller's open focus session, if any, with the server's clock so the screen's timer cannot drift. */
export async function GET() {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to use Focus." }, { status: 401 });
  try { return privateJson(await getCurrentFocus(userId)); }
  catch (error) { return lifeErrorResponse(error, "focus", "We couldn't load your focus session. Please try again."); }
}

/** Starts a session, optionally on one of the caller's open tasks. One open session at a time (409 otherwise). */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to start a focus session." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the session as valid JSON.");
  const parsed = focusStartSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the session length and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await startFocus(userId, parsed.data), { status: 201 }); }
  catch (error) { return lifeErrorResponse(error, "focus", "We couldn't start that session. Please try again."); }
}
