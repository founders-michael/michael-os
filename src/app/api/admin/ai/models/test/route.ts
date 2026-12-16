import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { modelTestSchema, testModel } from "@/lib/admin/ai-prompts-service";

/** Waits for the model. */
export const maxDuration = 90;

/** One short call to a model, to see that the provider has it. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.models", action: "ai.model.test", category: "ai", kind: "model" }, async ({ actor, meta }) =>
    privateJson(await testModel(actor, modelTestSchema.parse(await readAdminJson(request)), meta)));
}
