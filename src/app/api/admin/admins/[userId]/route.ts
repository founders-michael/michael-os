import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { removeAdmin, removeAdminSchema } from "@/lib/admin/roles-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ userId: string }> };

export async function DELETE(request: Request, context: Context) {
  return withAdminApi(request, { permission: "roles.manage", action: "admin.assignment.remove", category: "roles", kind: "write" }, async ({ actor, meta }) => {
    const userId = await pathId(context.params, "userId");
    await removeAdmin(actor, userId, removeAdminSchema.parse(await readAdminJson(request)), meta);
    return privateJson({ removed: true });
  });
}
