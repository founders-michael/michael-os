import { z } from "zod";

export const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date in YYYY-MM-DD format.").refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a real calendar date.");

const title = z.string().trim().min(1, "A title is required.").max(160);
const description = z.string().trim().max(5000).nullable();
/** A record id from the client: only ever looked up under the caller's own userId. */
export const recordId = z.string().trim().min(1).max(128);

export const goalCreateSchema = z.object({
  title,
  description: description.optional(),
  category: z.string().trim().max(80).nullable().optional(),
  targetDate: calendarDate.nullable().optional(),
  progress: z.number().int().min(0).max(100).default(0),
  /** One of the user's own life areas (checked against their userId), or none. */
  lifeAreaId: recordId.nullable().optional(),
}).strict();

export const goalUpdateSchema = z.object({
  title: title.optional(),
  description: description.optional(),
  category: z.string().trim().max(80).nullable().optional(),
  targetDate: calendarDate.nullable().optional(),
  progress: z.number().int().min(0).max(100).optional(),
  status: z.enum(["ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
  lifeAreaId: recordId.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Change at least one goal field.");

/**
 * The most goals one list request returns (rule 3: every list read is bounded).
 * Generous on purpose: the Goals screen and the apps read one page, documented
 * as the whole list, so the default must cover every goal a person keeps.
 */
export const GOAL_LIST_LIMIT_MAX = 200;

export const goalListQuerySchema = z.object({
  status: z.enum(["ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
  sort: z.enum(["recent", "targetDate"]).default("recent"),
  page: z.coerce.number().int().min(1).max(1_000).default(1),
  limit: z.coerce.number().int().min(1).max(GOAL_LIST_LIMIT_MAX).default(GOAL_LIST_LIMIT_MAX),
}).strict();

/** One milestone shape for goals and Life Projects (milestone-service.ts). */
export const milestoneCreateSchema = z.object({
  title,
  description: description.optional(),
  targetDate: calendarDate.nullable().optional(),
}).strict();

export const milestoneUpdateSchema = z.object({
  title: title.optional(),
  description: description.optional(),
  status: z.enum(["PENDING", "COMPLETED"]).optional(),
  position: z.number().int().min(0).max(10000).optional(),
  targetDate: calendarDate.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Change at least one milestone field.");

export type GoalCreateInput = z.infer<typeof goalCreateSchema>;
export type GoalUpdateInput = z.infer<typeof goalUpdateSchema>;
export type GoalListQuery = z.infer<typeof goalListQuerySchema>;
/** What a server-side caller passes to `listGoals`; omitted fields take the schema's defaults. */
export type GoalListOptions = Partial<GoalListQuery>;
export type MilestoneCreateInput = z.infer<typeof milestoneCreateSchema>;
export type MilestoneUpdateInput = z.infer<typeof milestoneUpdateSchema>;
