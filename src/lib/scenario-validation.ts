import { z } from "zod";
import { isoWeekday } from "@/lib/recurrence";
import { MAX_COMMITMENT_TOTAL_MINUTES, MAX_COMMITMENTS, MAX_SCENARIOS } from "@/lib/scenario-model";

/** What-if requests (PR 3, Feature B). Assumptions are the user's to confirm and edit before any simulation. */
const monday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-14.").refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && isoWeekday(value) === 1;
}, "A week starts on a Monday.");

export const commitmentSchema = z.object({
  title: z.string().trim().min(1, "Name the commitment.").max(80),
  minutesPerWeek: z.number().int().min(15, "At least 15 minutes a week.").max(4200, "At most 70 hours a week.").refine((value) => value % 15 === 0, "Use whole quarter hours."),
  weeks: z.number().int().min(1).max(52),
  startWeek: monday,
}).strict().refine((commitment) => commitment.minutesPerWeek * commitment.weeks <= MAX_COMMITMENT_TOTAL_MINUTES, {
  message: `One commitment can total at most ${MAX_COMMITMENT_TOTAL_MINUTES.toLocaleString("en-US")} minutes. Use fewer hours a week or fewer weeks.`,
  path: ["weeks"],
});

export const scenarioSchema = z.object({
  label: z.string().trim().min(1).max(80),
  commitments: z.array(commitmentSchema).min(1).max(MAX_COMMITMENTS),
}).strict();

export const scenarioInterpretSchema = z.object({
  text: z.string().trim().min(3, "Describe the what-if.").max(500),
  dataUseAcknowledged: z.boolean().default(false),
}).strict();

export const scenarioSimulateSchema = z.object({ scenarios: z.array(scenarioSchema).min(1).max(MAX_SCENARIOS) }).strict();

export const scenarioCommitSchema = z.object({ token: z.string().min(16).max(50_000) }).strict();
