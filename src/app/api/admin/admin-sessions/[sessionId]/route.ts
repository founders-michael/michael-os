import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { endAdminSession } from "@/lib/admin/security-service";
import { reasonOnlySchema } from "@/lib/admin/users-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ sessionId: string }> };

export async function DELETE(request: Request, context: Context) {
  return withAdminApi(request, { permission: "sessions.revoke", action: "admin.session.end", category: "security", kind: "write" }, async ({ actor, meta }) => {
    const sessionId = await pathId(context.params, "sessionId");
    const { reason } = reasonOnlySchema.parse(await readAdminJson(request));
    await endAdminSession(actor, sessionId, reason, meta);
    return privateJson({ ended: true });
  });
}
