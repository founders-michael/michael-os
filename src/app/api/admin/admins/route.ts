import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { assignAdmin, assignSchema, listAdmins } from "@/lib/admin/roles-service";

export async function GET(request: Request) {
  return withAdminApi(request, { permission: null, action: "admins.list", category: "roles" }, async () => privateJson({ admins: await listAdmins() }));
}

/** Gives an existing account a console role (or another one). Roles with restricted permissions go to approval. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "roles.manage", action: "admin.assignment.set", category: "roles", kind: "write" }, async ({ actor, meta }) => {
    const result = await assignAdmin(actor, assignSchema.parse(await readAdminJson(request)), meta);
    return privateJson(result, { status: result.applied ? 200 : 202 });
  });
}
