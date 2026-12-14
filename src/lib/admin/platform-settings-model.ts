import { z } from "zod";

/** Integrations an admin can disconnect without a deploy. Each is refused where it is used; its key stays in the environment. */
export const DISCONNECTABLE = ["resend", "planner", "google", "github"] as const;
export type DisconnectableIntegration = (typeof DISCONNECTABLE)[number];

/**
 * Platform settings: switches that change what every user gets, published as
 * versions (`ConfigVersion`, scope PLATFORM) and read by the app itself.
 * Missing or unreadable values fall back to these defaults, so a bad publish
 * can never stop the app reading its settings. Pure.
 */
export const platformSettingsSchema = z.object({
  maintenanceMode: z.boolean().default(false),
  maintenanceMessage: z.string().trim().min(10).max(280).default("MichaelOS is down for scheduled maintenance. We'll be back shortly."),
  /** Reads work, every save is refused: for a migration or a restore. */
  readOnlyMode: z.boolean().default(false),
  michaelPaused: z.boolean().default(false),
  signupsOpen: z.boolean().default(true),
  supportEmail: z.email().max(320).default("support@michaelos.com"),
  impersonationMinutes: z.number().int().min(5).max(15).default(15),
  deletionGraceDays: z.number().int().min(30).max(90).default(30),
  disabledIntegrations: z.array(z.enum(DISCONNECTABLE)).max(DISCONNECTABLE.length).default([]),
}).strict();

export type PlatformSettings = z.infer<typeof platformSettingsSchema>;

export const PLATFORM_DEFAULTS: PlatformSettings = platformSettingsSchema.parse({});

/** Reads stored values leniently: each field that fails validation keeps its default. */
export function readPlatformSettings(values: unknown): PlatformSettings {
  if (!values || typeof values !== "object" || Array.isArray(values)) return PLATFORM_DEFAULTS;
  const result: Record<string, unknown> = { ...PLATFORM_DEFAULTS };
  const shape = platformSettingsSchema.shape;
  for (const [key, field] of Object.entries(shape)) {
    const parsed = (field as z.ZodType).safeParse((values as Record<string, unknown>)[key]);
    if (parsed.success && (values as Record<string, unknown>)[key] !== undefined) result[key] = parsed.data;
  }
  return result as PlatformSettings;
}
