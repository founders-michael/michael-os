import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { impersonateSchema, startImpersonation } from "@/lib/admin/users-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ userId: string }> };

/** Opens a read-only, 15-minute "view as" window. No session is created for the user. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "users.impersonate", action: "users.impersonate.start", category: "users", kind: "write" }, async ({ actor, meta }) => {
    const userId = await pathId(context.params, "userId");
    return privateJson(await startImpersonation(actor, userId, impersonateSchema.parse(await readAdminJson(request)), meta), { status: 201 });
  });
}
