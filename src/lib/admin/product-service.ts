import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminInvalidationTags } from "@/lib/resource-cache";
import { PRODUCT_DEFAULTS, productConfigSchema, readProductConfig } from "@/lib/product-config-model";
import { reasonSchema } from "@/lib/admin/confirmations";
import { configHistory, latestConfig, publishScope, rollbackScope } from "@/lib/admin/config-service";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import type { rollbackSchema } from "@/lib/admin/settings-service";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/** LifestyleOS defaults, limits and retention: published as versions, read by the app (product-config.ts). */
const SCOPE = { scope: "PRODUCT" as const, read: readProductConfig, category: "config" as const, invalidate: adminInvalidationTags.productPublished };

/** Only the fields that changed, so two admins editing different sections do not undo each other. */
export const productChangeSchema = z.object({ changes: productConfigSchema.partial().strict(), reason: reasonSchema, expectedVersion: z.number().int().min(0).optional() }).strict();

/** Read fresh, not cached: an editor must start from what is live. */
export const liveProductConfig = () => latestConfig(prisma, "PRODUCT", readProductConfig);
export const productConfigHistory = () => configHistory("PRODUCT", readProductConfig, PRODUCT_DEFAULTS);

export const publishProductConfig = (actor: AdminSessionActor, input: z.infer<typeof productChangeSchema>, meta: RequestMeta) =>
  publishScope(SCOPE, (current) => productConfigSchema.parse({ ...current, ...input.changes }), input, { actor, meta, action: "config.product.publish" });
export const rollbackProductConfig = (actor: AdminSessionActor, input: z.infer<typeof rollbackSchema>, meta: RequestMeta) =>
  rollbackScope(SCOPE, input, { actor, meta, action: "config.product.rollback" });

/** How many rows each retention period governs now, so a shorter period's effect can be judged. */
export const retentionCounts = () => getCached({
  namespace: "admin", scope: "platform", query: "retention-counts", tags: [resourceCacheTags.adminMetrics()], ttlSeconds: cacheTtlSeconds.adminMetrics,
  compute: async () => {
    const [serverErrors, jobRuns, readNotifications] = await Promise.all([prisma.serverErrorEvent.count(), prisma.jobRun.count(), prisma.notification.count({ where: { readAt: { not: null } } })]);
    return { serverErrors, jobRuns, readNotifications };
  },
});
