import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { createRole, listRoles, roleCreateSchema } from "@/lib/admin/roles-service";

/** Every admin may read the roles (so a locked action can say what it needs). */
export async function GET(request: Request) {
  return withAdminApi(request, { permission: null, action: "roles.list", category: "roles" }, async () => privateJson({ roles: await listRoles() }));
}

export async function POST(request: Request) {
  return withAdminApi(request, { permission: "roles.manage", action: "admin.role.create", category: "roles", kind: "write" }, async ({ actor, meta }) =>
    privateJson({ role: await createRole(actor, roleCreateSchema.parse(await readAdminJson(request)), meta) }, { status: 201 }));
}
