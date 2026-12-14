import { z } from "zod";
import { privateJson } from "@/lib/private-api-response";
import { readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { requestAccess } from "@/lib/admin/roles-service";
import { reasonSchema } from "@/lib/admin/confirmations";
import { ADMIN_PERMISSION_KEYS } from "@/lib/admin/permissions";

const bodySchema = z.object({ permission: z.enum(ADMIN_PERMISSION_KEYS as [string, ...string[]]), reason: reasonSchema }).strict();

/** Any admin may ask for a permission to be added to their role; another admin decides. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: null, action: "admin.access.request", category: "roles", kind: "write" }, async ({ actor, meta }) => {
    const body = bodySchema.parse(await readAdminJson(request));
    const approval = await requestAccess(actor, body.permission, body.reason, meta);
    return privateJson({ approval }, { status: 201 });
  });
}
