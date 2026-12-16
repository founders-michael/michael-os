import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { retirePlan, retirePlanSchema, updatePlan, updatePlanSchema } from "@/lib/admin/billing-admin-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ planId: string }> };

/** Changes a plan's words, prices, trial or whether it is offered. A new price applies to new subscriptions only. */
export async function PATCH(request: Request, context: Context) {
  return withAdminApi(request, { permission: "billing.plans", action: "billing.plan.update", category: "billing", kind: "write" }, async ({ actor, meta }) => {
    const planId = await pathId(context.params, "planId");
    return privateJson(await updatePlan(actor, planId, updatePlanSchema.parse(await readAdminJson(request)), meta));
  });
}

/** Retires a plan people chose (they keep it), or deletes one nobody did. Needs the typed phrase. */
export async function DELETE(request: Request, context: Context) {
  return withAdminApi(request, { permission: "billing.plans", action: "billing.plan.retire", category: "billing", kind: "write" }, async ({ actor, meta }) => {
    const planId = await pathId(context.params, "planId");
    return privateJson(await retirePlan(actor, planId, retirePlanSchema.parse(await readAdminJson(request)), meta));
  });
}
