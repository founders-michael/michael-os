import { checkoutSchema } from "@/lib/billing-model";
import { startCheckout } from "@/lib/billing-service";
import { billingRateLimited, billingUser } from "@/lib/billing-http";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** Starts checkout for a plan. Nothing the person has changes until they approve it. */
export async function POST(request: Request) {
  const who = await billingUser();
  if ("response" in who) return who.response;
  const limited = await billingRateLimited(who.userId);
  if (limited) return limited;
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the plan as valid JSON.");
  const parsed = checkoutSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Choose a plan and how often to pay.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await startCheckout(who.userId, { planKey: parsed.data.plan, interval: parsed.data.interval }), { status: 201 }); }
  catch (error) { return lifeErrorResponse(error, "billing", "We couldn't start checkout. Nothing was charged. Please try again."); }
}
