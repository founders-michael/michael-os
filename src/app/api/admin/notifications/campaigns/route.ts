import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { campaignContentSchema } from "@/lib/admin/campaign-model";
import { createCampaign } from "@/lib/admin/notifications-service";

/** Schedules an announcement; more than 10,000 people, and it waits for a second admin. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "notify.send", action: "notify.campaign.create", category: "notifications", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await createCampaign(actor, campaignContentSchema.parse(await readAdminJson(request)), meta), { status: 201 }));
}
