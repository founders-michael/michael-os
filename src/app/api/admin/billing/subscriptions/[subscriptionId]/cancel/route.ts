import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { cancelSubscriptionAsAdmin, cancelSubscriptionSchema } from "@/lib/admin/billing-admin-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ subscriptionId: string }> };

/** Cancels someone's subscription at the end of what they paid for; a trial ends now. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "billing.refund", action: "billing.subscription.cancel", category: "billing", kind: "write" }, async ({ actor, meta }) => {
    const subscriptionId = await pathId(context.params, "subscriptionId");
    return privateJson(await cancelSubscriptionAsAdmin(actor, subscriptionId, cancelSubscriptionSchema.parse(await readAdminJson(request)), meta));
  });
}
