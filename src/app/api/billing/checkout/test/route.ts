import { testCheckoutSchema } from "@/lib/billing-model";
import { completeTestCheckout } from "@/lib/billing-service";
import { testGatewayAllowed } from "@/lib/billing-gateway";
import { billingRateLimited, billingUser } from "@/lib/billing-http";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/**
 * The development stand-in for Razorpay's checkout: approves (or fails) a test checkout of the signed-in
 * person's own. Does not exist where the test gateway is not allowed, which includes every production server.
 */
export async function POST(request: Request) {
  if (!testGatewayAllowed()) return Response.json({ error: "Not found." }, { status: 404 });
  const who = await billingUser();
  if ("response" in who) return who.response;
  const limited = await billingRateLimited(who.userId);
  if (limited) return limited;
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the outcome as valid JSON.");
  const parsed = testCheckoutSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("That test checkout is not valid.");
  try { return privateJson(await completeTestCheckout(who.userId, parsed.data)); }
  catch (error) { return lifeErrorResponse(error, "billing", "The test checkout could not finish."); }
}
