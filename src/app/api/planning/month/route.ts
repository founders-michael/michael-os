import { getMonthPlan, saveMonthPlan } from "@/lib/allocation-service";
import { monthAllocationSchema, monthQuerySchema } from "@/lib/allocation-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";
import { authenticatedLifestyleUserId } from "@/lib/product-authorization";

export const instant = false;

/** The month's suggested allocation per project and the one the caller saved (Feature F). */
export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to plan your month." }, { status: 401 });
  const parsed = monthQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return invalidRequest("Choose a month in YYYY-MM format.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ plan: await getMonthPlan(userId, parsed.data.month) }); }
  catch (error) { return lifeErrorResponse(error, "allocation", "We couldn't load your month. Please try again."); }
}

/** Replaces the caller's allocation for the month with the rows they confirmed. */
export async function PUT(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to plan your month." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the month's plan as valid JSON.");
  const parsed = monthAllocationSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Give each project once, in whole quarter hours.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ plan: await saveMonthPlan(userId, parsed.data.month, parsed.data.allocations) }); }
  catch (error) { return lifeErrorResponse(error, "allocation", "We couldn't save your month. Please try again."); }
}
