import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { PRODUCT_DEFAULTS, readProductConfig, type ProductConfig } from "@/lib/product-config-model";

/** The published product configuration, cached 60 s and dropped on publish; a failed read is the defaults, never an error. */
export async function getProductConfig(): Promise<ProductConfig> {
  try {
    return await getCached({
      namespace: "admin", scope: "platform", query: "product-config", tags: [resourceCacheTags.adminProduct()], ttlSeconds: cacheTtlSeconds.adminProduct,
      compute: async () => readProductConfig((await prisma.configVersion.findFirst({ where: { scope: "PRODUCT" }, orderBy: { version: "desc" }, select: { values: true } }))?.values),
    });
  } catch {
    console.error("[product-config] Could not read the product configuration; using defaults.");
    return PRODUCT_DEFAULTS;
  }
}
