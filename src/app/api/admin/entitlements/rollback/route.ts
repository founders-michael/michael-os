import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { rollbackPlans } from "@/lib/admin/features-service";
import { rollbackSchema } from "@/lib/admin/settings-service";

/** Publishes an earlier version of the plan limits as a new version. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "features.manage", action: "features.entitlements.rollback", category: "features", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await rollbackPlans(actor, rollbackSchema.parse(await readAdminJson(request)), meta)));
}
