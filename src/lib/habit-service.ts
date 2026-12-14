import "server-only";

import { Prisma } from "@/generated/prisma/client";
import type { HabitFrequency, HabitStatus } from "@/generated/prisma/client";
import { assertPlanRoom } from "@/lib/plan-service";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { localDateAt } from "@/lib/task-service";
import { isoWeekday } from "@/lib/calendar-date";
import { calculateHabitStats, isHabitScheduled, shiftLocalDate } from "@/lib/habit-stats";
import { HABIT_LIST_LIMIT_MAX, type CheckInCreateInput, type HabitCreateInput, type HabitListOptions, type HabitUpdateInput } from "@/lib/habit-validation";
import { getCached, invalidateCacheTags } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags, lifestyleInvalidationTags } from "@/lib/resource-cache";

async function invalidateHabitCache(userId: string, habitId?: string) {
  await invalidateCacheTags(lifestyleInvalidationTags.habitMutation(userId, habitId));
}

const habitInclude = { checkIns: { orderBy: { localDate: "desc" as const } } };
type HabitWithCheckIns = Prisma.HabitGetPayload<{ include: typeof habitInclude }>;
export type HabitDto = {
  id: string; title: string; description: string | null; frequency: HabitFrequency; weekdays: number[]; status: HabitStatus;
  /** Local HH:mm in the profile time zone, or null for an any-time habit. */
  startTime: string | null; endTime: string | null;
  createdAt: string; updatedAt: string; today: string; todayScheduled: boolean; completedToday: boolean;
  currentStreak: number; bestStreak: number; completionPercentage: number; eligibleDays: number; completedDays: number;
  periodStart: string; periodEnd: string; checkIns: { id: string; localDate: string; completedAt: string }[];
};

function dateOnly(value: string) { return new Date(`${value}T00:00:00.000Z`); }
function dateText(value: Date) { return value.toISOString().slice(0, 10); }

function toDto(habit: HabitWithCheckIns, timeZone: string, now = new Date()): HabitDto {
  const today = localDateAt(timeZone, now);
  const createdLocalDate = localDateAt(timeZone, habit.createdAt);
  const checkInDates = habit.checkIns.map((checkIn) => dateText(checkIn.localDate));
  const stats = calculateHabitStats({ frequency: habit.frequency, weekdays: habit.weekdays, createdLocalDate, today, checkInDates });
  const recentStart = shiftLocalDate(today, -29);
  return {
    id: habit.id, title: habit.title, description: habit.description, frequency: habit.frequency, weekdays: habit.weekdays,
    startTime: habit.startTime, endTime: habit.endTime,
    status: habit.status, createdAt: habit.createdAt.toISOString(), updatedAt: habit.updatedAt.toISOString(), today,
    todayScheduled: isHabitScheduled(habit.frequency, habit.weekdays, today), completedToday: checkInDates.includes(today),
    ...stats,
    checkIns: habit.checkIns.filter((checkIn) => dateText(checkIn.localDate) >= recentStart).map((checkIn) => ({
      id: checkIn.id, localDate: dateText(checkIn.localDate), completedAt: checkIn.completedAt.toISOString(),
    })),
  };
}

/**
 * One page of the user's habits (rule 3). The default page is the largest, so
 * callers that read "the list" still see every habit a person keeps; the read
 * is bounded all the same. `total` and `pages` are additive to the `{ habits }`
 * shape the screens and the apps already read. Each habit still loads its whole
 * check-in history: the all-time best streak is computed from it, and it grows
 * by at most one row a day.
 */
export async function listHabits(userId: string, timeZone: string, options: HabitListOptions = {}) {
  const query = {
    status: options.status,
    page: options.page ?? 1,
    limit: Math.min(options.limit ?? HABIT_LIST_LIMIT_MAX, HABIT_LIST_LIMIT_MAX),
  };
  return getCached({
    namespace: "lifestyle",
    scope: { userId },
    query: { resource: "habits", timeZone, localDate: localDateAt(timeZone), query },
    tags: [resourceCacheTags.lifestyleHabits(userId)],
    ttlSeconds: cacheTtlSeconds.personalLists,
    compute: async () => {
  const where = { userId, ...(query.status ? { status: query.status } : {}) };
  // [userId, status] and [userId, createdAt] indexes.
  const [habits, total] = await Promise.all([
    prisma.habit.findMany({
      where,
      include: habitInclude,
      orderBy: [{ status: "asc" }, { createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.habit.count({ where }),
  ]);
      return { habits: habits.map((habit) => toDto(habit, timeZone)), page: query.page, limit: query.limit, total, pages: Math.max(1, Math.ceil(total / query.limit)) };
    },
  });
}

export async function getHabit(userId: string, habitId: string, timeZone: string) {
  const ownedHabit = await prisma.habit.findFirst({ where: { id: habitId, userId }, select: { id: true } });
  if (!ownedHabit) return null;
  return getCached({
    namespace: "lifestyle",
    scope: { userId },
    query: { resource: "habit-detail", habitId, timeZone, localDate: localDateAt(timeZone) },
    tags: [resourceCacheTags.lifestyleHabits(userId), resourceCacheTags.lifestyleHabit(userId, habitId)],
    ttlSeconds: cacheTtlSeconds.resourceDetails,
    compute: async () => {
      const habit = await prisma.habit.findFirst({ where: { id: habitId, userId }, include: habitInclude });
      return habit ? toDto(habit, timeZone) : null;
    },
  });
}

/** Creates a habit inside the caller's transaction (capture conversion); createHabit wraps it. */
export async function createHabitWithin(tx: Prisma.TransactionClient, userId: string, input: HabitCreateInput) {
  await assertPlanRoom(tx, userId, "habits");
  return tx.habit.create({ data: { userId, title: input.title, description: input.description ?? null, frequency: input.frequency, weekdays: input.weekdays, startTime: input.startTime ?? null, endTime: input.startTime ? input.endTime ?? null : null } });
}

export async function afterHabitCreated(userId: string, habitId: string) {
  await invalidateHabitCache(userId, habitId);
}

export async function createHabit(userId: string, input: HabitCreateInput) {
  const habit = await serializableTransaction((tx) => createHabitWithin(tx, userId, input));
  await invalidateHabitCache(userId, habit.id);
  return habit;
}

export async function updateHabit(userId: string, habitId: string, input: HabitUpdateInput) {
  const habit = await prisma.$transaction(async (tx) => {
    const current = await tx.habit.findFirst({ where: { id: habitId, userId } });
    if (!current) return null;
    const frequency = input.frequency ?? current.frequency;
    const nextWeekdays = input.weekdays ?? current.weekdays;
    if (frequency === "SELECTED_DAYS" && nextWeekdays.length === 0) throw new Error("HABIT_DAYS_REQUIRED");
    if (frequency === "DAILY" && nextWeekdays.length > 0 && input.weekdays !== undefined) throw new Error("DAILY_HABIT_HAS_DAYS");
    const nextStart = input.startTime !== undefined ? input.startTime : current.startTime;
    const nextEnd = input.endTime !== undefined ? input.endTime : current.endTime;
    if (nextEnd && !nextStart) throw new Error("HABIT_END_WITHOUT_START");
    if (nextEnd && nextEnd === nextStart) throw new Error("HABIT_TIMES_EQUAL");
    return tx.habit.update({
      where: { id: habitId },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.frequency !== undefined ? { frequency: input.frequency } : {}),
        ...(input.frequency === "DAILY" ? { weekdays: [] } : input.weekdays !== undefined ? { weekdays: input.weekdays } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
        // Clearing the start clears the end with it.
        ...(input.startTime === null ? { endTime: null } : input.endTime !== undefined ? { endTime: input.endTime } : {}),
      },
    });
  });
  if (habit) await invalidateHabitCache(userId, habitId);
  return habit;
}

export async function deleteHabit(userId: string, habitId: string) {
  const result = await prisma.habit.deleteMany({ where: { id: habitId, userId } });
  if (result.count > 0) await invalidateHabitCache(userId, habitId);
  return result.count > 0;
}

export async function createCheckIn(userId: string, habitId: string, timeZone: string, input: CheckInCreateInput) {
  const today = localDateAt(timeZone);
  const localDate = input.localDate ?? today;
  if (localDate > today) throw new Error("FUTURE_CHECK_IN");
  const habit = await prisma.habit.findFirst({ where: { id: habitId, userId }, select: { id: true, frequency: true, weekdays: true, status: true } });
  if (!habit) return null;
  if (habit.status !== "ACTIVE") throw new Error("HABIT_ARCHIVED");
  if (!isHabitScheduled(habit.frequency, habit.weekdays, localDate)) throw new Error("HABIT_NOT_SCHEDULED");
  const uniqueKey = { habitId_localDate: { habitId, localDate: dateOnly(localDate) } };
  const existing = await prisma.habitCheckIn.findUnique({ where: uniqueKey });
  if (existing) return { checkIn: existing, created: false };
  try {
    const checkIn = await prisma.habitCheckIn.create({ data: { habitId, localDate: dateOnly(localDate) } });
    await invalidateHabitCache(userId, habitId);
    return { checkIn, created: true };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const checkIn = await prisma.habitCheckIn.findUnique({ where: uniqueKey });
      if (checkIn) {
        // Another request may have populated the same local day while this
        // request was racing. Invalidate summaries even though this request
        // did not create the winning row.
        await invalidateHabitCache(userId, habitId);
        return { checkIn, created: false };
      }
    }
    throw error;
  }
}

export async function deleteCheckIn(userId: string, habitId: string, checkInId: string) {
  const owner = await prisma.habit.findFirst({ where: { id: habitId, userId }, select: { id: true } });
  if (!owner) return false;
  const result = await prisma.habitCheckIn.deleteMany({ where: { id: checkInId, habitId } });
  if (result.count > 0) await invalidateHabitCache(userId, habitId);
  return result.count > 0;
}

export async function getHabitDashboardData(userId: string, timeZone: string) {
  return getCached({
    namespace: "lifestyle",
    scope: { userId },
    query: { resource: "habit-dashboard", timeZone, localDate: localDateAt(timeZone) },
    tags: [resourceCacheTags.lifestyleHabits(userId)],
    ttlSeconds: cacheTtlSeconds.personalSummaries,
    compute: async () => {
  const today = localDateAt(timeZone);
  // The day's totals are counted in the database over every active habit ([userId, status]; check-ins by
  // [habitId, localDate]), the same rule as isHabitScheduled, never over the first page the list returns: a user with
  // more habits than a page would otherwise see the day as complete when it is not.
  const scheduledWhere = { userId, status: "ACTIVE" as const, OR: [{ frequency: "DAILY" as const }, { weekdays: { has: isoWeekday(today) } }] };
  const [{ habits, total }, scheduledToday, completedToday] = await Promise.all([
    listHabits(userId, timeZone, { status: "ACTIVE" }),
    prisma.habit.count({ where: scheduledWhere }),
    prisma.habit.count({ where: { ...scheduledWhere, checkIns: { some: { localDate: new Date(`${today}T00:00:00.000Z`) } } } }),
  ]);
  const scheduled = habits.filter((habit) => habit.todayScheduled);
      return {
    today,
    summary: { active: total, scheduledToday, completedToday },
    habits: scheduled.sort((a, b) => a.title.localeCompare(b.title)).slice(0, 4),
      };
    },
  });
}

/**
 * Active habits for a batch of users, each computed on that user's clock: the
 * habit nudge's one read. One query for the whole batch (CLAUDE.md §9.1),
 * through the same DTO the Habits screen uses, so streaks and "done today"
 * match what the user sees.
 */
export async function activeHabitsForUsers(users: Array<{ userId: string; timeZone: string }>, now = new Date()) {
  const zones = new Map(users.map(({ userId, timeZone }) => [userId, timeZone]));
  const rows = users.length === 0 ? [] : await prisma.habit.findMany({
    where: { userId: { in: [...zones.keys()] }, status: "ACTIVE" },
    include: habitInclude,
    orderBy: [{ startTime: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
  });
  const byUser = new Map<string, HabitDto[]>();
  for (const habit of rows) byUser.set(habit.userId, [...(byUser.get(habit.userId) ?? []), toDto(habit, zones.get(habit.userId)!, now)]);
  return byUser;
}
