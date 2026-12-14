import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getNotificationSwitches } from "@/lib/notification-switches";
import { sends } from "@/lib/notification-types";
import { DomainError } from "@/lib/domain-error";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { calendarRange, localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { effectiveTimeZone } from "@/lib/time-zone";
import { getDailyReviewData, getWeeklyReviewSummary } from "@/lib/daily-review-service";
import { getTaskSummary } from "@/lib/task-service";
import { listGoals } from "@/lib/goal-service";
import { listHabits } from "@/lib/habit-service";
import { isHabitScheduled } from "@/lib/habit-stats";
import { listProjects } from "@/lib/life-project-service";
import { getPersonalTaskPriorities } from "@/lib/task-intelligence-service";
import { priorityWhy } from "@/lib/task-priority-format";
import { TaskIntelligenceUnavailableError } from "@/lib/intelligence-client";
import { claim, setNextTimes, STALE_AFTER_MS } from "@/lib/digest-service";
import { buildCheckIn, type CheckIn } from "@/lib/accountability-model";
import {
  checkInAt, checkInDedupeKey, checkInRange, DEFAULT_CHECK_IN_SCHEDULE, nextCheckIn, pauseProblem,
  type CheckInPeriod, type CheckInSchedule, type CheckInSettings,
} from "@/lib/check-in-schedule";

/**
 * Accountability check-ins (PR 3, Feature E). Settings live on `DigestSchedule` (when) and
 * `NotificationPreference.inAppCheckIns` (whether the bell shows them); the reminder job claims due check-ins
 * exactly as it claims digests (`claim`, `FOR UPDATE SKIP LOCKED`) and writes one in-app notification per check-in
 * with a dedupe key, so no rerun sends one twice. The check-in itself is computed when the user opens it, from
 * the Daily and Weekly Review and the services that own each figure — never stored, never written by a model.
 */
const BATCH_SELECT = {
  userId: true, checkInMode: true, checkInDailyTime: true, checkInWeekday: true, checkInWeeklyTime: true, checkInsPausedUntil: true,
} as const;
type ScheduleRow = Prisma.DigestScheduleGetPayload<{ select: typeof BATCH_SELECT }>;

function scheduleOf(row: ScheduleRow | null): CheckInSchedule {
  if (!row) return DEFAULT_CHECK_IN_SCHEDULE;
  return { mode: row.checkInMode, dailyTime: row.checkInDailyTime, weekday: row.checkInWeekday, weeklyTime: row.checkInWeeklyTime, pausedUntil: row.checkInsPausedUntil?.toISOString().slice(0, 10) ?? null };
}

async function userZone(userId: string) {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { timeZone: true } });
  return effectiveTimeZone(profile?.timeZone);
}

// ---------------------------------------------------------------- settings

export async function getCheckInSettings(userId: string, now = new Date()) {
  const [row, preference, timeZone] = await Promise.all([
    prisma.digestSchedule.findUnique({ where: { userId }, select: { ...BATCH_SELECT, nextCheckInAt: true } }),
    prisma.notificationPreference.findUnique({ where: { userId }, select: { inAppCheckIns: true } }),
    userZone(userId),
  ]);
  const schedule = scheduleOf(row);
  const next = nextCheckIn(schedule, timeZone, now);
  return {
    settings: { ...schedule, inApp: preference?.inAppCheckIns ?? true } satisfies CheckInSettings,
    next: next ? { at: next.at.toISOString(), period: next.period, day: next.day } : null,
    timeZone,
  };
}

export async function setCheckInSettings(userId: string, input: CheckInSettings, now = new Date()) {
  const timeZone = await userZone(userId);
  const problem = pauseProblem(input.pausedUntil, localDateAt(timeZone, now));
  if (problem) throw new DomainError(400, "INVALID_PAUSE", problem);
  const { inApp, ...schedule } = input;
  const data = {
    checkInMode: schedule.mode, checkInDailyTime: schedule.dailyTime, checkInWeekday: schedule.weekday, checkInWeeklyTime: schedule.weeklyTime,
    checkInsPausedUntil: schedule.pausedUntil ? new Date(`${schedule.pausedUntil}T00:00:00.000Z`) : null,
    nextCheckInAt: nextCheckIn(schedule, timeZone, now)?.at ?? null,
  };
  await serializableTransaction(async (tx) => {
    await tx.digestSchedule.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    await tx.notificationPreference.upsert({ where: { userId }, create: { userId, inAppCheckIns: inApp }, update: { inAppCheckIns: inApp } });
  });
  return getCheckInSettings(userId, now);
}

// ---------------------------------------------------------------- the check-in

/** Distinct tasks completed in [from, to) — one indexed read ([userId, changedAt]); counts entities, not rows. */
async function completedTasks(userId: string, from: Date, to: Date) {
  const rows = await prisma.taskStatusHistory.findMany({ where: { userId, status: "COMPLETED", changedAt: { gte: from, lt: to } }, select: { taskId: true }, distinct: ["taskId"], take: 5_000 });
  return rows.length;
}

async function nextSuggestions(userId: string, timeZone: string) {
  try {
    const ranking = await getPersonalTaskPriorities(userId, timeZone, { page: 1, limit: 10 });
    return ranking.tasks.filter((item) => item.actionable).slice(0, 3).map((item) => ({ title: item.task.title, reason: priorityWhy(item) }));
  } catch (error) {
    if (error instanceof TaskIntelligenceUnavailableError) return null;
    throw error;
  }
}

/** The check-in for `day` (daily) or the seven days ending on `day` (weekly), as of now. */
export async function getCheckIn(userId: string, period: CheckInPeriod, day: string, now = new Date()): Promise<CheckIn> {
  const timeZone = await userZone(userId);
  const today = localDateAt(timeZone, now);
  if (day > today) throw new DomainError(400, "FUTURE_CHECK_IN", "A check-in looks back; choose today or an earlier day.");
  const { from, to } = checkInRange(period, day);
  const start = new Date(calendarRange(from, "day", timeZone).from);
  const end = new Date(calendarRange(shiftLocalDate(to, 1), "day", timeZone).from);
  const dates = Array.from({ length: period === "daily" ? 1 : 7 }, (_, index) => shiftLocalDate(from, index));

  const [goals, { projects }, habits, summary, focus, next, completedAny] = await Promise.all([
    listGoals(userId, { status: "ACTIVE", sort: "targetDate", limit: 6 }),
    listProjects(userId, { status: "ACTIVE", page: 1, limit: 20 }, today),
    listHabits(userId, timeZone, { status: "ACTIVE" }),
    getTaskSummary(userId, timeZone),
    prisma.focusSession.aggregate({ where: { userId, startedAt: { gte: start, lt: end }, status: { in: ["COMPLETED", "ABANDONED"] } }, _count: { _all: true }, _sum: { focusedSeconds: true } }),
    nextSuggestions(userId, timeZone),
    completedTasks(userId, start, end),
  ]);
  const habitScheduled = habits.habits.reduce((sum, habit) => sum + dates.filter((date) => isHabitScheduled(habit.frequency, habit.weekdays, date)).length, 0);
  const habitDone = habits.habits.reduce((sum, habit) => sum + habit.checkIns.filter((checkIn) => dates.includes(checkIn.localDate)).length, 0);

  let planned: number, completedPlanned: number, rescheduled: number | null, stillOpen: Array<{ title: string; dueDate: string | null }>, reflectionBlockers: string | null = null;
  if (period === "daily") {
    const review = await getDailyReviewData(userId, timeZone, day);
    planned = review.overview.planned;
    completedPlanned = review.overview.plannedCompleted;
    rescheduled = null;
    stillOpen = review.missedTasks.filter((entry) => !entry.intentionallySkipped).map(({ task }) => ({ title: task.title, dueDate: task.dueDate }));
    reflectionBlockers = review.reflection?.blockers || null;
  } else {
    const [week, open] = await Promise.all([
      getWeeklyReviewSummary(userId, timeZone, from),
      // [userId, status, dueDate]: open tasks that were due in the week.
      prisma.task.findMany({ where: { userId, status: { in: ["TODO", "IN_PROGRESS"] }, dueDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) } }, select: { title: true, dueDate: true }, orderBy: { dueDate: "asc" }, take: 8 }),
    ]);
    planned = week.planned;
    completedPlanned = week.completed;
    rescheduled = week.rescheduled;
    stillOpen = open.map((task) => ({ title: task.title, dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null }));
  }

  return buildCheckIn({
    period, from, to,
    tasks: { planned, completedPlanned, completedAny: Math.max(completedAny, completedPlanned), stillOpen, rescheduled, overdueNow: summary.overdue },
    reflectionBlockers,
    goals: goals.goals.map(({ title, progress, targetDate }) => ({ title, progress: Math.round(progress), targetDate })),
    projects: projects.map((project) => ({ id: project.id, name: project.name, percent: project.progress.percent, overdue: project.flags.overdue })),
    habits: { scheduled: habitScheduled, completed: Math.min(habitDone, habitScheduled) },
    focus: { sessions: focus._count._all, minutes: Math.round((focus._sum.focusedSeconds ?? 0) / 60) },
    next,
  });
}

// ---------------------------------------------------------------- the job

export type CheckInRun = { healed: number; claimed: number; delivered: number; duplicates: number; skipped: number };

async function heal(now: Date) {
  const rows = await prisma.digestSchedule.findMany({
    where: { checkInMode: { not: "OFF" }, nextCheckInAt: null },
    select: { ...BATCH_SELECT, user: { select: { profile: { select: { timeZone: true } } } } },
    take: 500,
  });
  await setNextTimes("nextCheckInAt", rows.map((row) => ({ userId: row.userId, at: nextCheckIn(scheduleOf(row), effectiveTimeZone(row.user.profile?.timeZone), now)?.at ?? null })));
  return rows.length;
}

/**
 * Claims due check-ins, sets each user's next one, and writes one in-app notification each — with a short,
 * factual body from one batched count — when the user still has LifestyleOS, has check-ins on in the bell, and
 * the send is less than six hours late. A dedupe key per check-in makes a rerun harmless (`skipDuplicates`).
 */
export async function runDueCheckIns(now = new Date()): Promise<CheckInRun> {
  const healed = await heal(now);
  const claimed = await claim("nextCheckInAt", now);
  const run: CheckInRun = { healed, claimed: claimed.length, delivered: 0, duplicates: 0, skipped: 0 };
  if (claimed.length === 0) return run;
  const owners = new Map((await prisma.digestSchedule.findMany({
    where: { userId: { in: claimed.map(({ userId }) => userId) } },
    select: {
      ...BATCH_SELECT,
      user: { select: {
        profile: { select: { timeZone: true } },
        notificationPreference: { select: { inAppCheckIns: true } },
        productPermissionsReceived: { where: { permission: "LIFESTYLE_OS_ACCESS" }, select: { permission: true } },
      } },
    },
  })).map((row) => [row.userId, row]));
  await setNextTimes("nextCheckInAt", claimed.map(({ userId }) => {
    const owner = owners.get(userId);
    return { userId, at: owner ? nextCheckIn(scheduleOf(owner), effectiveTimeZone(owner.user.profile?.timeZone), now)?.at ?? null : null };
  }));

  const paused = !sends(await getNotificationSwitches(), "checkIn", "inApp");
  const due = claimed.flatMap(({ userId, dueAt }) => {
    if (paused) return [];
    const owner = owners.get(userId);
    if (!owner || owner.user.productPermissionsReceived.length === 0 || owner.checkInMode === "OFF") return [];
    if (now.getTime() - dueAt.getTime() > STALE_AFTER_MS || owner.user.notificationPreference?.inAppCheckIns === false) return [];
    const timeZone = effectiveTimeZone(owner.user.profile?.timeZone);
    const { period, day } = checkInAt(scheduleOf(owner), timeZone, dueAt);
    const { from, to } = checkInRange(period, day);
    return [{ userId, period, day, from: calendarRange(from, "day", timeZone).from, to: calendarRange(shiftLocalDate(to, 1), "day", timeZone).from }];
  });
  run.skipped = claimed.length - due.length;
  if (due.length === 0) return run;

  // One statement for the batch: distinct tasks completed in each user's own period ([userId, changedAt]).
  const values = Prisma.join(due.map((item) => Prisma.sql`(${item.userId}, ${item.from}::timestamptz, ${item.to}::timestamptz)`));
  const counts = new Map((await prisma.$queryRaw<Array<{ userId: string; completed: number }>>(Prisma.sql`
    SELECT v."userId", COUNT(DISTINCT h."taskId")::int AS completed
    FROM (VALUES ${values}) AS v("userId", "from", "to")
    LEFT JOIN "TaskStatusHistory" h ON h."userId" = v."userId" AND h."status" = 'COMPLETED' AND h."changedAt" >= v."from" AND h."changedAt" < v."to"
    GROUP BY v."userId"`)).map((row) => [row.userId, row.completed]));

  const data: Prisma.NotificationCreateManyInput[] = due.map((item) => {
    const completed = counts.get(item.userId) ?? 0;
    const span = item.period === "daily" ? "today" : "this week";
    return {
      userId: item.userId, kind: "CHECK_IN",
      title: item.period === "daily" ? "Your evening check-in" : "Your weekly check-in",
      body: completed > 0 ? `${completed} ${completed === 1 ? "task" : "tasks"} completed ${span}. See what moved and what's next.` : `See where things stand ${span}, and what's next.`,
      link: `/check-in?period=${item.period}&date=${item.day}`,
      dedupeKey: checkInDedupeKey(item.period, item.day),
    };
  });
  run.delivered = (await prisma.notification.createMany({ data, skipDuplicates: true })).count;
  run.duplicates = data.length - run.delivered;
  return run;
}
