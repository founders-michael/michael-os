import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { reasonOnlySchema, unsuspendUser } from "@/lib/admin/users-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ userId: string }> };

export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "users.suspend", action: "users.unsuspend", category: "users", kind: "write" }, async ({ actor, meta }) => {
    const userId = await pathId(context.params, "userId");
    const { reason } = reasonOnlySchema.parse(await readAdminJson(request));
    return privateJson(await unsuspendUser(actor, userId, reason, meta));
  });
}
