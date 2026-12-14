import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { entitlementsChangeSchema, publishPlans } from "@/lib/admin/features-service";

/** Publishes what each plan includes as a new version. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "features.manage", action: "features.entitlements.publish", category: "features", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await publishPlans(actor, entitlementsChangeSchema.parse(await readAdminJson(request)), meta)));
}
