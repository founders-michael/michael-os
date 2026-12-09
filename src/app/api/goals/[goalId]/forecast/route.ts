import { authenticatedGoalUserId } from "@/lib/goal-api";
import { getGoalForecast } from "@/lib/goal-forecast-service";
import { forecastQuerySchema } from "@/lib/goal-forecast-validation";
import { invalidRequest, lifeErrorResponse } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/**
 * Whether one of the caller's goals is on course (PR 3, Feature A): measured progress and pace, the pace the
 * target needs, an estimated completion date, a range only when the history supports one, risks and
 * adjustments. `weeklyPace` and `targetDate` are assumptions to explore; nothing is saved.
 */
export async function GET(request: Request, context: { params: Promise<{ goalId: string }> }) {
  const userId = await authenticatedGoalUserId();
  if (!userId) return Response.json({ error: "Sign in to see goal forecasts." }, { status: 401 });
  const { goalId } = await context.params;
  const parsed = forecastQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return invalidRequest("Check the assumptions and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ forecast: await getGoalForecast(userId, goalId, parsed.data) }); }
  catch (error) { return lifeErrorResponse(error, "goal-forecast", "We couldn't forecast that goal. Please try again."); }
}
