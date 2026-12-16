import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { switchTool, toolSwitchSchema } from "@/lib/admin/ai-service";

/** Turns one of Michael’s tools on or off for LifestyleOS. Off needs its typed phrase. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.tools", action: "ai.tool.switch", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await switchTool(actor, toolSwitchSchema.parse(await readAdminJson(request)), meta)));
}
