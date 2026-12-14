import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { pathId } from "@/lib/admin/route-params";
import { setTypeSwitch, switchSchema } from "@/lib/admin/notifications-service";

/** Pauses or resumes one notification type on one channel, for everybody. */
export async function PATCH(request: Request, context: { params: Promise<{ key: string }> }) {
  return withAdminApi(request, { permission: "notify.send", action: "notify.type.switch", category: "notifications", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await setTypeSwitch(actor, await pathId(context.params, "key"), switchSchema.parse(await readAdminJson(request)), meta)));
}
