import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { decide, decideFeature, featureAccess, NO_RULES, unavailableMessage, type FeatureKey, type FeatureRule, type FeatureRules } from "@/lib/features";
import { getEntitlements } from "@/lib/plan-service";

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
    const [rows, entitlements] = await Promise.all([
      getCached({
        namespace: "admin", scope: "platform", query: "feature-rules", tags: [resourceCacheTags.adminFlags()], ttlSeconds: cacheTtlSeconds.adminFlags,
        compute: () => prisma.featureFlag.findMany({ orderBy: { key: "asc" }, take: 500, select: ruleSelect }),
      }),
      getEntitlements(),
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
    // Nobody can buy a plan yet, so everyone is on Free and its exclusions are the ones that apply.
    return { rules, excludedFromPlan: entitlements.free.without };
  } catch {
    console.error("[features] Could not read feature rules; every feature stays on.");
    return NO_RULES;
  }
}

export async function featureAccessFor(userId: string) {
  return featureAccess(await getFeatureRules(), userId, currentEnvironment());
}

/** Null when the person has the feature; otherwise what to tell them. For a route the request gate cannot judge by its path. */
export async function featureRefusal(key: FeatureKey, userId: string) {
  const decision = decideFeature(key, await getFeatureRules(), userId, currentEnvironment());
  return decision.on ? null : unavailableMessage(key, decision.why);
}

/** A feature flag (Admin → Features & Entitlements → Feature flags) for code to ask about. A flag nobody created is off. */
export async function isFlagOn(key: string, userId: string | null) {
  return decide(key, (await getFeatureRules()).rules[key], { userId, environment: currentEnvironment(), fallback: false }).on;
}
