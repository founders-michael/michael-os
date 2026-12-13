import { getWeekPlan, saveWeekPlan } from "@/lib/allocation-service";
import { weekAllocationSchema, weekQuerySchema } from "@/lib/allocation-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";
import { authenticatedLifestyleUserId } from "@/lib/product-authorization";

export const instant = false;

/** The week's suggested allocation, from the saved month, and the one the caller saved (Feature F). */
export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to plan your week." }, { status: 401 });
  const parsed = weekQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return invalidRequest("Choose the Monday of a week in YYYY-MM-DD format.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ plan: await getWeekPlan(userId, parsed.data.weekStart) }); }
  catch (error) { return lifeErrorResponse(error, "allocation", "We couldn't load your week. Please try again."); }
}

/** Replaces the caller's allocation for the week with the rows they confirmed. */
export async function PUT(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to plan your week." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the week's plan as valid JSON.");
  const parsed = weekAllocationSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Give each project once, in whole quarter hours.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ plan: await saveWeekPlan(userId, parsed.data.weekStart, parsed.data.allocations) }); }
  catch (error) { return lifeErrorResponse(error, "allocation", "We couldn't save your week. Please try again."); }
}
