import { z } from "zod";
import { DEFAULT_TIME_ZONE } from "@/lib/time-zone";

/**
 * LifestyleOS defaults and limits an admin can publish (ConfigScope PRODUCT):
 * what a new account starts with, how much anyone may use, and how long the
 * platform keeps records. The defaults here are what the app did before they
 * could be changed. Pure; `getProductConfig` reads the published values.
 */
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time such as 07:00.");
export const isTimeZone = (value: string) => { try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true; } catch { return false; } };

export const WORK_WEEKS = {
  MON_FRI: { label: "Monday to Friday", days: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"] },
  MON_SAT: { label: "Monday to Saturday", days: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"] },
  SUN_THU: { label: "Sunday to Thursday", days: ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY"] },
} as const;

/** Days, or 0 to keep for as long as the account exists. */
const keepDays = (min: number, max: number) => z.number().int().refine((value) => value === 0 || (value >= min && value <= max), `Use 0, or ${min} to ${max} days.`);

export const productConfigSchema = z.object({
  // A new account's routine, until the person changes it during setup.
  timeZone: z.string().max(100).refine(isTimeZone, "Choose a time zone from the list."),
  wakeUpTime: clock, bedtime: clock,
  workWeek: z.enum(["MON_FRI", "MON_SAT", "SUN_THU"]),
  focusSessionMinutes: z.number().int().min(15).max(180),
  breakDurationMinutes: z.number().int().min(0).max(60),
  planningStyle: z.enum(["STRUCTURED", "BALANCED", "FLEXIBLE"]),
  // A new account's notifications.
  habitsMode: z.enum(["OFF", "MORNING", "EVENING", "BOTH"]),
  habitsMorningTime: clock, habitsEveningTime: clock,
  goalsFrequency: z.enum(["OFF", "DAILY", "WEEKLY", "MONTHLY"]),
  goalsTime: clock,
  checkInMode: z.enum(["OFF", "DAILY", "WEEKLY", "BOTH"]),
  alertsEnabled: z.boolean(), alertsTime: clock,
  // Everyone's limits.
  maxAlertsPerDay: z.number().int().min(1).max(5),
  michaelPerMinute: z.number().int().min(4).max(60),
  // How long the platform keeps its own records.
  serverErrorDays: z.number().int().min(7).max(90),
  jobRunDays: z.number().int().min(30).max(365),
  readNotificationDays: keepDays(30, 730),
}).strict();
export type ProductConfig = z.infer<typeof productConfigSchema>;

export const PRODUCT_DEFAULTS: ProductConfig = {
  timeZone: DEFAULT_TIME_ZONE, wakeUpTime: "07:00", bedtime: "22:30", workWeek: "MON_FRI", focusSessionMinutes: 50, breakDurationMinutes: 10, planningStyle: "BALANCED",
  habitsMode: "MORNING", habitsMorningTime: "08:00", habitsEveningTime: "20:00", goalsFrequency: "WEEKLY", goalsTime: "09:00", checkInMode: "OFF", alertsEnabled: true, alertsTime: "18:00",
  maxAlertsPerDay: 3, michaelPerMinute: 12, serverErrorDays: 30, jobRunDays: 90, readNotificationDays: 0,
};

/** Lenient: a field that no longer validates keeps its default, so a bad row can never stop a sign-up. */
export function readProductConfig(values: unknown): ProductConfig {
  const stored = values && typeof values === "object" && !Array.isArray(values) ? values as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(productConfigSchema.shape).map(([key, field]) => {
    const parsed = (field as z.ZodType).safeParse(stored[key]);
    return [key, stored[key] !== undefined && parsed.success ? parsed.data : PRODUCT_DEFAULTS[key as keyof ProductConfig]];
  })) as ProductConfig;
}

/** What a new account's setup starts from. */
export function routineDefaults(config: ProductConfig) {
  return {
    timeZone: config.timeZone, wakeUpTime: config.wakeUpTime, bedtime: config.bedtime, workDays: [...WORK_WEEKS[config.workWeek].days],
    focusSessionMinutes: config.focusSessionMinutes, breakDurationMinutes: config.breakDurationMinutes, planningStyle: config.planningStyle,
  };
}

/** What a new account's notification schedule starts from. */
export function scheduleDefaults(config: ProductConfig) {
  return {
    habitsMode: config.habitsMode, habitsMorningTime: config.habitsMorningTime, habitsEveningTime: config.habitsEveningTime,
    goalsFrequency: config.goalsFrequency, goalsTime: config.goalsTime, checkInMode: config.checkInMode, alertsEnabled: config.alertsEnabled, alertsTime: config.alertsTime,
  };
}
