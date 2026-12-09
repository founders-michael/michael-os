import { z } from "zod";

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-03-31.").refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Use a real calendar date.");

/**
 * The assumptions a user may change to explore a forecast (PR 3, Feature A). Never stored: they change only
 * the answer to this request, which labels every figure computed from them as an assumption.
 */
export const forecastQuerySchema = z.object({
  /** Tasks or milestones a week the user expects to complete. */
  weeklyPace: z.coerce.number().min(0.1).max(100).optional(),
  /** A target date to try instead of the goal's own. */
  targetDate: localDate.optional(),
}).strict();
