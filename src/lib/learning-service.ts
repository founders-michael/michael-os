import "server-only";

import { prisma } from "@/lib/prisma";
import { localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { effectiveTimeZone } from "@/lib/time-zone";
import { weekStartOf } from "@/lib/allocation-model";
import { getWeeklyReviewSummary } from "@/lib/daily-review-service";
import { listHabits } from "@/lib/habit-service";
import { listGoals } from "@/lib/goal-service";
import { getGoalForecasts } from "@/lib/goal-forecast-service";
import { getPreferenceProposals, type ProposalView } from "@/lib/outcome-service";
import { TaskIntelligenceUnavailableError } from "@/lib/intelligence-client";
import { PROPOSAL_FRESHNESS_DAYS } from "@/lib/preference-proposals";
import { buildObservations, describeDecision, LEARNING_HABIT_DAYS, LEARNING_HISTORY_DAYS, LEARNING_PLAN_DAYS } from "@/lib/learning-model";

/**
 * What Michael has learned (PR 3, E8): observations (measured counts, read through the services that own each
 * figure), proposals (inferences from the engine's published rules, each with evidence and confidence; null
 * when the engine cannot be reached — observations still show), and the user's past decisions. Read-only: a
 * proposal is applied only through POST /api/feedback/proposals, and nothing here writes an outcome.
 */
const DAY_MS = 86_400_000;

export async function getLearningSummary(userId: string, now = new Date()) {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { timeZone: true } });
  const timeZone = effectiveTimeZone(profile?.timeZone);
  const today = localDateAt(timeZone, now);
  // The last four full weeks, Monday to Sunday.
  const planFrom = shiftLocalDate(weekStartOf(today), -LEARNING_PLAN_DAYS);
  const planTo = shiftLocalDate(weekStartOf(today), -1);
  const focusFrom = shiftLocalDate(today, -(LEARNING_PLAN_DAYS - 1));
  const focusStart = new Date(now.getTime() - LEARNING_PLAN_DAYS * DAY_MS);

  const [plan, focus, { habits }, goals, decisions, proposals] = await Promise.all([
    getWeeklyReviewSummary(userId, timeZone, planFrom, LEARNING_PLAN_DAYS),
    // [userId, startedAt]: finished and stopped sessions only.
    prisma.focusSession.aggregate({ where: { userId, startedAt: { gte: focusStart }, status: { in: ["COMPLETED", "ABANDONED"] } }, _count: { _all: true }, _sum: { focusedSeconds: true } }),
    listHabits(userId, timeZone, { status: "ACTIVE" }),
    listGoals(userId, { status: "ACTIVE", sort: "targetDate", limit: 20 }),
    // [userId, kind, recordedAt]
    prisma.outcomeEvent.findMany({
      where: { userId, kind: { in: ["PROPOSAL_ACCEPTED", "PROPOSAL_DISMISSED"] }, recordedAt: { gte: new Date(now.getTime() - LEARNING_HISTORY_DAYS * DAY_MS) } },
      select: { subject: true, kind: true, recordedAt: true }, orderBy: { recordedAt: "desc" }, take: 20,
    }),
    getPreferenceProposals(userId, now).catch((error: unknown) => {
      if (error instanceof TaskIntelligenceUnavailableError) return null;
      throw error;
    }),
  ]);
  const forecasts = await getGoalForecasts(userId, goals.goals.map(({ id }) => id), { now });
  const statuses = [...forecasts.values()].map(({ status }) => status);

  const observations = buildObservations({
    plan: { from: planFrom, to: planTo, planned: plan.planned, completed: plan.completed, rescheduled: plan.rescheduled },
    focus: { from: focusFrom, to: today, sessions: focus._count._all, focusedMinutes: Math.round((focus._sum.focusedSeconds ?? 0) / 60) },
    habits: {
      from: shiftLocalDate(today, -(LEARNING_HABIT_DAYS - 1)), to: today, count: habits.length,
      scheduled: habits.reduce((sum, habit) => sum + habit.eligibleDays, 0), done: habits.reduce((sum, habit) => sum + habit.completedDays, 0),
    },
    goals: {
      total: statuses.length,
      onTrack: statuses.filter((status) => status === "on_track").length,
      behind: statuses.filter((status) => status === "behind" || status === "target_passed").length,
      insufficient: statuses.filter((status) => status === "insufficient_data").length,
      other: statuses.filter((status) => status === "done" || status === "no_target").length,
    },
  });
  const habitTitles = new Map(habits.map(({ id, title }) => [id, title]));
  return {
    observations,
    proposals: proposals?.proposals ?? null as ProposalView[] | null,
    modelVersion: proposals?.modelVersion || null,
    freshnessDays: PROPOSAL_FRESHNESS_DAYS,
    history: decisions.map((row) => describeDecision({ subject: row.subject, kind: row.kind as "PROPOSAL_ACCEPTED" | "PROPOSAL_DISMISSED", on: localDateAt(timeZone, row.recordedAt) }, habitTitles)),
  };
}
