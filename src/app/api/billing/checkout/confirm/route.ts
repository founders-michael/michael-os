import { confirmCheckoutSchema } from "@/lib/billing-model";
import { confirmCheckout } from "@/lib/billing-service";
import { billingRateLimited, billingUser } from "@/lib/billing-http";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** Razorpay's checkout finished: its signature is checked before anything changes. */
export async function POST(request: Request) {
  const who = await billingUser();
  if ("response" in who) return who.response;
  const limited = await billingRateLimited(who.userId);
  if (limited) return limited;
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the checkout result as valid JSON.");
  const parsed = confirmCheckoutSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("That checkout result is not valid.");
  try { return privateJson(await confirmCheckout(who.userId, parsed.data)); }
  catch (error) { return lifeErrorResponse(error, "billing", "We couldn't confirm that payment. If you were charged, it will show here within a few minutes."); }
}
