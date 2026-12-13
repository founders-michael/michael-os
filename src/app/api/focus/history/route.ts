import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { getFocusHistory } from "@/lib/focus-service";
import { focusHistoryQuerySchema } from "@/lib/focus-validation";
import { invalidRequest, lifeErrorResponse, userClock } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** Ended sessions, newest first and paginated, with the last four weeks' insights (each stated only on enough evidence). */
export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your focus history." }, { status: 401 });
  const query = focusHistoryQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return invalidRequest("Check the page and try again.", query.error.flatten().fieldErrors);
  try {
    const { timeZone } = await userClock(userId);
    return privateJson(await getFocusHistory(userId, query.data, timeZone));
  } catch (error) { return lifeErrorResponse(error, "focus", "We couldn't load your focus history. Please try again."); }
}
