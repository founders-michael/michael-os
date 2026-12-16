import { z } from "zod";
import { FEATURE_KEYS, type FeatureKey } from "@/lib/features";
import { KNOWLEDGE_LIMITS } from "@/lib/knowledge-model";
import { MAX_MEMORIES_PER_OWNER } from "@/lib/memory-validation";
import { PLAN_KEY_PATTERN } from "@/lib/billing-model";

/**
 * What each plan includes: how many of something a person may keep, and which
 * features are left out. Published by admins (ConfigScope ENTITLEMENTS), keyed
 * by the plan's key (`BillingPlan.key`), so a plan an admin adds has its own
 * entry. `null` means no limit. A plan with no entry, and anything never
 * published, has no limits: what the app allowed before plans existed. Pure.
 */
export type PlanRef = { key: string; name: string };

/** `ceiling` is what the system itself holds for one person; a plan can only go lower. */
export const PLAN_LIMITS = [
  { key: "goals", label: "Active goals", unit: "goals", ceiling: null },
  { key: "habits", label: "Active habits", unit: "habits", ceiling: null },
  { key: "projects", label: "Open projects", unit: "projects", ceiling: null },
  { key: "memories", label: "Memories", unit: "memories", ceiling: MAX_MEMORIES_PER_OWNER },
  { key: "knowledge", label: "Knowledge entries", unit: "knowledge entries", ceiling: KNOWLEDGE_LIMITS.perUser },
  { key: "michaelDaily", label: "Messages to Michael a day", unit: "messages to Michael a day", ceiling: null },
] as const;
export type PlanLimitKey = (typeof PLAN_LIMITS)[number]["key"];

const limit = (ceiling: number | null) => z.number().int().min(0).max(ceiling ?? 100_000).nullable();
const planSchema = z.object({
  goals: limit(null), habits: limit(null), projects: limit(null), memories: limit(MAX_MEMORIES_PER_OWNER), knowledge: limit(KNOWLEDGE_LIMITS.perUser), michaelDaily: limit(null),
  without: z.array(z.enum(FEATURE_KEYS)).max(FEATURE_KEYS.length),
}).strict();
export type PlanEntitlements = z.infer<typeof planSchema>;

export const entitlementsSchema = z.record(z.string().regex(PLAN_KEY_PATTERN), planSchema).refine((plans) => Object.keys(plans).length <= 40, "Too many plans.");
export type Entitlements = Record<string, PlanEntitlements>;

export const OPEN_PLAN: PlanEntitlements = { goals: null, habits: null, projects: null, memories: null, knowledge: null, michaelDaily: null, without: [] };
export const ENTITLEMENT_DEFAULTS: Entitlements = {};

/** One plan's entry, or no limits when it has none. */
export const entitlementsFor = (values: Entitlements, planKey: string): PlanEntitlements => values[planKey] ?? OPEN_PLAN;

/** Lenient: a value that no longer validates (a removed feature, say) falls back to its default, never to an error. */
export function readEntitlements(values: unknown): Entitlements {
  const stored = values && typeof values === "object" && !Array.isArray(values) ? values as Record<string, unknown> : {};
  const read = (plan: string): PlanEntitlements => {
    const source = stored[plan] && typeof stored[plan] === "object" ? stored[plan] as Record<string, unknown> : {};
    const result: Record<string, unknown> = { ...OPEN_PLAN };
    for (const [key, field] of Object.entries(planSchema.shape)) {
      if (key === "without") { result.without = Array.isArray(source.without) ? [...new Set(source.without.filter((item): item is FeatureKey => FEATURE_KEYS.includes(item as FeatureKey)))] : []; continue; }
      const parsed = (field as z.ZodType).safeParse(source[key]);
      if (source[key] !== undefined && parsed.success) result[key] = parsed.data;
    }
    return result as PlanEntitlements;
  };
  return Object.fromEntries(Object.keys(stored).filter((key) => PLAN_KEY_PATTERN.test(key)).slice(0, 40).map((key) => [key, read(key)]));
}

/** Refused when `current` already fills the limit. */
export const reachedLimit = (limit: number | null, current: number) => limit !== null && current >= limit;

export function limitMessage(name: string, key: PlanLimitKey, value: number) {
  const { unit } = PLAN_LIMITS.find((item) => item.key === key)!;
  if (key === "michaelDaily") return `You have used today's ${value} messages to Michael on the ${name} plan. More tomorrow.`;
  return `The ${name} plan includes ${value.toLocaleString("en-IN")} ${unit}. Finish or remove one to add another.`;
}
