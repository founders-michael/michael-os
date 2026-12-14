import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { endImpersonation } from "@/lib/admin/users-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ windowId: string }> };

export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "users.impersonate", action: "users.impersonate.end", category: "users", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await endImpersonation(actor, await pathId(context.params, "windowId"), meta)));
}
