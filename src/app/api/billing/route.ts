import { billingQuerySchema } from "@/lib/billing-model";
import { getMyBilling } from "@/lib/billing-service";
import { billingUser } from "@/lib/billing-http";
import { invalidRequest, lifeErrorResponse } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** The plans on offer, the signed-in person's own plan and subscription, and a page of their payments. */
export async function GET(request: Request) {
  const who = await billingUser();
  if ("response" in who) return who.response;
  const parsed = billingQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return invalidRequest("Check the page number.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await getMyBilling(who.userId, parsed.data.page)); }
  catch (error) { return lifeErrorResponse(error, "billing", "We couldn't load your plan. Please try again."); }
}
