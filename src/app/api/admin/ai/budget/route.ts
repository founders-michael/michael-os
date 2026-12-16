import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { budgetChangeSchema, publishBudget } from "@/lib/admin/ai-service";

/** Publishes the month’s budget, its alerts and what throttling does. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.budget", action: "ai.budget.publish", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await publishBudget(actor, budgetChangeSchema.parse(await readAdminJson(request)), meta)));
}
