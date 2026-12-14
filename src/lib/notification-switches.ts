import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { readSwitches, SWITCH_DEFAULTS, type NotificationSwitches } from "@/lib/notification-types";

/** Which notification types are paused, cached 60 s and dropped on publish. A failed read pauses nothing: a reminder someone set is expected to arrive. */
export async function getNotificationSwitches(): Promise<NotificationSwitches> {
  try {
    return await getCached({
      namespace: "admin", scope: "platform", query: "notification-switches", tags: [resourceCacheTags.adminProduct()], ttlSeconds: cacheTtlSeconds.adminProduct,
      compute: async () => readSwitches((await prisma.configVersion.findFirst({ where: { scope: "NOTIFICATIONS" }, orderBy: { version: "desc" }, select: { values: true } }))?.values),
    });
  } catch {
    console.error("[notifications] Could not read which types are paused; sending all of them.");
    return SWITCH_DEFAULTS;
  }
}
