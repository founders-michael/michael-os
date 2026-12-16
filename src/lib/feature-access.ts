import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { decide, decideFeature, featureAccess, forPlan, NO_RULES, planDecides, unavailableMessage, type FeatureKey, type FeatureRule, type FeatureRules } from "@/lib/features";
import { getEntitlements } from "@/lib/plan-entitlements";
import { getPlanCatalog, freePlanOf } from "@/lib/billing-catalog";
import { entitlementsFor } from "@/lib/plan-limits-model";

/** The environment a rule can be limited to: production, preview or development. */
export const currentEnvironment = () => process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown";

const ruleSelect = { key: true, kind: true, enabled: true, rolloutPercent: true, environment: true, beta: true, allowUserIds: true, blockUserIds: true, opensFeatures: true } as const;

/**
 * Every published rule, cached 30 s and dropped when an admin changes one. A
 * failed read answers "no rules", so a database hiccup never takes a feature
 * away. Members of a running beta programme count as named people on each
 * feature it opens.
 */
export async function getFeatureRules(): Promise<FeatureRules> {
  try {
    const [rows, entitlements, catalog] = await Promise.all([
      getCached({
        namespace: "admin", scope: "platform", query: "feature-rules", tags: [resourceCacheTags.adminFlags()], ttlSeconds: cacheTtlSeconds.adminFlags,
        compute: () => prisma.featureFlag.findMany({ orderBy: { key: "asc" }, take: 500, select: ruleSelect }),
      }),
      getEntitlements(),
      getPlanCatalog(),
    ]);
    const rules: Record<string, FeatureRule> = {};
    for (const row of rows) if (row.kind !== "BETA") {
      rules[row.key] = { enabled: row.enabled, rolloutPercent: row.rolloutPercent, environment: row.environment, beta: row.beta, allowUserIds: row.allowUserIds, blockUserIds: row.blockUserIds };
    }
    for (const programme of rows) {
      const applies = programme.kind === "BETA" && programme.enabled && (programme.environment === "all" || programme.environment === currentEnvironment());
      if (!applies) continue;
      for (const key of programme.opensFeatures) {
        const rule = rules[key];
        if (rule) rules[key] = { ...rule, allowUserIds: [...new Set([...rule.allowUserIds, ...programme.allowUserIds])] };
      }
    }
    // Each plan's exclusions; until a person's plan is known, the free plan's apply (rulesFor resolves it).
    const planExclusions = Object.fromEntries(catalog.map((plan) => [plan.key, entitlementsFor(entitlements, plan.key).without]));
    return { rules, excludedFromPlan: planExclusions[freePlanOf(catalog).key] ?? [], planExclusions };
  } catch {
    console.error("[features] Could not read feature rules; every feature stays on.");
    return NO_RULES;
  }
}

/**
 * The rules for one person: their plan's exclusions in place of the free plan's. The plan is looked up only when
 * some plan leaves a feature out (cached per person, dropped when their subscription changes).
 */
export async function rulesFor(userId: string, rules?: FeatureRules, key?: FeatureKey): Promise<FeatureRules> {
  const all = rules ?? await getFeatureRules();
  const matters = key ? planDecides(key, all) : Object.values(all.planExclusions ?? {}).some((without) => without.length > 0);
  if (!matters) return all;
  const { currentPlanFor } = await import("@/lib/billing-service");
  return forPlan(all, (await currentPlanFor(userId)).key);
}

export async function featureAccessFor(userId: string) {
  return featureAccess(await rulesFor(userId), userId, currentEnvironment());
}

/** Null when the person has the feature; otherwise what to tell them. For a route the request gate cannot judge by its path. */
export async function featureRefusal(key: FeatureKey, userId: string) {
  const decision = decideFeature(key, await rulesFor(userId, undefined, key), userId, currentEnvironment());
  return decision.on ? null : unavailableMessage(key, decision.why);
}

/** A feature flag (Admin → Features & Entitlements → Feature flags) for code to ask about. A flag nobody created is off. */
export async function isFlagOn(key: string, userId: string | null) {
  return decide(key, (await getFeatureRules()).rules[key], { userId, environment: currentEnvironment(), fallback: false }).on;
}
