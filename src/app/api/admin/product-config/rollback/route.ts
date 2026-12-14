import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { rollbackProductConfig } from "@/lib/admin/product-service";
import { rollbackSchema } from "@/lib/admin/settings-service";

/** Publishes an earlier version's values as a new version. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "config.manage", action: "config.product.rollback", category: "config", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await rollbackProductConfig(actor, rollbackSchema.parse(await readAdminJson(request)), meta)));
}
