import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { searchParamsOf } from "@/lib/admin/route-params";
import { audienceQuerySchema, getAudience } from "@/lib/admin/notifications-service";

/** How many people an announcement would reach now, per channel. Counts only. */
export async function GET(request: Request) {
  return withAdminApi(request, { permission: "notify.send", action: "notify.audience.count", category: "notifications", kind: "read" }, async () =>
    privateJson(await getAudience(audienceQuerySchema.parse(searchParamsOf(request)))));
}
