import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { evaluationSchema, runEvaluation } from "@/lib/admin/ai-prompts-service";

/** A model run asks up to twelve cases one after another. */
export const maxDuration = 300;

/** Runs the evaluation cases and keeps the result. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.prompts", action: "ai.evaluation.run", category: "ai", kind: "model" }, async ({ actor, meta }) =>
    privateJson(await runEvaluation(actor, evaluationSchema.parse(await readAdminJson(request)), meta)));
}
