import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { rollbackPlatformSettings, rollbackSchema } from "@/lib/admin/settings-service";

/** Publishes an earlier version's values as a new version. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "config.manage", action: "settings.rollback", category: "config", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await rollbackPlatformSettings(actor, rollbackSchema.parse(await readAdminJson(request)), meta)));
}
