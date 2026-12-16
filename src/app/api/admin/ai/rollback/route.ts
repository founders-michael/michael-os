import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { rollbackAiConfig } from "@/lib/admin/ai-service";
import { rollbackSchema } from "@/lib/admin/settings-service";

/** Publishes an earlier version's values as a new version. A version holds routing, tools and budget, so the service needs the right to change all three. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.models", action: "ai.rollback", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await rollbackAiConfig(actor, rollbackSchema.parse(await readAdminJson(request)), meta)));
}
