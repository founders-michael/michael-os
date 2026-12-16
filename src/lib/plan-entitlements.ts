import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { ENTITLEMENT_DEFAULTS, readEntitlements, type Entitlements } from "@/lib/plan-limits-model";

/** The published plan limits, cached 60 s; a failed read is the defaults (no limits), never an error. */
export async function getEntitlements(): Promise<Entitlements> {
  try {
    return await getCached({
      namespace: "admin", scope: "platform", query: "entitlements", tags: [resourceCacheTags.adminProduct()], ttlSeconds: cacheTtlSeconds.adminProduct,
      compute: async () => readEntitlements((await prisma.configVersion.findFirst({ where: { scope: "ENTITLEMENTS" }, orderBy: { version: "desc" }, select: { values: true } }))?.values),
    });
  } catch {
    console.error("[plans] Could not read plan limits; none apply.");
    return ENTITLEMENT_DEFAULTS;
  }
}
