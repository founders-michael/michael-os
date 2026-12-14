import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { pathId } from "@/lib/admin/route-params";
import { sendBellTest } from "@/lib/admin/notifications-service";

/** Puts one sample notification in the admin's own bell. */
export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  return withAdminApi(request, { permission: "notify.send", action: "notify.test", category: "notifications", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await sendBellTest(actor, await pathId(context.params, "key"), meta)));
}
