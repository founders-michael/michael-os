import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { roleEditSchema, updateRolePermissions } from "@/lib/admin/roles-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ roleId: string }> };

/** Changes a role's permissions. Own role and Super Admin are refused; restricted additions wait for approval. */
export async function PATCH(request: Request, context: Context) {
  return withAdminApi(request, { permission: "roles.manage", action: "admin.role.update", category: "roles", kind: "write" }, async ({ actor, meta }) => {
    const roleId = await pathId(context.params, "roleId");
    const body = roleEditSchema.parse(await readAdminJson(request));
    return privateJson(await updateRolePermissions(actor, roleId, body.permissions, body.reason, meta));
  });
}
