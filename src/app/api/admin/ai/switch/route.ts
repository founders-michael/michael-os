import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { SWITCH_PERMISSIONS } from "@/lib/admin/admin-nav";
import { michaelSwitchSchema, switchMichael } from "@/lib/admin/ai-service";

/** Pauses Michael or resumes him, for everyone. Needs its typed phrase. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: SWITCH_PERMISSIONS, action: "ai.michael.switch", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await switchMichael(actor, michaelSwitchSchema.parse(await readAdminJson(request)), meta)));
}
