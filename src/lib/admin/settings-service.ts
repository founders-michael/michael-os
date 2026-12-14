import "server-only";

import { z } from "zod";
import { invalidateCacheTags } from "@/lib/server-cache";
import { adminInvalidationTags } from "@/lib/resource-cache";
import { adminTransaction } from "@/lib/admin/audit-service";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { phraseMatches, reasonSchema, confirmPhrases } from "@/lib/admin/confirmations";
import { configHistory, configVersionValues, latestConfig, publishConfig } from "@/lib/admin/config-service";
import { PLATFORM_DEFAULTS, platformSettingsSchema, readPlatformSettings, type PlatformSettings } from "@/lib/admin/platform-settings-model";
import { publishNeeds } from "@/lib/admin/platform-settings-rules";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

const shape = platformSettingsSchema.shape;
/** A change set: only known keys, each checked by the settings schema, with no defaults filled in. */
export const settingsChangeSchema = z.object({
  changes: z.object({
    maintenanceMode: shape.maintenanceMode.unwrap(), maintenanceMessage: shape.maintenanceMessage.unwrap(), readOnlyMode: shape.readOnlyMode.unwrap(),
    michaelPaused: shape.michaelPaused.unwrap(), signupsOpen: shape.signupsOpen.unwrap(), supportEmail: shape.supportEmail.unwrap(),
    impersonationMinutes: shape.impersonationMinutes.unwrap(), deletionGraceDays: shape.deletionGraceDays.unwrap(),
  }).partial().strict(),
  reason: reasonSchema,
  confirmation: z.string().max(80).optional(),
  expectedVersion: z.number().int().min(0).optional(),
}).strict();

export const rollbackSchema = z.object({ version: z.number().int().min(1), reason: reasonSchema, confirmation: z.string().max(80) }).strict();

type Publish = { reason: string; confirmation?: string; expectedVersion?: number; action?: string; category?: "config" | "ai" | "ops" };

/**
 * Publishes a change to the platform settings as a new version. A switch
 * (maintenance, read-only, Michael, sign-ups, an integration) needs its exact
 * phrase, checked here; the cache is dropped after commit so the app reads the
 * new values at once (this server's edge gate within ten seconds).
 */
export async function changePlatformSettings(actor: AdminSessionActor, change: (current: PlatformSettings) => PlatformSettings, input: Publish, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => {
    const current = await latestConfig(tx, "PLATFORM", readPlatformSettings);
    const next = platformSettingsSchema.parse(change(current.values));
    const needs = publishNeeds(current.values, next);
    if (!needs.ok) throw adminRefusal.invalid(needs.message);
    if (needs.phrase && !phraseMatches(input.confirmation, needs.phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${needs.phrase} to confirm.`);
    return publishConfig(tx, { scope: "PLATFORM", current, next, actor, reason: input.reason, meta, action: input.action ?? "settings.publish", category: input.category ?? "config", expectedVersion: input.expectedVersion });
  });
  await invalidateCacheTags(adminInvalidationTags.settingsPublished());
  return result;
}

export async function rollbackPlatformSettings(actor: AdminSessionActor, input: z.infer<typeof rollbackSchema>, meta: RequestMeta) {
  if (!phraseMatches(input.confirmation, confirmPhrases.rollback(input.version))) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${confirmPhrases.rollback(input.version)} to confirm.`);
  const result = await adminTransaction(async (tx) => {
    const [current, stored] = await Promise.all([latestConfig(tx, "PLATFORM", readPlatformSettings), configVersionValues(tx, "PLATFORM", input.version)]);
    return publishConfig(tx, { scope: "PLATFORM", current, next: readPlatformSettings(stored), actor, reason: input.reason, meta, action: "settings.rollback", category: "config" });
  });
  await invalidateCacheTags(adminInvalidationTags.settingsPublished());
  return result;
}

export const platformSettingsHistory = () => configHistory("PLATFORM", readPlatformSettings, PLATFORM_DEFAULTS);
