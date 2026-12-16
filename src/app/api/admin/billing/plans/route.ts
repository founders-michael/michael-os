import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { createPlan, createPlanSchema, listAdminPlans } from "@/lib/admin/billing-admin-service";

/** Every plan with its prices, who is on it and its MRR. */
export async function GET(request: Request) {
  return withAdminApi(request, { permission: "billing.read", action: "billing.plans.read", category: "billing" }, async () => privateJson({ plans: await listAdminPlans() }));
}

/** Adds a plan. Its limits start as a copy of another plan's, or none. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "billing.plans", action: "billing.plan.create", category: "billing", kind: "write" }, async ({ actor, meta }) =>
    privateJson({ plan: await createPlan(actor, createPlanSchema.parse(await readAdminJson(request)), meta) }, { status: 201 }));
}
