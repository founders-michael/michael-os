import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { reorderPlans, reorderPlansSchema } from "@/lib/admin/billing-admin-service";

/** The order plans appear in, for people choosing one and in the console. */
export async function PUT(request: Request) {
  return withAdminApi(request, { permission: "billing.plans", action: "billing.plan.reorder", category: "billing", kind: "write" }, async ({ actor, meta }) => {
    await reorderPlans(actor, reorderPlansSchema.parse(await readAdminJson(request)), meta);
    return privateJson({ ok: true });
  });
}
