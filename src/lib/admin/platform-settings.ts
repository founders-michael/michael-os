import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { PLATFORM_DEFAULTS, readPlatformSettings, type PlatformSettings } from "@/lib/admin/platform-settings-model";

/** The published platform settings, cached 30 s; a failed read is the defaults, never an error. */
export async function getPlatformSettings(): Promise<PlatformSettings & { version: number | null; publishedAt: string | null }> {
  try {
    return await getCached({
      namespace: "admin",
      scope: "platform",
      query: "settings",
      tags: [resourceCacheTags.adminSettings()],
      ttlSeconds: cacheTtlSeconds.adminSettings,
      compute: async () => {
        const latest = await prisma.configVersion.findFirst({ where: { scope: "PLATFORM" }, orderBy: { version: "desc" }, select: { version: true, values: true, publishedAt: true } });
        return { ...readPlatformSettings(latest?.values), version: latest?.version ?? null, publishedAt: latest?.publishedAt.toISOString() ?? null };
      },
    });
  } catch {
    console.error("[admin-settings] Could not read platform settings; using defaults.");
    return { ...PLATFORM_DEFAULTS, version: null, publishedAt: null };
  }
}
