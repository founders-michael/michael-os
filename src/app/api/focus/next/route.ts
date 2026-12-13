import { z } from "zod";
import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { nextFocusTask } from "@/lib/focus-service";
import { invalidRequest, lifeErrorResponse } from "@/lib/life-api";
import { getProfileForUser } from "@/lib/profile-service";
import { effectiveTimeZone } from "@/lib/time-zone";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
const querySchema = z.object({ exclude: z.string().trim().min(1).max(64).optional() }).strict();

/** What to focus on next, from the deterministic ranking and today's calendar. Asked for after a session; no model. */
export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to use Focus." }, { status: 401 });
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return invalidRequest("Check the request and try again.");
  try {
    const profile = await getProfileForUser(userId);
    return privateJson({ next: await nextFocusTask(userId, { excludeTaskId: query.data.exclude ?? null, timeZone: effectiveTimeZone(profile?.timeZone), defaultMinutes: profile?.focusSessionMinutes ?? 50 }) });
  } catch (error) { return lifeErrorResponse(error, "focus", "We couldn't suggest a next task. Please try again."); }
}
