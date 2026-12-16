import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { tryForAdmin, trySchema } from "@/lib/admin/ai-prompts-service";

/** Waits for the model. */
export const maxDuration = 90;

/** Answers one made-up message with the live instruction or a draft. The message is not stored. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.prompts", action: "ai.prompt.try", category: "ai", kind: "model" }, async ({ actor, meta }) =>
    privateJson(await tryForAdmin(actor, trySchema.parse(await readAdminJson(request)), meta)));
}
