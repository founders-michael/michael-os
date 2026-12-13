import { z } from "zod";
import { isoWeekday } from "@/lib/calendar-date";

/** A month as YYYY-MM. */
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month in YYYY-MM format.");
/** The Monday of an ISO week as YYYY-MM-DD. */
export const weekStartSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && isoWeekday(value) === 1;
}, "Use the Monday of the week in YYYY-MM-DD format.");

const allocations = (maxMinutes: number) => z.array(z.object({
  projectId: z.string().trim().min(1).max(128),
  minutes: z.number().int().min(0).max(maxMinutes).refine((value) => value % 15 === 0, "Use whole quarter hours."),
}).strict()).max(50).refine((rows) => new Set(rows.map((row) => row.projectId)).size === rows.length, "List each project once.");

export const monthQuerySchema = z.object({ month: monthSchema }).strict();
export const weekQuerySchema = z.object({ weekStart: weekStartSchema }).strict();
export const monthAllocationSchema = z.object({ month: monthSchema, allocations: allocations(44_640) }).strict();
export const weekAllocationSchema = z.object({ weekStart: weekStartSchema, allocations: allocations(10_080) }).strict();

export type AllocationInput = { projectId: string; minutes: number }[];
