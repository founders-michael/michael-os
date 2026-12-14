import "server-only";

import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { invalidateCacheTags } from "@/lib/server-cache";
import { adminInvalidationTags } from "@/lib/resource-cache";
import { FEATURES, isFeatureKey, type FeatureKey } from "@/lib/features";
import { currentEnvironment } from "@/lib/feature-access";
import { ENTITLEMENT_DEFAULTS, entitlementsSchema, readEntitlements } from "@/lib/plan-limits-model";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import { configHistory, configVersionValues, latestConfig, publishConfig } from "@/lib/admin/config-service";
import { getAdoption } from "@/lib/admin/engagement-service";
import { featureAdoption } from "@/lib/admin/metrics-sql";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { reachOf, type createFlagSchema, type deleteFlagSchema, type FeatureChange, type updateFlagSchema } from "@/lib/admin/features-model";
import type { rollbackSchema } from "@/lib/admin/settings-service";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { DateRange } from "@/lib/admin/date-range";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Feature switches, flags, beta programmes and plan limits. The rules that
 * decide what someone has are in features.ts; this reads and writes the rows
 * they are decided from. Turning a feature off needs its typed phrase.
 */
const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const LIST_LIMIT = 200;

async function emailsById(ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, email: true } });
  return new Map(people.map((person) => [person.id, person.email]));
}

/** Addresses → account ids. An address without an account is named back, so a typo is not silently dropped. */
async function idsFor(tx: Prisma.TransactionClient, emails: readonly string[]) {
  if (emails.length === 0) return [];
  const people = await tx.user.findMany({ where: { email: { in: [...emails] } }, select: { id: true, email: true } });
  const found = new Set(people.map((person) => person.email.toLowerCase()));
  const missing = emails.filter((email) => !found.has(email));
  if (missing.length) throw adminRefusal.invalid(`No account uses ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` and ${missing.length - 3} more` : ""}.`);
  return people.map((person) => person.id).sort();
}

/** Which measured number speaks for each feature. The rest are not measured, and the screen says so. */
const USED_IN_RANGE: Partial<Record<FeatureKey, string>> = { tasks: "tasks", goals: "goals", habits: "habits", calendar: "calendar", dailyPlanning: "daily", weeklyPlanning: "weekly", michael: "michael", insights: "insights" };
const EVER_USED: Partial<Record<FeatureKey, string>> = { inbox: "inbox", focus: "focus", projects: "projects", knowledge: "knowledge", personalContext: "memory" };
const everUsed = () => getCached({ namespace: "admin", scope: "platform", query: "feature-ever-used", tags: [resourceCacheTags.adminMetrics()], ttlSeconds: cacheTtlSeconds.adminMetrics, compute: featureAdoption });

/** Every feature with its rule, who has it, how much it is used and which plans include it. */
export async function listFeatures(range: DateRange, canReadUsers: boolean) {
  const [rows, entitlements, adoption, ever] = await Promise.all([
    prisma.featureFlag.findMany({ where: { kind: "FEATURE" }, take: LIST_LIMIT }), getPlans(), getAdoption(range), everUsed(),
  ]);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const emails = canReadUsers ? await emailsById(rows.flatMap((row) => [...row.allowUserIds, ...row.blockUserIds])) : new Map<string, string>();
  const named = (ids: readonly string[]) => (canReadUsers ? ids.map((id) => emails.get(id)).filter((email): email is string => Boolean(email)) : null);
  return FEATURES.map((feature) => {
    const rule = byKey.get(feature.key) ?? null;
    const used = adoption.features.find((item) => item.key === USED_IN_RANGE[feature.key]);
    const ever_ = ever.features.find((item) => item.key === EVER_USED[feature.key]);
    return {
      key: feature.key as FeatureKey, name: feature.name, description: feature.description, screens: [...feature.pages] as string[],
      enabled: rule?.enabled ?? true, rolloutPercent: rule?.rolloutPercent ?? 100, environment: rule?.environment ?? "all", beta: rule?.beta ?? false, customised: Boolean(rule),
      reach: reachOf(rule), allowCount: rule?.allowUserIds.length ?? 0, blockCount: rule?.blockUserIds.length ?? 0, allow: named(rule?.allowUserIds ?? []), block: named(rule?.blockUserIds ?? []),
      plans: { free: !entitlements.values.free.without.includes(feature.key), plus: !entitlements.values.plus.without.includes(feature.key), pro: !entitlements.values.pro.without.includes(feature.key) },
      usage: used ? { users: used.users, of: adoption.active, share: used.share, when: "range" as const } : ever_ ? { users: ever_.users, of: ever.users, share: ever_.share, when: "ever" as const } : null,
      updatedAt: rule?.updatedAt.toISOString() ?? null,
    };
  });
}
export type FeatureRow = Awaited<ReturnType<typeof listFeatures>>[number];

export async function changeFeature(actor: AdminSessionActor, key: string, input: FeatureChange, meta: RequestMeta) {
  if (!isFeatureKey(key)) throw adminRefusal.notFound("That feature");
  const feature = FEATURES.find((item) => item.key === key)!;
  const result = await adminTransaction(async (tx) => {
    const current = await tx.featureFlag.findUnique({ where: { key } });
    const turnsOff = (current?.enabled ?? true) && !input.enabled;
    const phrase = confirmPhrases.disableFeature(feature.name);
    if (turnsOff && !phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
    const [allowUserIds, blockUserIds] = [input.allow ? await idsFor(tx, input.allow) : current?.allowUserIds ?? [], input.block ? await idsFor(tx, input.block) : current?.blockUserIds ?? []];
    if (allowUserIds.some((id) => blockUserIds.includes(id))) throw adminRefusal.invalid("Someone is on both lists. Take them off one.");
    const data = { enabled: input.enabled, rolloutPercent: input.rolloutPercent, environment: input.environment, beta: input.beta, allowUserIds, blockUserIds, updatedById: actor.userId };
    await tx.featureFlag.upsert({ where: { key }, create: { key, kind: "FEATURE", name: feature.name, description: feature.description, ...data }, update: data });
    await writeAudit(tx, {
      actor: actorOf(actor), action: turnsOff ? "features.disable" : "features.change", category: "features", result: "SUCCESS", targetType: "feature", targetId: key, reason: input.reason,
      details: { enabled: input.enabled, rollout: input.rolloutPercent, environment: input.environment, beta: input.beta, allowed: allowUserIds.length, blocked: blockUserIds.length }, meta,
    });
    return { key, enabled: input.enabled };
  });
  await invalidateCacheTags(adminInvalidationTags.flagsChanged());
  return result;
}

/** Feature flags, or beta programmes, newest change first. */
export async function listFlags(kind: "FLAG" | "BETA", canReadUsers: boolean) {
  const rows = await prisma.featureFlag.findMany({ where: { kind }, orderBy: [{ updatedAt: "desc" }, { key: "asc" }], take: LIST_LIMIT });
  const emails = await emailsById([...rows.flatMap((row) => (row.updatedById ? [row.updatedById] : [])), ...(canReadUsers ? rows.flatMap((row) => row.allowUserIds) : [])]);
  return rows.map((row) => ({
    key: row.key, name: row.name, description: row.description, enabled: row.enabled, rolloutPercent: row.rolloutPercent, environment: row.environment, reach: reachOf(row),
    memberCount: row.allowUserIds.length, members: canReadUsers ? row.allowUserIds.map((id) => emails.get(id)).filter((email): email is string => Boolean(email)) : null,
    opensFeatures: row.opensFeatures.filter(isFeatureKey), updatedAt: row.updatedAt.toISOString(), updatedBy: row.updatedById ? emails.get(row.updatedById) ?? "a removed admin" : "—",
  }));
}
export type FlagRow = Awaited<ReturnType<typeof listFlags>>[number];

export async function createFlag(actor: AdminSessionActor, input: z.infer<typeof createFlagSchema>, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => {
    if (await tx.featureFlag.findUnique({ where: { key: input.key }, select: { key: true } })) throw adminRefusal.conflict(`${input.key} already exists.`);
    const allowUserIds = await idsFor(tx, input.members ?? []);
    const opensFeatures = input.kind === "BETA" ? [...new Set(input.opensFeatures ?? [])] : [];
    await tx.featureFlag.create({ data: { key: input.key, kind: input.kind, name: input.name, description: input.description, enabled: input.enabled, rolloutPercent: input.rolloutPercent, environment: input.environment, allowUserIds, opensFeatures, updatedById: actor.userId } });
    await writeAudit(tx, {
      actor: actorOf(actor), action: input.kind === "BETA" ? "features.beta.create" : "features.flag.create", category: "features", result: "SUCCESS", targetType: "flag", targetId: input.key, reason: input.reason,
      details: { enabled: input.enabled, rollout: input.rolloutPercent, environment: input.environment, members: allowUserIds.length, opens: opensFeatures.join(", ") }, meta,
    });
    return { key: input.key };
  });
  await invalidateCacheTags(adminInvalidationTags.flagsChanged());
  return result;
}

export async function updateFlag(actor: AdminSessionActor, key: string, input: z.infer<typeof updateFlagSchema>, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => {
    const current = await tx.featureFlag.findUnique({ where: { key } });
    if (!current || current.kind === "FEATURE") throw adminRefusal.notFound("That flag");
    const { reason, members, opensFeatures, ...fields } = input;
    const allowUserIds = members ? await idsFor(tx, members) : current.allowUserIds;
    const opens = current.kind === "BETA" && opensFeatures ? [...new Set(opensFeatures)] : current.opensFeatures;
    const next = await tx.featureFlag.update({ where: { key }, data: { ...fields, allowUserIds, opensFeatures: opens, updatedById: actor.userId } });
    await writeAudit(tx, {
      actor: actorOf(actor), action: current.kind === "BETA" ? "features.beta.change" : "features.flag.change", category: "features", result: "SUCCESS", targetType: "flag", targetId: key, reason,
      details: { enabled: next.enabled, rollout: next.rolloutPercent, environment: next.environment, members: next.allowUserIds.length, membersBefore: current.allowUserIds.length, opens: next.opensFeatures.join(", ") }, meta,
    });
    return { key };
  });
  await invalidateCacheTags(adminInvalidationTags.flagsChanged());
  return result;
}

/** Removes a flag or programme. Its settings stay readable in the audit log. */
export async function deleteFlag(actor: AdminSessionActor, key: string, input: z.infer<typeof deleteFlagSchema>, meta: RequestMeta) {
  const phrase = confirmPhrases.deleteFlag(key);
  if (!phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
  const result = await adminTransaction(async (tx) => {
    const current = await tx.featureFlag.findUnique({ where: { key } });
    if (!current || current.kind === "FEATURE") throw adminRefusal.notFound("That flag");
    await tx.featureFlag.delete({ where: { key } });
    await writeAudit(tx, {
      actor: actorOf(actor), action: current.kind === "BETA" ? "features.beta.delete" : "features.flag.delete", category: "features", result: "SUCCESS", targetType: "flag", targetId: key, reason: input.reason,
      details: { name: current.name, enabled: current.enabled, rollout: current.rolloutPercent, environment: current.environment, members: current.allowUserIds.length }, meta,
    });
    return { key };
  });
  await invalidateCacheTags(adminInvalidationTags.flagsChanged());
  return result;
}

export const entitlementsChangeSchema = z.object({ plans: entitlementsSchema, reason: reasonSchema, expectedVersion: z.number().int().min(0) }).strict();

/** The published plan matrix with its version, read fresh: an editor must start from what is live. */
export const getPlans = () => latestConfig(prisma, "ENTITLEMENTS", readEntitlements);
export const plansHistory = () => configHistory("ENTITLEMENTS", readEntitlements, ENTITLEMENT_DEFAULTS);

export async function publishPlans(actor: AdminSessionActor, input: z.infer<typeof entitlementsChangeSchema>, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => publishConfig(tx, {
    scope: "ENTITLEMENTS", current: await latestConfig(tx, "ENTITLEMENTS", readEntitlements), next: readEntitlements(input.plans), actor, reason: input.reason, meta, action: "features.entitlements.publish", category: "features", expectedVersion: input.expectedVersion,
  }));
  await invalidateCacheTags(adminInvalidationTags.productPublished());
  return result;
}

export async function rollbackPlans(actor: AdminSessionActor, input: z.infer<typeof rollbackSchema>, meta: RequestMeta) {
  if (!phraseMatches(input.confirmation, confirmPhrases.rollback(input.version))) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${confirmPhrases.rollback(input.version)} to confirm.`);
  const result = await adminTransaction(async (tx) => {
    const [current, stored] = await Promise.all([latestConfig(tx, "ENTITLEMENTS", readEntitlements), configVersionValues(tx, "ENTITLEMENTS", input.version)]);
    return publishConfig(tx, { scope: "ENTITLEMENTS", current, next: readEntitlements(stored), actor, reason: input.reason, meta, action: "features.entitlements.rollback", category: "features" });
  });
  await invalidateCacheTags(adminInvalidationTags.productPublished());
  return result;
}

export const runningEnvironment = currentEnvironment;
