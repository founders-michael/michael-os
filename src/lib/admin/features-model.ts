import { z } from "zod";
import { FEATURE_KEYS } from "@/lib/features";
import { reasonSchema } from "@/lib/admin/confirmations";

/** What the Features & Entitlements screen may send, shared by its forms and its routes. Pure. */
export const ENVIRONMENTS = [{ value: "all", label: "Everywhere" }, { value: "production", label: "Production only" }, { value: "preview", label: "Preview only" }, { value: "development", label: "Development only" }] as const;
const environment = z.enum(["all", "production", "preview", "development"]);

/** Named people per list: enough for a pilot, small enough to read on every request. */
export const MAX_NAMED = 200;

/** "a@x.com, b@y.com" or one per line → unique lower-case addresses. */
export function splitEmails(text: string) {
  return [...new Set(text.split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter(Boolean))];
}
const emails = z.array(z.email("One of the addresses is not an email address.").max(320)).max(MAX_NAMED, `At most ${MAX_NAMED} people.`);

const rule = {
  enabled: z.boolean(),
  rolloutPercent: z.number().int().min(0).max(100),
  environment,
};

export const featureChangeSchema = z.object({
  ...rule, beta: z.boolean(), allow: emails.optional(), block: emails.optional(), reason: reasonSchema, confirmation: z.string().max(80).optional(),
}).strict();
export type FeatureChange = z.infer<typeof featureChangeSchema>;

/** Lower-case words joined by hyphens or dots, the form code asks for: "new-onboarding". */
export const FLAG_KEY = /^[a-z][a-z0-9]*(?:[-.][a-z0-9]+)*$/;
const flagKey = z.string().trim().min(3).max(60).regex(FLAG_KEY, "Use lower-case words joined by hyphens, such as new-onboarding.")
  .refine((value) => !(FEATURE_KEYS as readonly string[]).includes(value), "That is the name of a feature. Change the feature instead.");
const named = { name: z.string().trim().min(3).max(80), description: z.string().trim().min(8).max(280) };
const members = { members: emails.optional(), opensFeatures: z.array(z.enum(FEATURE_KEYS)).max(FEATURE_KEYS.length).optional() };

export const createFlagSchema = z.object({ kind: z.enum(["FLAG", "BETA"]), key: flagKey, ...named, ...rule, ...members, reason: reasonSchema }).strict();
export const updateFlagSchema = z.object({ name: named.name.optional(), description: named.description.optional(), enabled: rule.enabled.optional(), rolloutPercent: rule.rolloutPercent.optional(), environment: environment.optional(), ...members, reason: reasonSchema }).strict();
export const deleteFlagSchema = z.object({ reason: reasonSchema, confirmation: z.string().max(80) }).strict();

/** One line on who has a feature or flag right now. */
export function reachOf(rule: { enabled: boolean; rolloutPercent: number; environment: string; allowUserIds: readonly string[] } | null) {
  if (!rule) return "Everyone";
  if (!rule.enabled) return "Nobody";
  const where = rule.environment === "all" ? "" : ` in ${rule.environment}`;
  const named = rule.allowUserIds.length;
  if (rule.rolloutPercent >= 100) return `Everyone${where}`;
  if (rule.rolloutPercent <= 0) return named ? `${named} named ${named === 1 ? "person" : "people"}${where}` : `Nobody yet${where}`;
  return `${rule.rolloutPercent}% of people${named ? `, and ${named} by name` : ""}${where}`;
}
