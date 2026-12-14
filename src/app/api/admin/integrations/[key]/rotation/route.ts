import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { recordRotation, rotationSchema } from "@/lib/admin/integrations-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ key: string }> };

/** Records that a key rotation started. The key is never sent here. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "ops.integrations", action: "integrations.rotation", category: "ops", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await recordRotation(actor, await pathId(context.params, "key"), rotationSchema.parse(await readAdminJson(request)).reason, meta)));
}
