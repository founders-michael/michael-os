import { confirmPhrases } from "@/lib/admin/confirmations";
import type { DisconnectableIntegration, PlatformSettings } from "@/lib/admin/platform-settings-model";

/**
 * Which settings changes are consequential enough to need a typed phrase.
 * Pure, so the dialog asks for the same words the server checks.
 */
export const INTEGRATION_NAMES: Record<DisconnectableIntegration, string> = { resend: "Resend", planner: "Planner", google: "Google", github: "GitHub" };

export type SwitchChange = { key: "maintenanceMode" | "readOnlyMode" | "michaelPaused" | "signupsOpen" | "disabledIntegrations"; phrase: string };

export function switchChanges(before: PlatformSettings, after: PlatformSettings): SwitchChange[] {
  const changes: SwitchChange[] = [];
  if (before.maintenanceMode !== after.maintenanceMode) changes.push({ key: "maintenanceMode", phrase: confirmPhrases.maintenance(after.maintenanceMode) });
  if (before.readOnlyMode !== after.readOnlyMode) changes.push({ key: "readOnlyMode", phrase: confirmPhrases.readOnly(after.readOnlyMode) });
  if (before.michaelPaused !== after.michaelPaused) changes.push({ key: "michaelPaused", phrase: confirmPhrases.michaelSwitch(!after.michaelPaused) });
  if (before.signupsOpen !== after.signupsOpen) changes.push({ key: "signupsOpen", phrase: confirmPhrases.signups(after.signupsOpen) });
  for (const integration of Object.keys(INTEGRATION_NAMES) as DisconnectableIntegration[]) {
    const was = before.disabledIntegrations.includes(integration);
    const now = after.disabledIntegrations.includes(integration);
    if (was !== now) changes.push({ key: "disabledIntegrations", phrase: now ? confirmPhrases.disconnectIntegration(INTEGRATION_NAMES[integration]) : confirmPhrases.connectIntegration(INTEGRATION_NAMES[integration]) });
  }
  return changes;
}

/** One switch per publish, each with its own phrase, so a typed confirmation always names exactly what it does. */
export function publishNeeds(before: PlatformSettings, after: PlatformSettings): { ok: true; phrase: string | null } | { ok: false; message: string } {
  const switches = switchChanges(before, after);
  if (switches.length > 1) return { ok: false, message: "Change one switch at a time, so each is confirmed on its own." };
  return { ok: true, phrase: switches[0]?.phrase ?? null };
}
