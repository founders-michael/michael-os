import { z } from "zod";
import { FOCUS_LIMITS, FOCUS_OUTCOMES } from "@/lib/focus-model";

/** Focus Mode requests (PR 3, Feature D). Strict: no request names an owner or sets a time. */
export const focusStartSchema = z.object({
  taskId: z.string().trim().max(64).nullish().transform((value) => value || null),
  plannedMinutes: z.number().int().min(FOCUS_LIMITS.minMinutes).max(FOCUS_LIMITS.maxMinutes),
  breakMinutes: z.number().int().min(0).max(FOCUS_LIMITS.maxBreakMinutes).default(0),
}).strict();

export const focusActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause") }).strict(),
  z.object({ action: z.literal("resume") }).strict(),
  z.object({ action: z.literal("distraction") }).strict(),
  z.object({ action: z.literal("abandon") }).strict(),
  z.object({ action: z.literal("interrupt") }).strict(),
  z.object({ action: z.literal("finish"), outcome: z.enum(FOCUS_OUTCOMES), note: z.string().trim().max(FOCUS_LIMITS.noteChars).nullish() }).strict(),
]);

export const focusHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
}).strict();

export type FocusStartInput = z.infer<typeof focusStartSchema>;
export type FocusActionInput = z.infer<typeof focusActionSchema>;
export type FocusHistoryQuery = z.infer<typeof focusHistoryQuerySchema>;
