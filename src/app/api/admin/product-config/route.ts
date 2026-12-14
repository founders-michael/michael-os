import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { productChangeSchema, publishProductConfig } from "@/lib/admin/product-service";

/** Publishes a change to LifestyleOS defaults, limits or retention as a new version. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "config.manage", action: "config.product.publish", category: "config", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await publishProductConfig(actor, productChangeSchema.parse(await readAdminJson(request)), meta)));
}
