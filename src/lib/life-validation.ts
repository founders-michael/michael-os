/**
 * Request contracts for Life Areas and Life Projects (PR 2, Feature B). Strict objects: an unknown field is a
 * 400, never silently ignored. Ids from the client are only ever looked up under the caller's own userId.
 */
import { z } from "zod";
import { calendarDate, recordId } from "@/lib/goal-validation";
import { LIFE_WIDGETS } from "@/lib/life-overview-model";

export const LIFE_AREA_LIMIT = 20;
/** Offered to the user, never created for them: life areas are theirs to choose (Feature C). */
export const SUGGESTED_LIFE_AREAS = ["Career", "Health & fitness", "Finance", "Learning", "Relationships", "Personal growth", "Side projects"] as const;

const areaName = z.string().trim().min(1, "Name the area.").max(60);

export const lifeAreaCreateSchema = z.object({ name: areaName }).strict();

export const lifeAreaUpdateSchema = z.object({
  name: areaName.optional(),
  position: z.number().int().min(0).max(1_000).optional(),
  archived: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Change at least one area field.");

export const lifeAreaSuggestionsSchema = z.object({
  names: z.array(z.enum(SUGGESTED_LIFE_AREAS)).min(1).max(SUGGESTED_LIFE_AREAS.length),
}).strict();

export const PROJECT_STATUSES = ["PLANNED", "ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"] as const;
export const PROJECT_LIST_LIMIT_MAX = 100;

const projectName = z.string().trim().min(1, "Name the project.").max(160);
const longText = (max: number) => z.string().trim().max(max).nullable();

function datesInOrder(value: { startDate?: string | null; targetDate?: string | null }) {
  return !value.startDate || !value.targetDate || value.targetDate >= value.startDate;
}
const DATE_ORDER = { path: ["targetDate"], message: "The target date cannot be before the start date." };

export const projectCreateSchema = z.object({
  name: projectName,
  description: longText(5_000).optional(),
  notes: longText(10_000).optional(),
  status: z.enum(["PLANNED", "ACTIVE", "ON_HOLD"]).default("ACTIVE"),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  startDate: calendarDate.nullable().optional(),
  targetDate: calendarDate.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(100_000).nullable().optional(),
  goalId: recordId.nullable().optional(),
  lifeAreaId: recordId.nullable().optional(),
}).strict().refine(datesInOrder, DATE_ORDER);

export const projectUpdateSchema = z.object({
  name: projectName.optional(),
  description: longText(5_000).optional(),
  notes: longText(10_000).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  startDate: calendarDate.nullable().optional(),
  targetDate: calendarDate.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(100_000).nullable().optional(),
  goalId: recordId.nullable().optional(),
  lifeAreaId: recordId.nullable().optional(),
}).strict()
  .refine((value) => Object.keys(value).length > 0, "Change at least one project field.")
  .refine(datesInOrder, DATE_ORDER);

export const projectListQuerySchema = z.object({
  status: z.enum(PROJECT_STATUSES).optional(),
  lifeAreaId: recordId.optional(),
  goalId: recordId.optional(),
  page: z.coerce.number().int().min(1).max(1_000).default(1),
  limit: z.coerce.number().int().min(1).max(PROJECT_LIST_LIMIT_MAX).default(50),
}).strict();

export type LifeAreaCreateInput = z.infer<typeof lifeAreaCreateSchema>;
export type LifeAreaUpdateInput = z.infer<typeof lifeAreaUpdateSchema>;
export type ProjectCreateInput = z.infer<typeof projectCreateSchema>;
export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>;
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** The Life overview's layout: the widgets to show, in order (Feature C). */
export const lifeWidgetsSchema = z.object({
  widgets: z.array(z.enum(LIFE_WIDGETS)).min(1, "Show at least one widget.").max(LIFE_WIDGETS.length)
    .refine((widgets) => new Set(widgets).size === widgets.length, "Show each widget once."),
}).strict();
export type LifeWidgetsInput = z.infer<typeof lifeWidgetsSchema>;
