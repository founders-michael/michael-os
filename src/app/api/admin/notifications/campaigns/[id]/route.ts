import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { pathId } from "@/lib/admin/route-params";
import { decideCampaign, decisionSchema } from "@/lib/admin/notifications-service";

/** Approves (a second admin), cancels, or sends the failed emails of one announcement again. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return withAdminApi(request, { permission: "notify.send", action: "notify.campaign.decide", category: "notifications", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await decideCampaign(actor, await pathId(context.params, "id"), decisionSchema.parse(await readAdminJson(request)), meta)));
}
