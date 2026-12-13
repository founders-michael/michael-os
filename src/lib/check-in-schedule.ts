import { z } from "zod";
import { localDateAt, localDateTimeToIso, shiftLocalDate } from "@/lib/calendar-date";
import { isoWeekday } from "@/lib/recurrence";

/**
 * When accountability check-ins go out (PR 3, Feature E): the user's choices and the arithmetic that turns them
 * into the next instant on their clock. Pure, so the settings route, the reminder job and the tests agree.
 *
 * DAILY: every day at `dailyTime`, about that day. WEEKLY: on `weekday` at `weeklyTime`, about the seven days
 * ending that day. BOTH: daily, except that on the weekly day the weekly check-in takes the daily one's place —
 * one check-in a day at most. A pause skips every day through `pausedUntil` (inclusive), at most 90 days ahead.
 */
export const CHECK_IN_MODES = ["OFF", "DAILY", "WEEKLY", "BOTH"] as const;
export type CheckInMode = (typeof CHECK_IN_MODES)[number];
export type CheckInPeriod = "daily" | "weekly";
export type CheckInSchedule = { mode: CheckInMode; dailyTime: string; weekday: number; weeklyTime: string; pausedUntil: string | null };

export const DEFAULT_CHECK_IN_SCHEDULE: CheckInSchedule = { mode: "OFF", dailyTime: "20:30", weekday: 7, weeklyTime: "18:00", pausedUntil: null };
export const CHECK_IN_MODE_LABELS: Record<CheckInMode, string> = { OFF: "Off", DAILY: "Every evening", WEEKLY: "Once a week", BOTH: "Every evening, and a weekly one" };
export const MAX_PAUSE_DAYS = 90;
/** How far ahead a next check-in is searched: past the longest pause and a full week. */
const SEARCH_DAYS = MAX_PAUSE_DAYS + 8;

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use a time like 20:30.");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.").refine((value) => {
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Use a real date.");

export const checkInSettingsSchema = z.object({
  mode: z.enum(CHECK_IN_MODES),
  dailyTime: time,
  weekday: z.number().int().min(1).max(7),
  weeklyTime: time,
  pausedUntil: date.nullable(),
  /** The in-app switch for check-ins (NotificationPreference.inAppCheckIns). There is no email for them yet. */
  inApp: z.boolean(),
}).strict();
export type CheckInSettings = z.infer<typeof checkInSettingsSchema>;

/** A pause must end on or after today and at most 90 days ahead. */
export function pauseProblem(pausedUntil: string | null, today: string) {
  if (pausedUntil === null) return null;
  if (pausedUntil < today) return "A pause must end today or later.";
  if (pausedUntil > shiftLocalDate(today, MAX_PAUSE_DAYS)) return `Pause for at most ${MAX_PAUSE_DAYS} days.`;
  return null;
}

/** The check-in a local day carries, if any (ignoring pauses). */
function slotFor(schedule: CheckInSchedule, day: string): { period: CheckInPeriod; time: string } | null {
  const weekly = (schedule.mode === "WEEKLY" || schedule.mode === "BOTH") && isoWeekday(day) === schedule.weekday;
  if (weekly) return { period: "weekly", time: schedule.weeklyTime };
  if (schedule.mode === "DAILY" || schedule.mode === "BOTH") return { period: "daily", time: schedule.dailyTime };
  return null;
}

/** The next check-in strictly after `after`, and which kind; null when off. */
export function nextCheckIn(schedule: CheckInSchedule, timeZone: string, after: Date): { at: Date; period: CheckInPeriod; day: string } | null {
  if (schedule.mode === "OFF") return null;
  const today = localDateAt(timeZone, after);
  for (let offset = 0; offset <= SEARCH_DAYS; offset++) {
    const day = shiftLocalDate(today, offset);
    if (schedule.pausedUntil && day <= schedule.pausedUntil) continue;
    const slot = slotFor(schedule, day);
    if (!slot) continue;
    const at = new Date(localDateTimeToIso(day, slot.time, timeZone));
    if (at > after) return { at, period: slot.period, day };
  }
  return null;
}

/** Which check-in a claimed instant was, and the local day it is about. */
export function checkInAt(schedule: CheckInSchedule, timeZone: string, at: Date): { period: CheckInPeriod; day: string } {
  const day = localDateAt(timeZone, at);
  return { period: slotFor(schedule, day)?.period ?? "daily", day };
}

/** One notification per check-in per user, whatever reruns the job (Notification's partial unique index). */
export function checkInDedupeKey(period: CheckInPeriod, day: string) {
  return `check-in:${period}:${day}`;
}

/** The days a check-in is about: the day itself, or the seven days ending on it. */
export function checkInRange(period: CheckInPeriod, day: string) {
  return period === "daily" ? { from: day, to: day } : { from: shiftLocalDate(day, -6), to: day };
}
