import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { activityEvents, bucketKey, num, rowsOf, type BucketRow } from "@/lib/admin/metrics-sql";
import type { DateRange } from "@/lib/admin/date-range";
import type { SegmentKey } from "@/lib/admin/engagement-model";

/**
 * The Engagement screen's counts. As in metrics-sql.ts: one query per
 * question, every read bounded by dates on a time-leading index, and only
 * counts leave the database. No title, note or message is selected.
 */

const DAY = 86_400_000;
const ago = (now: Date, days: number) => new Date(now.getTime() - days * DAY);
const IST_DAY = Prisma.sql`date_trunc('day', at AT TIME ZONE 'Asia/Kolkata')`;

/** Every account placed in exactly one group by what it did in the last 60 days. The definitions are SEGMENTS in engagement-model.ts. */
export async function segmentCounts(now = new Date()) {
  const rows = await prisma.$queryRaw<Array<{ segment: SegmentKey; count: bigint }>>(Prisma.sql`
    WITH events AS (${activityEvents(ago(now, 60), now)}),
    person AS (SELECT uid, COUNT(DISTINCT ${IST_DAY}) FILTER (WHERE at >= ${ago(now, 28)}) AS days FROM events GROUP BY uid)
    SELECT CASE
      WHEN u."createdAt" >= ${ago(now, 7)} THEN 'new'
      WHEN p.days >= 16 THEN 'power'
      WHEN p.days >= 4 THEN 'regular'
      WHEN p.days >= 1 THEN 'light'
      WHEN COALESCE(f."onboardingCompleted", false) = false THEN 'neverStarted'
      WHEN p.uid IS NOT NULL THEN 'slipping'
      ELSE 'inactive' END AS segment, COUNT(*) AS count
    FROM "user" u LEFT JOIN person p ON p.uid = u."id" LEFT JOIN "UserProfile" f ON f."userId" = u."id" GROUP BY 1`);
  return new Map(rows.map((row) => [row.segment, num(row.count)]));
}

/** Of accounts active 30–60 days ago, how many did nothing in the last 30. */
export async function monthlyChurn(now = new Date()) {
  const month = ago(now, 30);
  const [row] = await prisma.$queryRaw<Array<{ base: bigint; lost: bigint }>>(Prisma.sql`
    WITH events AS (${activityEvents(ago(now, 60), now)}),
    person AS (SELECT uid, bool_or(at < ${month}) AS before, bool_or(at >= ${month}) AS after FROM events GROUP BY uid)
    SELECT COUNT(*) FILTER (WHERE before) AS base, COUNT(*) FILTER (WHERE before AND NOT after) AS lost FROM person`);
  return { base: num(row?.base), lost: num(row?.lost) };
}

/**
 * From finished setup to coming back, for accounts created in the range. Each
 * step is a subset of the one before it, so the bars can only shrink.
 * "Came back" is any activity seven or more days after signing up.
 */
export async function activationFunnel(range: Pick<DateRange, "from" | "to">) {
  const [row] = await prisma.$queryRaw<Array<Record<"onboarded" | "saved" | "acted" | "returned", bigint>>>(Prisma.sql`
    WITH events AS (${activityEvents(range.from, range.to)}),
    latest AS (SELECT uid, MAX(at) AS last FROM events GROUP BY uid),
    cohort AS (
      SELECT u."id",
        EXISTS (SELECT 1 FROM "Task" t WHERE t."userId" = u."id") OR EXISTS (SELECT 1 FROM "Goal" g WHERE g."userId" = u."id") OR EXISTS (SELECT 1 FROM "Habit" h WHERE h."userId" = u."id") AS saved,
        EXISTS (SELECT 1 FROM "TaskStatusHistory" s WHERE s."userId" = u."id" AND s."status" = 'COMPLETED') OR EXISTS (SELECT 1 FROM "Habit" h JOIN "HabitCheckIn" c ON c."habitId" = h."id" WHERE h."userId" = u."id") AS acted,
        COALESCE(l.last >= u."createdAt" + interval '7 days', false) AS returned
      FROM "user" u JOIN "UserProfile" p ON p."userId" = u."id" AND p."onboardingCompleted" LEFT JOIN latest l ON l.uid = u."id"
      WHERE u."createdAt" >= ${range.from} AND u."createdAt" < ${range.to}
    )
    SELECT COUNT(*) AS onboarded, COUNT(*) FILTER (WHERE saved) AS saved, COUNT(*) FILTER (WHERE saved AND acted) AS acted, COUNT(*) FILTER (WHERE saved AND acted AND returned) AS returned FROM cohort`);
  return { onboarded: num(row?.onboarded), saved: num(row?.saved), acted: num(row?.acted), returned: num(row?.returned) };
}

/** Accounts that used each feature in the range. "Daily planning" is a task given a time on the calendar; "weekly planning" is time set aside for a project. */
export async function featureUse(range: Pick<DateRange, "from" | "to">) {
  const inRange = (column: string) => Prisma.sql`${Prisma.raw(`"${column}"`)} >= ${range.from} AND ${Prisma.raw(`"${column}"`)} < ${range.to}`;
  const [row] = await prisma.$queryRaw<Array<Record<string, bigint>>>(Prisma.sql`
    SELECT
      (SELECT COUNT(DISTINCT "userId") FROM "TaskStatusHistory" WHERE ${inRange("changedAt")}) AS tasks,
      (SELECT COUNT(DISTINCT "userId") FROM "Goal" WHERE ${inRange("updatedAt")}) AS goals,
      (SELECT COUNT(DISTINCT h."userId") FROM "HabitCheckIn" c JOIN "Habit" h ON h."id" = c."habitId" WHERE c."createdAt" >= ${range.from} AND c."createdAt" < ${range.to}) AS habits,
      (SELECT COUNT(DISTINCT "userId") FROM "CalendarEvent" WHERE ${inRange("createdAt")} AND "taskId" IS NULL) AS calendar,
      (SELECT COUNT(DISTINCT "userId") FROM "CalendarEvent" WHERE ${inRange("createdAt")} AND "taskId" IS NOT NULL) AS daily,
      (SELECT COUNT(DISTINCT "userId") FROM (SELECT "userId" FROM "WeeklyAllocation" WHERE ${inRange("updatedAt")} UNION ALL SELECT "userId" FROM "MonthlyAllocation" WHERE ${inRange("updatedAt")}) a) AS weekly,
      (SELECT COUNT(DISTINCT m."userId") FROM "AiConversationMessage" m JOIN "AiConversation" v ON v."id" = m."conversationId" WHERE m."role" = 'USER' AND v."product" = 'LIFESTYLE' AND m."createdAt" >= ${range.from} AND m."createdAt" < ${range.to}) AS michael,
      (SELECT COUNT(DISTINCT "userId") FROM "DailyReview" WHERE ${inRange("updatedAt")}) AS insights`);
  return [
    { key: "tasks", label: "Tasks", hint: "Changed a task's status", users: num(row?.tasks) },
    { key: "goals", label: "Goals", hint: "Created or changed a goal", users: num(row?.goals) },
    { key: "habits", label: "Habits", hint: "Checked in a habit", users: num(row?.habits) },
    { key: "calendar", label: "Calendar", hint: "Added an event", users: num(row?.calendar) },
    { key: "daily", label: "Daily planning", hint: "Gave a task a time", users: num(row?.daily) },
    { key: "weekly", label: "Weekly planning", hint: "Set aside time for a project", users: num(row?.weekly) },
    { key: "michael", label: "Michael AI", hint: "Sent Michael a message", users: num(row?.michael) },
    { key: "insights", label: "Insights", hint: "Wrote a daily review", users: num(row?.insights) },
  ];
}

/**
 * Tasks created and completed per bucket, and the share of completions on or
 * before the due date (on the platform's clock; tasks with no due date are
 * not counted). A task completed twice counts once per bucket.
 */
export async function taskActivity(range: Pick<DateRange, "from" | "to" | "bucket">) {
  const [created, completed, [onTime]] = await Promise.all([
    prisma.$queryRaw<BucketRow[]>(Prisma.sql`SELECT ${bucketKey(range.bucket, Prisma.sql`"createdAt"`)} AS bucket, COUNT(*) AS value FROM "Task" WHERE "createdAt" >= ${range.from} AND "createdAt" < ${range.to} GROUP BY 1 ORDER BY 1`),
    prisma.$queryRaw<BucketRow[]>(Prisma.sql`SELECT ${bucketKey(range.bucket, Prisma.sql`"changedAt"`)} AS bucket, COUNT(DISTINCT "taskId") AS value FROM "TaskStatusHistory" WHERE "status" = 'COMPLETED' AND "changedAt" >= ${range.from} AND "changedAt" < ${range.to} GROUP BY 1 ORDER BY 1`),
    prisma.$queryRaw<Array<{ due: bigint; kept: bigint; people: bigint }>>(Prisma.sql`
      WITH done AS (SELECT "taskId", "userId", MAX("changedAt") AS at FROM "TaskStatusHistory" WHERE "status" = 'COMPLETED' AND "changedAt" >= ${range.from} AND "changedAt" < ${range.to} GROUP BY 1, 2)
      SELECT COUNT(*) AS due, COUNT(*) FILTER (WHERE (d.at AT TIME ZONE 'Asia/Kolkata')::date <= t."dueDate") AS kept, COUNT(DISTINCT d."userId") AS people
      FROM done d JOIN "Task" t ON t."id" = d."taskId" AND t."userId" = d."userId" WHERE t."dueDate" IS NOT NULL`),
  ]);
  return { created: rowsOf(created), completed: rowsOf(completed), onTime: { due: num(onTime?.due), kept: num(onTime?.kept), people: num(onTime?.people) } };
}

/** Habit check-ins by the weekday they were for (the habit's own local date). */
export async function habitWeekdays(range: Pick<DateRange, "from" | "to">) {
  const rows = await prisma.$queryRaw<Array<{ weekday: number; value: bigint }>>(Prisma.sql`
    SELECT EXTRACT(ISODOW FROM "localDate")::int AS weekday, COUNT(*) AS value FROM "HabitCheckIn" WHERE "createdAt" >= ${range.from} AND "createdAt" < ${range.to} GROUP BY 1`);
  return rows.map((row) => ({ weekday: Number(row.weekday), value: num(row.value) }));
}

/**
 * Accounts with no dated activity for `days`, newest silence first: identity
 * and dates only, for an admin who may read users. Suspended accounts and
 * accounts younger than the window are left out.
 */
export async function inactiveAccounts(days: number, page: { skip: number; take: number }, now = new Date()) {
  const rows = await prisma.$queryRaw<Array<{ id: string; name: string | null; email: string; joined: Date; last: Date | null; onboarded: boolean; total: bigint }>>(Prisma.sql`
    WITH recent AS (SELECT DISTINCT uid FROM (${activityEvents(ago(now, days), now)}) e)
    SELECT u."id", u."name", u."email", u."createdAt" AS joined, s.last, COALESCE(p."onboardingCompleted", false) AS onboarded, COUNT(*) OVER () AS total
    FROM "user" u
    LEFT JOIN "UserProfile" p ON p."userId" = u."id"
    LEFT JOIN LATERAL (SELECT MAX("updatedAt") AS last FROM "session" x WHERE x."userId" = u."id") s ON true
    WHERE u."createdAt" < ${ago(now, days)}
      AND NOT EXISTS (SELECT 1 FROM recent r WHERE r.uid = u."id")
      AND NOT EXISTS (SELECT 1 FROM "UserSuspension" x WHERE x."userId" = u."id")
    ORDER BY s.last DESC NULLS LAST, u."id" LIMIT ${page.take} OFFSET ${page.skip}`);
  return {
    total: num(rows[0]?.total),
    rows: rows.map((row) => ({ id: row.id, name: row.name ?? "", email: row.email, joinedAt: row.joined.toISOString(), lastSeenAt: row.last?.toISOString() ?? null, onboarded: row.onboarded })),
  };
}
export type InactiveAccountRow = Awaited<ReturnType<typeof inactiveAccounts>>["rows"][number];
