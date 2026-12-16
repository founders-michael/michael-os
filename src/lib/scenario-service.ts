import "server-only";

import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { calendarRange, localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { effectiveTimeZone } from "@/lib/time-zone";
import { getAvailability } from "@/lib/calendar-service";
import { expandAvailabilityIntervals } from "@/lib/calendar-availability";
import { habitBlocksFor } from "@/lib/plan-habit-blocks";
import { weekStartOf } from "@/lib/allocation-model";
import { plannableProjects, createProjectWithin } from "@/lib/life-project-service";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { DomainError } from "@/lib/domain-error";
import { modelTerms } from "@/lib/ai-model-terms";
import { interpretScenarioText, TaskIntelligenceUnavailableError } from "@/lib/intelligence-client";
import { approvalIdempotencyKey, issueApprovalToken, verifyApprovalToken } from "@/lib/approval-token";
import { runOnce } from "@/lib/idempotency";
import { requestHash } from "@/lib/idempotency-model";
import { privateJson } from "@/lib/private-api-response";
import { invalidateCacheTags } from "@/lib/server-cache";
import { lifestyleInvalidationTags } from "@/lib/resource-cache";
import {
  compareScenarios, scenarioSummaryForMichael, SCENARIO_HORIZON_WEEKS, simulateScenario, weekBaseline,
  type Interval, type ProjectBaseline, type Scenario, type SimulationBaseline,
} from "@/lib/scenario-model";
import { scenarioSchema } from "@/lib/scenario-validation";

/**
 * The What-if Life Simulator (PR 3, Feature B). Three steps, each its own request:
 *
 *  1. interpret — the user's question becomes assumptions (the engine's model when consent and terms allow, else
 *     its rules), which the user confirms or edits. Nothing is read from their records here.
 *  2. simulate — up to three confirmed scenarios run against one baseline, read once, every query scoped by userId
 *     and bounded. Read-only: this path has no write. Each result comes with a signed approval (approval-token.ts,
 *     15 minutes) for exactly the scenario that was shown.
 *  3. commit — only with that approval and the user's explicit confirmation: one Life Project per commitment and
 *     its weekly allocations, in one Serializable transaction, at most once per approval (its nonce is the
 *     idempotency key). Other projects' allocations are never changed: the trade-offs shown are the user's to make.
 */
const MAX_EVENTS = 2_000;
const MAX_TASKS = 500;
type ScenarioInput = z.infer<typeof scenarioSchema>;

async function clock(userId: string, now: Date) {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { timeZone: true } });
  const timeZone = effectiveTimeZone(profile?.timeZone);
  const today = localDateAt(timeZone, now);
  return { timeZone, today, thisWeek: weekStartOf(today) };
}

// ---------------------------------------------------------------- 1. interpret

export async function interpretScenario(userId: string, input: { text: string; dataUseAcknowledged: boolean }, now = new Date()) {
  const { thisWeek } = await clock(userId, now);
  const terms = await modelTerms(userId, input.dataUseAcknowledged);
  let fallback: string | null = terms.useModel ? null : terms.fallback;
  let result;
  try {
    result = await interpretScenarioText({
      text: input.text, useModel: terms.useModel,
      expectedProvider: terms.useModel ? terms.provider : null,
      dataUseAcknowledged: terms.useModel ? terms.dataUseAcknowledged : false,
      model: terms.useModel ? terms.model : null,
      ...(terms.useModel ? { plan: terms.plan } : {}),
    });
    if (result.action === "error") {
      fallback = "PROVIDER_TERMS";
      result = await interpretScenarioText({ text: input.text, useModel: false, expectedProvider: null, dataUseAcknowledged: false });
      if (result.action === "error") throw new TaskIntelligenceUnavailableError(result.code);
    } else if (result.fallbackReason) fallback = result.fallbackReason;
  } catch (error) {
    if (!(error instanceof TaskIntelligenceUnavailableError)) throw error;
    console.error(`[scenarios] Interpretation unavailable (${error.code}).`);
    throw new DomainError(503, "INTERPRETATION_UNAVAILABLE", "Michael couldn't read that right now. Fill in the assumptions yourself, or try again.");
  }
  return {
    assumptions: {
      label: input.text.replace(/\s+/g, " ").trim().slice(0, 80),
      commitments: result.commitments.map((commitment) => ({ title: commitment.title, minutesPerWeek: commitment.minutesPerWeek, weeks: commitment.weeks, startWeek: thisWeek })),
    },
    questions: result.questions,
    source: result.source,
    fallback,
  };
}

// ---------------------------------------------------------------- 2. simulate

/** Everything the simulation reads, once per request, each query scoped and bounded. */
async function loadBaseline(userId: string, now: Date): Promise<SimulationBaseline & { timeZone: string; thisWeek: string }> {
  const { timeZone, today, thisWeek } = await clock(userId, now);
  const weekStarts = Array.from({ length: SCENARIO_HORIZON_WEEKS }, (_, index) => shiftLocalDate(thisWeek, index * 7));
  const horizonEnd = shiftLocalDate(thisWeek, SCENARIO_HORIZON_WEEKS * 7);
  const from = new Date(calendarRange(thisWeek, "day", timeZone).from);
  const to = new Date(calendarRange(horizonEnd, "day", timeZone).from);

  const [availability, events, habits, allocations, projects] = await Promise.all([
    getAvailability(userId),
    prisma.calendarEvent.findMany({
      where: { userId, cancelledAt: null, startAt: { lt: to }, endAt: { gt: from } },
      select: { eventType: true, startAt: true, endAt: true, task: { select: { status: true } } },
      orderBy: { startAt: "asc" }, take: MAX_EVENTS,
    }),
    prisma.habit.findMany({ where: { userId, status: "ACTIVE", startTime: { not: null }, endTime: { not: null } }, select: { id: true, frequency: true, weekdays: true, startTime: true, endTime: true, createdAt: true }, take: 100 }),
    prisma.weeklyAllocation.findMany({ where: { userId, weekStart: { gte: new Date(`${thisWeek}T00:00:00.000Z`), lt: new Date(`${horizonEnd}T00:00:00.000Z`) } }, select: { weekStart: true, projectId: true, minutes: true } }),
    plannableProjects(userId, today),
  ]);
  const projectIds = projects.map(({ id }) => id);
  const [projectGoals, tasks] = projectIds.length ? await Promise.all([
    prisma.lifeProject.findMany({ where: { userId, id: { in: projectIds } }, select: { id: true, goal: { select: { id: true, title: true } } } }),
    prisma.task.findMany({ where: { userId, projectId: { in: projectIds }, status: { not: "COMPLETED" } }, select: { title: true, projectId: true, priority: true, dueDate: true }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { id: "asc" }], take: MAX_TASKS }),
  ]) : [[], []];

  const interval = (start: Date | string, end: Date | string): Interval => ({ start: new Date(start).getTime(), end: new Date(end).getTime() });
  const fixed = events.filter((event) => event.eventType !== "TASK_SESSION").map((event) => interval(event.startAt, event.endAt));
  const sessions = events.filter((event) => event.eventType === "TASK_SESSION" && event.task?.status !== "COMPLETED").map((event) => interval(event.startAt, event.endAt));
  const habitIntervals = habitBlocksFor(habits, thisWeek, shiftLocalDate(horizonEnd, -1), timeZone).map((block) => interval(block.startAt, block.endAt));
  const allocatedByWeek = new Map<string, number>();
  const byProject = new Map<string, Record<string, number>>();
  for (const row of allocations) {
    const week = row.weekStart.toISOString().slice(0, 10);
    allocatedByWeek.set(week, (allocatedByWeek.get(week) ?? 0) + row.minutes);
    byProject.set(row.projectId, { ...(byProject.get(row.projectId) ?? {}), [week]: row.minutes });
  }
  const nowMs = now.getTime();
  const weeks = weekStarts.map((weekStart) => {
    const range = { from: calendarRange(weekStart, "day", timeZone).from, to: calendarRange(shiftLocalDate(weekStart, 7), "day", timeZone).from };
    const windows = availability.configured ? expandAvailabilityIntervals(availability.windows, range) : [];
    const inWeek = (list: Interval[]) => list.filter((item) => item.start < Date.parse(range.to) && item.end > Date.parse(range.from));
    return weekBaseline({ weekStart, now: nowMs, availability: windows, fixed: inWeek(fixed), sessions: inWeek(sessions), habits: inWeek(habitIntervals), allocatedMinutes: allocatedByWeek.get(weekStart) ?? 0 });
  });
  const goals = new Map(projectGoals.map((row) => [row.id, row.goal]));
  return {
    today, timeZone, thisWeek, capacityConfigured: availability.configured, weeks,
    projects: projects.map((project): ProjectBaseline => ({
      id: project.id, name: project.name, priority: project.priority, targetDate: project.targetDate,
      goal: goals.get(project.id) ?? null,
      remainingMinutes: project.estimatedMinutes !== null ? Math.max(0, project.estimatedMinutes - project.doneMinutes) : project.openTaskMinutes,
      weeklyMinutes: byProject.get(project.id) ?? {},
    })),
    tasks: tasks.flatMap((task) => (task.projectId ? [{ title: task.title, projectId: task.projectId, priority: task.priority, dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null }] : [])),
  };
}

export type ScenarioRun = Awaited<ReturnType<typeof simulateScenarios>>;

export async function simulateScenarios(userId: string, scenarios: ScenarioInput[], now = new Date()) {
  const baseline = await loadBaseline(userId, now);
  for (const scenario of scenarios) {
    if (scenario.commitments.some((commitment) => commitment.startWeek < baseline.thisWeek)) {
      throw new DomainError(400, "START_IN_PAST", "A commitment cannot start before this week.");
    }
  }
  const results = scenarios.map((scenario) => simulateScenario(scenario, baseline));
  return {
    horizon: { from: baseline.thisWeek, weeks: baseline.weeks.length, capacityConfigured: baseline.capacityConfigured },
    results: results.map((result, index) => ({
      ...result,
      explainPrompt: scenarioSummaryForMichael(result),
      // The approval covers exactly this scenario; converting it needs the user's explicit confirmation.
      approval: (({ token, expiresAt }) => ({ token, expiresAt }))(issueApprovalToken({ purpose: "scenario-commit", userId, payload: scenarios[index] })),
    })),
    comparison: compareScenarios(results),
  };
}

// ---------------------------------------------------------------- 3. commit

const parseScenario = (payload: unknown): Scenario | null => {
  const parsed = scenarioSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};

/** The weeks a commitment's allocation covers: its own weeks, never before this week. */
function allocationWeeks(startWeek: string, weeks: number, thisWeek: string) {
  return Array.from({ length: weeks }, (_, index) => shiftLocalDate(startWeek, index * 7)).filter((week) => week >= thisWeek);
}

export async function commitScenario(userId: string, token: string, now = new Date()) {
  const approval = verifyApprovalToken(token, { purpose: "scenario-commit", userId, now: now.getTime() }, parseScenario);
  if (!approval) throw new DomainError(409, "APPROVAL_INVALID", "This simulation expired or was changed. Run it again before making it your plan.");
  const scenario = approval.payload;
  const { thisWeek } = await clock(userId, now);
  if (scenario.commitments.every((commitment) => shiftLocalDate(commitment.startWeek, commitment.weeks * 7) <= thisWeek)) {
    throw new DomainError(409, "SCENARIO_ENDED", "Every week of this scenario has passed. Run it again for the weeks ahead.");
  }
  return runOnce({
    userId, key: approvalIdempotencyKey(approval.nonce), operation: "POST /api/scenarios/commit", hash: requestHash(scenario),
    run: async () => {
      const created = await serializableTransaction(async (tx) => {
        const projects: Array<{ id: string; name: string; weeks: number }> = [];
        for (const commitment of scenario.commitments) {
          const lastDay = shiftLocalDate(commitment.startWeek, commitment.weeks * 7 - 1);
          const id = await createProjectWithin(tx, userId, {
            name: commitment.title, status: "ACTIVE", priority: "MEDIUM",
            startDate: commitment.startWeek, targetDate: lastDay,
            estimatedMinutes: commitment.minutesPerWeek * commitment.weeks,
            description: `Started from the what-if “${scenario.label}”: ${commitment.minutesPerWeek} minutes a week for ${commitment.weeks} weeks.`.slice(0, 5_000),
          });
          const weeks = allocationWeeks(commitment.startWeek, commitment.weeks, thisWeek);
          if (weeks.length) {
            await tx.weeklyAllocation.createMany({ data: weeks.map((week) => ({ userId, projectId: id, weekStart: new Date(`${week}T00:00:00.000Z`), minutes: commitment.minutesPerWeek })) });
          }
          projects.push({ id, name: commitment.title, weeks: weeks.length });
        }
        return projects;
      });
      try { await invalidateCacheTags(lifestyleInvalidationTags.taskMutation(userId)); }
      catch { console.error("[scenarios] Plan saved, but cache invalidation failed."); }
      return privateJson({ committed: { projects: created } }, { status: 201 });
    },
  });
}
