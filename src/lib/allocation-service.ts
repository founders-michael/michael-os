import "server-only";

/**
 * Multi-horizon planning (PR 2, Feature F): the month's and the week's time per project, and the weekly budgets the
 * daily planner keeps. Suggestions come from allocation-model.ts (deterministic); a row is saved only by the user's
 * own Save. Every query is scoped by userId and bounded; writes are Serializable with a bounded retry (rule 4) and
 * replace a period's rows in two statements, never one query per row (rule 9.1).
 *
 * Uncached (rule 9.3): a plan is read when the Plan screen opens or a schedule is drafted, and its "used" figures
 * move with every calendar write; each read is one or two indexed queries.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { localDateAt, localDayStartIso, shiftLocalDate } from "@/lib/calendar-date";
import { DomainError } from "@/lib/domain-error";
import {
  ALLOCATION_MONTHS_AHEAD, availableMinutesByDate, monthDates, monthStartOf, monthsBetween, proposeMonthlyAllocation,
  plannerTaskBudgets, proposeWeeklyAllocation, weekDates, weekStartOf,
} from "@/lib/allocation-model";
import type { AllocationInput } from "@/lib/allocation-validation";
import { userClock } from "@/lib/life-api";
import { plannableProjects } from "@/lib/life-project-service";
import { serializableTransaction } from "@/lib/serializable-transaction";

export class AllocationError extends DomainError {}

/** How many weeks ahead a week may be planned. */
const WEEKS_AHEAD = 8;
/** Task sessions read to work out time used: far more than a month holds; bounded all the same ([userId, startAt]). */
const SESSION_LIMIT = 2000;
/** The planner takes at most a week of minutes per budget. */
const PLANNER_BUDGET_MAX = 10_080;
/** The planner accepts at most this many budgets in one request (taskBudgets max_length). */
const PLANNER_BUDGET_COUNT_MAX = 100;

const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);
const iso = (value: Date) => value.toISOString().slice(0, 10);

async function activeWindows(userId: string) {
  return prisma.availabilityWindow.findMany({ where: { userId, active: true }, select: { weekday: true, startTime: true, endTime: true, active: true }, take: 50 });
}

/**
 * Minutes of task sessions that count as used for a project between two instants: sessions still ahead and sessions
 * of completed tasks. A session that ended with its task still open slipped, and its time is planned again (Feature E).
 * Planned time only: how long work actually took is not recorded (§8).
 */
async function usedSessions(userId: string, projectIds: string[], from: string, to: string, now: Date) {
  if (!projectIds.length) return [];
  const rows = await prisma.calendarEvent.findMany({
    where: {
      userId, eventType: "TASK_SESSION", cancelledAt: null,
      startAt: { gte: new Date(from), lt: new Date(to) },
      task: { is: { projectId: { in: projectIds } } },
      OR: [{ endAt: { gt: now } }, { task: { is: { status: "COMPLETED" } } }],
    },
    select: { startAt: true, endAt: true, task: { select: { projectId: true } } },
    take: SESSION_LIMIT,
  });
  return rows.map((row) => ({ projectId: row.task!.projectId!, startAt: row.startAt, minutes: Math.round((row.endAt.getTime() - row.startAt.getTime()) / 60_000) }));
}

function sumByProject(sessions: Array<{ projectId: string; minutes: number }>) {
  const totals = new Map<string, number>();
  for (const session of sessions) totals.set(session.projectId, (totals.get(session.projectId) ?? 0) + session.minutes);
  return totals;
}

function assertMonthInRange(monthStart: string, today: string) {
  const current = monthStartOf(today);
  if (monthStart < current || monthsBetween(current, monthStart) > ALLOCATION_MONTHS_AHEAD + 1) {
    throw new AllocationError(400, "MONTH_OUT_OF_RANGE", `Plan this month or one of the next ${ALLOCATION_MONTHS_AHEAD}.`);
  }
}

function assertWeekInRange(weekStart: string, today: string) {
  const current = weekStartOf(today);
  if (weekStart < current || weekStart > shiftLocalDate(current, WEEKS_AHEAD * 7)) {
    throw new AllocationError(400, "WEEK_OUT_OF_RANGE", `Plan this week or one of the next ${WEEKS_AHEAD}.`);
  }
}

export async function getMonthPlan(userId: string, month: string) {
  const { timeZone, today } = await userClock(userId);
  const monthStart = `${month}-01`;
  assertMonthInRange(monthStart, today);
  const [windows, projects, saved] = await Promise.all([
    activeWindows(userId),
    plannableProjects(userId, today),
    prisma.monthlyAllocation.findMany({
      where: { userId, month: dateOnly(monthStart) },
      orderBy: [{ minutes: "desc" }, { projectId: "asc" }],
      take: 50,
      select: { projectId: true, minutes: true, project: { select: { name: true } } },
    }),
  ]);
  // Capacity is the availability left in the month, from today on.
  const dates = monthDates(monthStart).filter((date) => date >= today);
  const capacityMinutes = [...availableMinutesByDate(dates, windows).values()].reduce((sum, minutes) => sum + minutes, 0);
  return {
    month, monthStart, today, timeZone,
    availabilityConfigured: windows.length > 0,
    proposal: proposeMonthlyAllocation({ monthStart, capacityMinutes, projects }),
    saved: saved.length ? saved.map((row) => ({ projectId: row.projectId, name: row.project.name, minutes: row.minutes })) : null,
  };
}

export async function getWeekPlan(userId: string, weekStart: string) {
  const now = new Date();
  const { timeZone, today } = await userClock(userId, now);
  assertWeekInRange(weekStart, today);
  const days = weekDates(weekStart);
  const months = [...new Set(days.map(monthStartOf))];
  const [windows, monthly, saved] = await Promise.all([
    activeWindows(userId),
    prisma.monthlyAllocation.findMany({
      where: { userId, month: { in: months.map(dateOnly) } },
      take: 100,
      select: { month: true, projectId: true, minutes: true, project: { select: { name: true } } },
    }),
    prisma.weeklyAllocation.findMany({
      where: { userId, weekStart: dateOnly(weekStart) },
      orderBy: [{ minutes: "desc" }, { projectId: "asc" }],
      take: 50,
      select: { projectId: true, minutes: true, project: { select: { name: true } } },
    }),
  ]);
  const projectIds = [...new Set([...monthly.map((row) => row.projectId), ...saved.map((row) => row.projectId)])];
  // One read from the first month's start to the week's end: before the week feeds the suggestion, inside it is "used".
  const weekEnd = localDayStartIso(shiftLocalDate(weekStart, 7), timeZone);
  const weekBegin = Date.parse(localDayStartIso(weekStart, timeZone));
  const sessions = await usedSessions(userId, projectIds, localDayStartIso(months[0], timeZone), weekEnd, now);
  const plannedBefore = new Map<string, number>();
  for (const session of sessions.filter((item) => item.startAt.getTime() < weekBegin)) {
    const key = `${monthStartOf(localDateAt(timeZone, session.startAt))}|${session.projectId}`;
    plannedBefore.set(key, (plannedBefore.get(key) ?? 0) + session.minutes);
  }
  const usedThisWeek = sumByProject(sessions.filter((item) => item.startAt.getTime() >= weekBegin));
  return {
    weekStart, today, timeZone,
    monthsWithoutPlan: months.filter((month) => !monthly.some((row) => iso(row.month) === month)),
    proposal: proposeWeeklyAllocation({
      weekStart,
      monthly: monthly.map((row) => ({ monthStart: iso(row.month), projectId: row.projectId, name: row.project.name, minutes: row.minutes })),
      plannedBefore,
      windows,
    }),
    saved: saved.length ? saved.map((row) => ({ projectId: row.projectId, name: row.project.name, minutes: row.minutes, usedMinutes: usedThisWeek.get(row.projectId) ?? 0 })) : null,
  };
}

/** The projects must be the user's own; otherwise nothing is written. */
async function assertOwnProjects(tx: Prisma.TransactionClient, userId: string, allocations: AllocationInput) {
  if (!allocations.length) return;
  const found = await tx.lifeProject.count({ where: { userId, id: { in: allocations.map((row) => row.projectId) } } });
  if (found !== allocations.length) throw new AllocationError(404, "PROJECT_NOT_FOUND", "One of those projects was not found.");
}

/** Replaces the month's allocation with these rows. */
export async function saveMonthPlan(userId: string, month: string, allocations: AllocationInput) {
  const { today } = await userClock(userId);
  const monthStart = `${month}-01`;
  assertMonthInRange(monthStart, today);
  await serializableTransaction(async (tx) => {
    await assertOwnProjects(tx, userId, allocations);
    await tx.monthlyAllocation.deleteMany({ where: { userId, month: dateOnly(monthStart) } });
    if (allocations.length) await tx.monthlyAllocation.createMany({ data: allocations.map((row) => ({ userId, month: dateOnly(monthStart), projectId: row.projectId, minutes: row.minutes })) });
  });
  return getMonthPlan(userId, month);
}

/** Replaces the week's allocation with these rows. */
export async function saveWeekPlan(userId: string, weekStart: string, allocations: AllocationInput) {
  const { today } = await userClock(userId);
  assertWeekInRange(weekStart, today);
  await serializableTransaction(async (tx) => {
    await assertOwnProjects(tx, userId, allocations);
    await tx.weeklyAllocation.deleteMany({ where: { userId, weekStart: dateOnly(weekStart) } });
    if (allocations.length) await tx.weeklyAllocation.createMany({ data: allocations.map((row) => ({ userId, weekStart: dateOnly(weekStart), projectId: row.projectId, minutes: row.minutes })) });
  });
  return getWeekPlan(userId, weekStart);
}

/**
 * The planner's task budgets for a plan from `fromDate` to `toDate` (§10.6, an additive request field): for each project
 * with a saved weekly allocation in a week the plan touches, its tasks may take at most what is left of that week's,
 * held to that week when the plan spans two (plannerTaskBudgets). Projects without one, and tasks in no project, are
 * not limited. Ids are the request's own: `budget-1`, `budget-2`, ...
 */
export async function weeklyTaskBudgets(userId: string, fromDate: string, toDate: string, timeZone: string, tasks: Array<{ id: string; projectId: string | null }>, now: Date) {
  const weekStarts: string[] = [];
  for (let date = fromDate; date <= toDate; date = shiftLocalDate(date, 1)) {
    const week = weekStartOf(date);
    if (!weekStarts.includes(week)) weekStarts.push(week);
  }
  const rows = await prisma.weeklyAllocation.findMany({ where: { userId, weekStart: { in: weekStarts.map(dateOnly) } }, select: { projectId: true, weekStart: true, minutes: true }, take: 200 });
  if (!rows.length) return [];
  const weeks = weekStarts.map((weekStart) => ({ weekStart, from: localDayStartIso(weekStart, timeZone), to: localDayStartIso(shiftLocalDate(weekStart, 7), timeZone) }));
  const projectIds = [...new Set(rows.map((row) => row.projectId))];
  const sessions = await usedSessions(userId, projectIds, weeks[0]!.from, weeks.at(-1)!.to, now);
  return plannerTaskBudgets({
    weeks, sessions, tasks,
    allocations: rows.map((row) => ({ projectId: row.projectId, weekStart: row.weekStart.toISOString().slice(0, 10), minutes: row.minutes })),
    maxMinutes: PLANNER_BUDGET_MAX, maxBudgets: PLANNER_BUDGET_COUNT_MAX,
  });
}

export type MonthPlanDto = Awaited<ReturnType<typeof getMonthPlan>>;
export type WeekPlanDto = Awaited<ReturnType<typeof getWeekPlan>>;
