import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { lifeErrorResponse } from "@/lib/life-api";
import { getLifeOverview } from "@/lib/life-overview-service";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** The Life overview (PR 2, Feature C): the caller's own areas, tasks, goals, projects, habits and inbox. */
export async function GET() {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your life overview." }, { status: 401 });
  try {
    return privateJson({ overview: await getLifeOverview(userId) });
  } catch (error) { return lifeErrorResponse(error, "life-overview", "We couldn't load your life overview. Please try again."); }
}
