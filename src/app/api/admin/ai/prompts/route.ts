import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { createDraft, draftCreateSchema } from "@/lib/admin/ai-prompts-service";

/** Starts a draft of one section of Michael’s instruction. A draft never reaches a user. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.prompts", action: "ai.prompt.draft", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await createDraft(actor, draftCreateSchema.parse(await readAdminJson(request)), meta)));
}
