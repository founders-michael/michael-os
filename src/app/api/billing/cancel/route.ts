import { cancelMySubscription } from "@/lib/billing-service";
import { billingRateLimited, billingUser } from "@/lib/billing-http";
import { lifeErrorResponse } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** Back to the free plan: a paid period runs to its end; a trial, or a subscription whose payments failed, ends now. */
export async function POST() {
  const who = await billingUser();
  if ("response" in who) return who.response;
  const limited = await billingRateLimited(who.userId);
  if (limited) return limited;
  try { return privateJson(await cancelMySubscription(who.userId)); }
  catch (error) { return lifeErrorResponse(error, "billing", "We couldn't cancel your subscription. Please try again."); }
}
