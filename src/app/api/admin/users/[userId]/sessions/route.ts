import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { revokeSchema, revokeSessions } from "@/lib/admin/users-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ userId: string }> };

/** Revokes one session (`sessionId`) or all of them (typed phrase). */
export async function DELETE(request: Request, context: Context) {
  return withAdminApi(request, { permission: "sessions.revoke", action: "sessions.revoke", category: "security", kind: "write" }, async ({ actor, meta }) => {
    const userId = await pathId(context.params, "userId");
    return privateJson(await revokeSessions(actor, userId, revokeSchema.parse(await readAdminJson(request)), meta));
  });
}
