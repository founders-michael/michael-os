import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { restorePlan, restorePlanSchema } from "@/lib/admin/billing-admin-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ planId: string }> };

/** Brings a retired plan back, not yet offered. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "billing.plans", action: "billing.plan.restore", category: "billing", kind: "write" }, async ({ actor, meta }) => {
    const planId = await pathId(context.params, "planId");
    await restorePlan(actor, planId, restorePlanSchema.parse(await readAdminJson(request)), meta);
    return privateJson({ ok: true });
  });
}
