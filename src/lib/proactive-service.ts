import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getNotificationSwitches } from "@/lib/notification-switches";
import { sends } from "@/lib/notification-types";
import { getProductConfig } from "@/lib/product-config";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { calendarRange, dateTimeInZone, localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { effectiveTimeZone } from "@/lib/time-zone";
import { availableMinutesByDate, weekStartOf, type AvailabilityWindowInput } from "@/lib/allocation-model";
import { calculateHabitStats, isHabitScheduled } from "@/lib/habit-stats";
import { forecastGoalsForOwners } from "@/lib/goal-forecast-service";
import { ownersTable, rowsPerOwner } from "@/lib/per-owner-rows";
import { claim, setNextTimes, STALE_AFTER_MS } from "@/lib/digest-service";
import {
  DEFAULT_ALERT_SETTINGS, evaluateProactive, inQuietHours, knownTriggers, MILESTONE_LOOKAHEAD_DAYS, nextAlertAt, selectAlerts,
  type AlertSettings, type ProactiveAlert, type ProactiveInput, type SleepHours,
} from "@/lib/proactive-model";

/**
 * Proactive alerts (PR 3, Feature H). Settings live on `DigestSchedule` (on/off, time, muted triggers) and
 * `NotificationPreference.inAppAlerts`; sleep hours come from the profile. The reminder job claims due users
 * exactly as it claims digests (`claim`, `FOR UPDATE SKIP LOCKED`), loads every user's records in one fixed set of
 * queries for the whole batch (rule 9.1), evaluates proactive-model.ts and writes in-app notifications with a
 * dedupe key (`skipDuplicates`), so no rerun sends an alert twice. The settings screen shows the same evaluation
 * for the user alone. Nothing here calls a model, and nothing is written except the notification.
 */
const HABIT_HISTORY_DAYS = 60;
const PER_USER = { goals: 20, milestones: 30, tasks: 200, overdue: 20, events: 120, habits: 50 } as const;

type Owner = { userId: string; timeZone: string };

async function profileOf(userId: string) {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { timeZone: true, bedtime: true, wakeUpTime: true } });
  return { timeZone: effectiveTimeZone(profile?.timeZone), sleep: { bedtime: profile?.bedtime ?? "22:30", wakeUpTime: profile?.wakeUpTime ?? "07:00" } satisfies SleepHours };
}

// ---------------------------------------------------------------- settings

export async function getAlertSettings(userId: string, now = new Date()) {
  const [row, preference, { timeZone, sleep }] = await Promise.all([
    prisma.digestSchedule.findUnique({ where: { userId }, select: { alertsEnabled: true, alertsTime: true, alertsMuted: true } }),
    prisma.notificationPreference.findUnique({ where: { userId }, select: { inAppAlerts: true } }),
    profileOf(userId),
  ]);
  const settings: AlertSettings = row
    ? { enabled: row.alertsEnabled, time: row.alertsTime, muted: knownTriggers(row.alertsMuted), inApp: preference?.inAppAlerts ?? true }
    : { ...DEFAULT_ALERT_SETTINGS, inApp: preference?.inAppAlerts ?? true };
  const next = settings.enabled && settings.inApp ? nextAlertAt(settings, sleep, timeZone, now) : null;
  return { settings, sleep, timeZone, next: next?.toISOString() ?? null };
}

export async function setAlertSettings(userId: string, input: AlertSettings, now = new Date()) {
  const { timeZone, sleep } = await profileOf(userId);
  const data = { alertsEnabled: input.enabled, alertsTime: input.time, alertsMuted: input.muted, nextAlertsAt: nextAlertAt(input, sleep, timeZone, now) };
  await serializableTransaction(async (tx) => {
    await tx.digestSchedule.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    await tx.notificationPreference.upsert({ where: { userId }, create: { userId, inAppAlerts: input.inApp }, update: { inAppAlerts: input.inApp } });
  });
  return getAlertSettings(userId, now);
}

// ---------------------------------------------------------------- the records, for a batch of users

/**
 * Every user's ProactiveInput in a fixed number of queries, whatever the number of users. Each read joins the
 * batch's owners (a VALUES list carrying each user's own dates, so every user's rows are read on their own clock)
 * on the leading `userId` column of the index it uses, and is capped per user (`rowsPerOwner`): one user with many
 * rows can never crowd another user's rows out of the batch. Each user's input is assembled only from rows
 * carrying that user's id.
 */
export async function loadProactiveInputs(owners: Owner[], now: Date): Promise<Map<string, ProactiveInput>> {
  const result = new Map<string, ProactiveInput>();
  if (owners.length === 0) return result;
  const userIds = owners.map(({ userId }) => userId);
  const clocks = new Map(owners.map(({ userId, timeZone }) => {
    const today = localDateAt(timeZone, now);
    const weekStart = weekStartOf(today);
    const tomorrow = shiftLocalDate(today, 1);
    const weekEnd = shiftLocalDate(weekStart, 6);
    return [userId, {
      // Tasks are read to Sunday, or to tomorrow when today is Sunday, so tomorrow's plan is checked every day.
      timeZone, today, tomorrow, weekStart, weekEnd, tasksTo: tomorrow > weekEnd ? tomorrow : weekEnd,
      clock: dateTimeInZone(now.toISOString(), timeZone).slice(-5),
      tomorrowFrom: new Date(calendarRange(tomorrow, "day", timeZone).from),
      tomorrowTo: new Date(calendarRange(tomorrow, "day", timeZone).to),
    }];
  }));
  const o = ownersTable([...clocks.entries()].map(([userId, c]) => Prisma.sql`(
    ${userId}, ${c.today}::date, ${c.tasksTo}::date, ${shiftLocalDate(c.today, MILESTONE_LOOKAHEAD_DAYS)}::date,
    ${c.tomorrowTo.toISOString()}::timestamptz, ${shiftLocalDate(c.today, -HABIT_HISTORY_DAYS)}::date
  )`), ["userId", "today", "tasksTo", "milestonesTo", "tomorrowTo", "historyFrom"]);

  const [goals, milestones, tasksThisWeek, overdueHigh, events, windows, habits] = await Promise.all([
    // [userId, targetDate]: active goals with a target, nearest first.
    rowsPerOwner<{ id: string; userId: string; title: string; targetDate: Date }>({
      select: Prisma.sql`t."id", t."userId", t."title", t."targetDate"`,
      from: Prisma.sql`"Goal" t JOIN ${o} ON o."userId" = t."userId"`,
      where: Prisma.sql`t."status" = 'ACTIVE' AND t."targetDate" IS NOT NULL`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."targetDate", t."id"`, limit: PER_USER.goals,
    }),
    // Pending milestones of the users' active goals and open projects ([goalId, status] / [projectId, status]); a
    // milestone has exactly one owner (CHECK), so the two branches never repeat a row.
    rowsPerOwner<{ id: string; title: string; targetDate: Date; userId: string; ownerKind: "goal" | "project"; ownerId: string; ownerName: string }>({
      select: Prisma.sql`m.*`,
      from: Prisma.sql`(
        SELECT t."id", t."title", t."targetDate", g."userId", 'goal' AS "ownerKind", g."id" AS "ownerId", g."title" AS "ownerName"
        FROM "Goal" g JOIN ${o} ON o."userId" = g."userId" JOIN "GoalMilestone" t ON t."goalId" = g."id"
        WHERE g."status" = 'ACTIVE' AND t."status" = 'PENDING' AND t."targetDate" BETWEEN o."today" AND o."milestonesTo"
        UNION ALL
        SELECT t."id", t."title", t."targetDate", p."userId", 'project' AS "ownerKind", p."id" AS "ownerId", p."name" AS "ownerName"
        FROM "LifeProject" p JOIN ${o} ON o."userId" = p."userId" JOIN "GoalMilestone" t ON t."projectId" = p."id"
        WHERE p."status" <> 'ARCHIVED' AND t."status" = 'PENDING' AND t."targetDate" BETWEEN o."today" AND o."milestonesTo"
      ) m`,
      where: Prisma.sql`TRUE`,
      owner: Prisma.sql`m."userId"`, orderBy: Prisma.sql`m."targetDate", m."id"`, limit: PER_USER.milestones,
    }),
    // [userId, status, dueDate]: open tasks due from the user's today to their Sunday (or tomorrow, on a Sunday).
    rowsPerOwner<{ id: string; userId: string; title: string; dueDate: Date; remainingDurationMinutes: number | null; estimatedDurationMinutes: number | null }>({
      select: Prisma.sql`t."id", t."userId", t."title", t."dueDate", t."remainingDurationMinutes", t."estimatedDurationMinutes"`,
      from: Prisma.sql`"Task" t JOIN ${o} ON o."userId" = t."userId"`,
      where: Prisma.sql`t."status" IN ('TODO', 'IN_PROGRESS') AND t."dueDate" BETWEEN o."today" AND o."tasksTo"`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."dueDate", t."id"`, limit: PER_USER.tasks,
    }),
    // Open HIGH-priority tasks due before the user's today, oldest first.
    rowsPerOwner<{ id: string; userId: string; title: string; dueDate: Date }>({
      select: Prisma.sql`t."id", t."userId", t."title", t."dueDate"`,
      from: Prisma.sql`"Task" t JOIN ${o} ON o."userId" = t."userId"`,
      where: Prisma.sql`t."status" IN ('TODO', 'IN_PROGRESS') AND t."priority" = 'HIGH' AND t."dueDate" < o."today"`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."dueDate", t."id"`, limit: PER_USER.overdue,
    }),
    // [userId, startAt, endAt]: entries from now to the end of the user's tomorrow.
    rowsPerOwner<{ id: string; userId: string; taskId: string | null; eventType: "TASK_SESSION" | "COMMITMENT" | "UNAVAILABLE"; title: string; startAt: Date; endAt: Date }>({
      select: Prisma.sql`t."id", t."userId", t."taskId", t."eventType"::text AS "eventType", t."title", t."startAt", t."endAt"`,
      from: Prisma.sql`"CalendarEvent" t JOIN ${o} ON o."userId" = t."userId"`,
      where: Prisma.sql`t."cancelledAt" IS NULL AND t."startAt" < o."tomorrowTo" AND t."endAt" > ${now.toISOString()}::timestamptz`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."startAt", t."id"`, limit: PER_USER.events,
    }),
    prisma.availabilityWindow.findMany({ where: { userId: { in: userIds }, active: true }, select: { userId: true, weekday: true, startTime: true, endTime: true, active: true } }),
    // [userId, status]; each habit's check-ins of the user's last 60 days ([habitId, localDate]), enough for a streak of three.
    rowsPerOwner<{ id: string; userId: string; title: string; frequency: "DAILY" | "SELECTED_DAYS"; weekdays: number[]; createdAt: Date; checkInDates: Date[] }>({
      select: Prisma.sql`t."id", t."userId", t."title", t."frequency"::text AS "frequency", t."weekdays", t."createdAt",
        ARRAY(SELECT c."localDate" FROM "HabitCheckIn" c WHERE c."habitId" = t."id" AND c."localDate" >= o."historyFrom" ORDER BY c."localDate") AS "checkInDates"`,
      from: Prisma.sql`"Habit" t JOIN ${o} ON o."userId" = t."userId"`,
      where: Prisma.sql`t."status" = 'ACTIVE'`,
      owner: Prisma.sql`t."userId"`, orderBy: Prisma.sql`t."createdAt", t."id"`, limit: PER_USER.habits,
    }),
  ]);
  const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

  const windowsBy = groupBy(windows, (row) => row.userId);
  const goalsBy = groupBy(goals, (row) => row.userId);
  const forecasts = await forecastGoalsForOwners(owners.map(({ userId, timeZone }) => {
    const own = windowsBy.get(userId) ?? [];
    return { userId, timeZone, goalIds: (goalsBy.get(userId) ?? []).map(({ id }) => id), windows: own.length ? own : null };
  }), { now });

  const tasksBy = groupBy(tasksThisWeek, (row) => row.userId);
  const overdueBy = groupBy(overdueHigh, (row) => row.userId);
  const eventsBy = groupBy(events, (row) => row.userId);
  const habitsBy = groupBy(habits, (row) => row.userId);
  const milestonesBy = groupBy(milestones, (row) => row.userId);
  const dateOf = (value: Date) => value.toISOString().slice(0, 10);

  for (const { userId } of owners) {
    const c = clocks.get(userId)!;
    const own: AvailabilityWindowInput[] = windowsBy.get(userId) ?? [];
    const restOfWeek = Array.from({ length: Math.round((day(c.weekEnd).getTime() - day(c.today).getTime()) / 86_400_000) + 1 }, (_, i) => shiftLocalDate(c.today, i));
    const minutes = own.length ? availableMinutesByDate([...restOfWeek, c.tomorrow], own) : null;
    const ownEvents = eventsBy.get(userId) ?? [];
    const goalForecasts = forecasts.get(userId) ?? new Map();
    result.set(userId, {
      today: c.today, clock: c.clock, weekStart: c.weekStart, weekEnd: c.weekEnd,
      goals: (goalsBy.get(userId) ?? []).flatMap((goal) => {
        const forecast = goalForecasts.get(goal.id);
        if (!forecast || !goal.targetDate) return [];
        return [{ id: goal.id, title: goal.title, targetDate: dateOf(goal.targetDate), forecast: { status: forecast.status, requiredPace: forecast.requiredPace, observedPace: forecast.observedPace, estimatedCompletion: forecast.estimatedCompletion, unit: forecast.progress.unit } }];
      }),
      milestones: (milestonesBy.get(userId) ?? []).map((milestone) => ({
        id: milestone.id, title: milestone.title, targetDate: dateOf(milestone.targetDate),
        owner: { kind: milestone.ownerKind, id: milestone.ownerId, name: milestone.ownerName },
      })),
      tasksThisWeek: (tasksBy.get(userId) ?? []).flatMap((task) => {
        const due = task.dueDate ? dateOf(task.dueDate) : null;
        if (!due || due < c.today || due > c.tasksTo) return [];
        return [{ id: task.id, title: task.title, dueDate: due, remainingMinutes: task.remainingDurationMinutes ?? task.estimatedDurationMinutes ?? null }];
      }),
      overdueHigh: (overdueBy.get(userId) ?? []).flatMap((task) => (task.dueDate && dateOf(task.dueDate) < c.today ? [{ id: task.id, title: task.title, dueDate: dateOf(task.dueDate) }] : [])),
      plannedTaskIds: [...new Set(ownEvents.filter((event) => event.eventType === "TASK_SESSION" && event.taskId && event.startAt < c.tomorrowTo).map((event) => event.taskId!))],
      eventsTomorrow: ownEvents.filter((event) => event.startAt < c.tomorrowTo && event.endAt > c.tomorrowFrom).map((event) => ({
        id: event.id, title: event.title, eventType: event.eventType, startAt: event.startAt.toISOString(), endAt: event.endAt.toISOString(),
        startClock: dateTimeInZone(event.startAt.toISOString(), c.timeZone).slice(-5), endClock: dateTimeInZone(event.endAt.toISOString(), c.timeZone).slice(-5),
      })),
      availableMinutes: minutes ? { tomorrow: minutes.get(c.tomorrow) ?? 0, restOfWeek: restOfWeek.reduce((sum, date) => sum + (minutes.get(date) ?? 0), 0) } : null,
      habits: (habitsBy.get(userId) ?? []).map((habit) => {
        const checkInDates = habit.checkInDates.map(dateOf);
        const stats = calculateHabitStats({ frequency: habit.frequency, weekdays: habit.weekdays, createdLocalDate: localDateAt(c.timeZone, habit.createdAt), today: c.today, checkInDates });
        return { id: habit.id, title: habit.title, scheduledToday: isHabitScheduled(habit.frequency, habit.weekdays, c.today), doneToday: checkInDates.includes(c.today), currentStreak: stats.currentStreak };
      }),
    });
  }
  return result;
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(key(row));
    if (list) list.push(row);
    else map.set(key(row), [row]);
  }
  return map;
}

/** Alerts already sent: today's count (the daily limit) and which of these keys exist (dedupe), in two reads. */
async function sentState(owners: Array<Owner & { dayStart: Date }>, keys: string[]) {
  const userIds = owners.map(({ userId }) => userId);
  const earliest = owners.reduce((min, owner) => (owner.dayStart < min ? owner.dayStart : min), owners[0].dayStart);
  const [today, existing] = await Promise.all([
    prisma.notification.findMany({ where: { userId: { in: userIds }, kind: "PROACTIVE_ALERT", createdAt: { gte: earliest } }, select: { userId: true, createdAt: true }, take: 10 * owners.length }),
    keys.length ? prisma.notification.findMany({ where: { userId: { in: userIds }, dedupeKey: { in: keys } }, select: { userId: true, dedupeKey: true } }) : [],
  ]);
  const dayStart = new Map(owners.map((owner) => [owner.userId, owner.dayStart]));
  const sentToday = new Map<string, number>();
  for (const row of today) if (row.createdAt >= dayStart.get(row.userId)!) sentToday.set(row.userId, (sentToday.get(row.userId) ?? 0) + 1);
  const sentKeys = new Map<string, Set<string>>();
  for (const row of existing) if (row.dedupeKey) sentKeys.set(row.userId, (sentKeys.get(row.userId) ?? new Set()).add(row.dedupeKey));
  return { sentToday, sentKeys };
}

// ---------------------------------------------------------------- the preview (settings screen)

export type AlertPreview = ProactiveAlert & { status: "muted" | "sent" | "would_send" | "over_limit" };

/** What fires on the user's records right now, and what the job would do with each. Writes nothing. */
export async function previewAlerts(userId: string, now = new Date()) {
  const current = await getAlertSettings(userId, now);
  const inputs = await loadProactiveInputs([{ userId, timeZone: current.timeZone }], now);
  const alerts = evaluateProactive(inputs.get(userId)!);
  const dayStart = new Date(calendarRange(localDateAt(current.timeZone, now), "day", current.timeZone).from);
  const { sentToday, sentKeys } = await sentState([{ userId, timeZone: current.timeZone, dayStart }], alerts.map(({ key }) => key));
  const keys = sentKeys.get(userId) ?? new Set<string>();
  const max = (await getProductConfig()).maxAlertsPerDay;
  const { deliver } = selectAlerts(alerts, { muted: current.settings.muted, sentKeys: keys, sentToday: sentToday.get(userId) ?? 0, max });
  const delivering = new Set(deliver.map(({ key }) => key));
  const preview: AlertPreview[] = alerts.map((alert) => ({
    ...alert,
    status: current.settings.muted.includes(alert.trigger) ? "muted" : keys.has(alert.key) ? "sent" : delivering.has(alert.key) ? "would_send" : "over_limit",
  }));
  return { ...current, alerts: preview, sentToday: sentToday.get(userId) ?? 0, maxPerDay: max };
}

// ---------------------------------------------------------------- the job

export type AlertRun = { healed: number; claimed: number; evaluated: number; delivered: number; duplicates: number; skipped: number };

const SCHEDULE_SELECT = {
  userId: true, alertsEnabled: true, alertsTime: true, alertsMuted: true,
  user: { select: {
    profile: { select: { timeZone: true, bedtime: true, wakeUpTime: true } },
    notificationPreference: { select: { inAppAlerts: true } },
    productPermissionsReceived: { where: { permission: "LIFESTYLE_OS_ACCESS" as const }, select: { permission: true } },
  } },
} as const;
type ScheduleRow = Prisma.DigestScheduleGetPayload<{ select: typeof SCHEDULE_SELECT }>;

function rowClock(row: ScheduleRow) {
  const profile = row.user.profile;
  return { timeZone: effectiveTimeZone(profile?.timeZone), sleep: { bedtime: profile?.bedtime ?? "22:30", wakeUpTime: profile?.wakeUpTime ?? "07:00" } };
}
function rowNext(row: ScheduleRow, now: Date) {
  const { timeZone, sleep } = rowClock(row);
  return nextAlertAt({ enabled: row.alertsEnabled, time: row.alertsTime }, sleep, timeZone, now);
}

async function heal(now: Date) {
  const rows = await prisma.digestSchedule.findMany({ where: { alertsEnabled: true, nextAlertsAt: null }, select: SCHEDULE_SELECT, take: 500 });
  await setNextTimes("nextAlertsAt", rows.map((row) => ({ userId: row.userId, at: rowNext(row, now) })));
  return rows.length;
}

/**
 * Claims due evaluations, sets each user's next one, and — for users who still have LifestyleOS, have alerts on
 * in the bell, are not in their sleep hours and whose evaluation is under six hours late — evaluates every
 * trigger on one batched load of their records and writes the selected alerts as notifications.
 */
export async function runDueAlerts(now = new Date()): Promise<AlertRun> {
  const healed = await heal(now);
  const claimed = await claim("nextAlertsAt", now);
  const run: AlertRun = { healed, claimed: claimed.length, evaluated: 0, delivered: 0, duplicates: 0, skipped: 0 };
  if (claimed.length === 0) return run;
  const rows = new Map((await prisma.digestSchedule.findMany({ where: { userId: { in: claimed.map(({ userId }) => userId) } }, select: SCHEDULE_SELECT })).map((row) => [row.userId, row]));
  await setNextTimes("nextAlertsAt", claimed.map(({ userId }) => {
    const row = rows.get(userId);
    return { userId, at: row ? rowNext(row, now) : null };
  }));

  const paused = !sends(await getNotificationSwitches(), "proactiveAlert", "inApp");
  const due = claimed.flatMap(({ userId, dueAt }) => {
    if (paused) return [];
    const row = rows.get(userId);
    if (!row || !row.alertsEnabled || row.user.productPermissionsReceived.length === 0) return [];
    if (now.getTime() - dueAt.getTime() > STALE_AFTER_MS || row.user.notificationPreference?.inAppAlerts === false) return [];
    const { timeZone, sleep } = rowClock(row);
    if (inQuietHours(dateTimeInZone(now.toISOString(), timeZone).slice(-5), sleep)) return [];
    return [{ userId, timeZone, muted: knownTriggers(row.alertsMuted), dayStart: new Date(calendarRange(localDateAt(timeZone, now), "day", timeZone).from) }];
  });
  run.skipped = claimed.length - due.length;
  if (due.length === 0) return run;

  const inputs = await loadProactiveInputs(due, now);
  const evaluated = due.map((owner) => ({ owner, alerts: evaluateProactive(inputs.get(owner.userId)!) }));
  run.evaluated = evaluated.length;
  const { sentToday, sentKeys } = await sentState(due, [...new Set(evaluated.flatMap(({ alerts }) => alerts.map(({ key }) => key)))]);

  const max = (await getProductConfig()).maxAlertsPerDay;
  const data: Prisma.NotificationCreateManyInput[] = evaluated.flatMap(({ owner, alerts }) => selectAlerts(alerts, {
    muted: owner.muted, sentKeys: sentKeys.get(owner.userId) ?? new Set(), sentToday: sentToday.get(owner.userId) ?? 0, max,
  }).deliver.map((alert) => ({
    userId: owner.userId, kind: "PROACTIVE_ALERT" as const,
    title: alert.title.slice(0, 200), body: alert.body.slice(0, 500), link: alert.action.href, dedupeKey: alert.key,
  })));
  if (data.length === 0) return run;
  run.delivered = (await prisma.notification.createMany({ data, skipDuplicates: true })).count;
  run.duplicates = data.length - run.delivered;
  return run;
}
