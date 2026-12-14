import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { resetAdminMfa } from "@/lib/admin/mfa-service";
import { reasonOnlySchema } from "@/lib/admin/users-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ userId: string }> };

/** Clears another admin's authenticator (a lost phone) so they enrol again. Never one's own. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "roles.manage", action: "admin.mfa.reset", category: "security", kind: "write" }, async ({ actor, meta }) => {
    const userId = await pathId(context.params, "userId");
    const { reason } = reasonOnlySchema.parse(await readAdminJson(request));
    await resetAdminMfa(actor, userId, reason, meta);
    return privateJson({ reset: true });
  });
}
