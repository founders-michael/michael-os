import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import type { BillingInterval } from "@/lib/billing-model";

/**
 * The plans people can be on, with their current prices: the one reader of `BillingPlan` outside the admin
 * service. Cached for everyone alike (it holds no personal data) and dropped when an admin changes a plan.
 * Retired plans are included, flagged, so the people still on one see its name.
 */

export type CatalogPrice = { id: string; amountPaise: number };
export type CatalogPlan = {
  id: string; key: string; name: string; tagline: string; highlights: string[];
  isFree: boolean; featured: boolean; trialDays: number; sortOrder: number; available: boolean; retired: boolean;
  prices: Record<BillingInterval, CatalogPrice | null>;
};

/** What the app falls back to when the catalogue cannot be read: everyone is on a free plan with no limits. */
export const FALLBACK_FREE: CatalogPlan = {
  id: "plan_free", key: "free", name: "Free", tagline: "", highlights: [], isFree: true, featured: false, trialDays: 0, sortOrder: 0, available: true, retired: false,
  prices: { MONTHLY: null, YEARLY: null },
};

export const catalogSelect = {
  id: true, key: true, name: true, tagline: true, highlights: true, isFree: true, featured: true, trialDays: true, sortOrder: true, available: true, retiredAt: true,
  prices: { where: { current: true }, select: { id: true, interval: true, amountPaise: true } },
} satisfies Prisma.BillingPlanSelect;

type CatalogRow = Prisma.BillingPlanGetPayload<{ select: typeof catalogSelect }>;

export function toCatalogPlan(row: CatalogRow): CatalogPlan {
  const price = (interval: BillingInterval) => {
    const found = row.prices.find((item) => item.interval === interval);
    return found ? { id: found.id, amountPaise: found.amountPaise } : null;
  };
  return {
    id: row.id, key: row.key, name: row.name, tagline: row.tagline, highlights: row.highlights, isFree: row.isFree, featured: row.featured,
    trialDays: row.trialDays, sortOrder: row.sortOrder, available: row.available, retired: row.retiredAt !== null,
    prices: { MONTHLY: price("MONTHLY"), YEARLY: price("YEARLY") },
  };
}

/** Every plan, in the admins' order (the free plan first among equals). At most 40, which the console also holds to. */
export async function readCatalog(tx: Prisma.TransactionClient = prisma): Promise<CatalogPlan[]> {
  const rows = await tx.billingPlan.findMany({ select: catalogSelect, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 40 });
  return rows.map(toCatalogPlan);
}

/** The catalogue, at most a minute old. A failed read is the built-in free plan, never an error. */
export async function getPlanCatalog(): Promise<CatalogPlan[]> {
  try {
    const plans = await getCached({ namespace: "admin", scope: "platform", query: "billing-plans", tags: [resourceCacheTags.billingPlans()], ttlSeconds: cacheTtlSeconds.billingPlans, compute: () => readCatalog() });
    return plans.length ? plans : [FALLBACK_FREE];
  } catch {
    console.error("[billing] Could not read the plans; everyone is treated as on the free plan.");
    return [FALLBACK_FREE];
  }
}

export const freePlanOf = (plans: readonly CatalogPlan[]) => plans.find((plan) => plan.isFree) ?? FALLBACK_FREE;

/** The plans someone choosing a plan sees: offered and not retired. */
export const offeredPlans = (plans: readonly CatalogPlan[]) => plans.filter((plan) => plan.isFree || (plan.available && !plan.retired));

/** Plans as the console's columns name them: a retired one keeps its limits for the people still on it. */
export const planRefs = (plans: readonly CatalogPlan[]) => plans.map((plan) => ({ key: plan.key, name: plan.retired ? `${plan.name} (retired)` : plan.name }));
