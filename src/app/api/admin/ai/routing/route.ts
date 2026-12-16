import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { publishRouting, routingChangeSchema } from "@/lib/admin/ai-service";

/** Publishes which model answers which kind of message. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.models", action: "ai.routing.publish", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await publishRouting(actor, routingChangeSchema.parse(await readAdminJson(request)), meta)));
}
