import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { previewForAdmin, previewSchema } from "@/lib/admin/ai-prompts-service";

/** How a message would be handled up to the model, and what the guards would do with a reply. Calls no model and stores nothing. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.read", action: "ai.preview", category: "ai", kind: "write" }, async () =>
    privateJson(await previewForAdmin(previewSchema.parse(await readAdminJson(request)))));
}
