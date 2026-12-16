import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { changeDraft, draftChangeSchema } from "@/lib/admin/ai-prompts-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ draftId: string }> };

/** Saves a draft's text, proposes it for the next release, or withdraws it. */
export async function PATCH(request: Request, context: Context) {
  return withAdminApi(request, { permission: "ai.prompts", action: "ai.prompt.change", category: "ai", kind: "write" }, async ({ actor, meta }) => {
    const id = await pathId(context.params, "draftId");
    return privateJson(await changeDraft(actor, id, draftChangeSchema.parse(await readAdminJson(request)), meta));
  });
}
