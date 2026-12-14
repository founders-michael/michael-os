import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { changePlatformSettings, settingsChangeSchema } from "@/lib/admin/settings-service";

/** Publishes a change to the platform settings as a new version. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "config.manage", action: "settings.publish", category: "config", kind: "write" }, async ({ actor, meta }) => {
    const body = settingsChangeSchema.parse(await readAdminJson(request));
    return privateJson(await changePlatformSettings(actor, (current) => ({ ...current, ...body.changes }), body, meta));
  });
}
