import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { MIN_SEGMENT_SIZE } from "@/lib/admin/segment-size";
import type { DateRange } from "@/lib/admin/date-range";

/**
 * Platform-wide counts for the console, in SQL so one query answers each
 * question. Every read is bounded by a date range and served by a
 * time-leading index (migration 20261214103000_admin_analytics_indexes).
 * Results are counts only: no row of user content leaves the database.
 *
 * "Active" means the account did something dated in the window: signed in or
 * refreshed a session, changed a task's status, checked in a habit, sent
 * Michael a message, started a focus session or captured an item.
 */

const BUCKETS = { hour: "hour", day: "day", week: "week", month: "month" } as const;
const bucketSql = (bucket: DateRange["bucket"]) => Prisma.raw(`'${BUCKETS[bucket]}'`);
export const bucketKey = (bucket: DateRange["bucket"], column: Prisma.Sql) =>
  Prisma.sql`to_char(date_trunc(${bucketSql(bucket)}, ${column} AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD"T"HH24')`;

/** Every dated action that makes an account "active", as (uid, at). Both bounds are required: each table is read by its time index. */
export function activityEvents(from: Date, to: Date) {
  return Prisma.sql`
    SELECT "userId" AS uid, "createdAt" AS at FROM "session" WHERE "createdAt" >= ${from} AND "createdAt" < ${to}
    UNION ALL SELECT "userId", "updatedAt" FROM "session" WHERE "updatedAt" >= ${from} AND "updatedAt" < ${to}
    UNION ALL SELECT "userId", "changedAt" FROM "TaskStatusHistory" WHERE "changedAt" >= ${from} AND "changedAt" < ${to}
    UNION ALL SELECT h."userId", c."createdAt" FROM "HabitCheckIn" c JOIN "Habit" h ON h."id" = c."habitId" WHERE c."createdAt" >= ${from} AND c."createdAt" < ${to}
    UNION ALL SELECT m."userId", m."createdAt" FROM "AiConversationMessage" m JOIN "AiConversation" v ON v."id" = m."conversationId" WHERE m."role" = 'USER' AND v."product" = 'LIFESTYLE' AND m."createdAt" >= ${from} AND m."createdAt" < ${to}
    UNION ALL SELECT "userId", "startedAt" FROM "FocusSession" WHERE "startedAt" >= ${from} AND "startedAt" < ${to}
    UNION ALL SELECT "userId", "createdAt" FROM "CaptureItem" WHERE "createdAt" >= ${from} AND "createdAt" < ${to}`;
}

export const num = (value: unknown) => (typeof value === "bigint" ? Number(value) : typeof value === "number" ? value : Number(value ?? 0));
export type BucketRow = { bucket: string; value: bigint | number };
export const rowsOf = (rows: BucketRow[]) => rows.map((row) => ({ bucket: row.bucket, value: num(row.value) }));

/** Distinct active accounts per bucket. */
export async function activeUsersSeries(range: Pick<DateRange, "from" | "to" | "bucket">) {
  const rows = await prisma.$queryRaw<BucketRow[]>(Prisma.sql`
    WITH events AS (${activityEvents(range.from, range.to)})
    SELECT ${bucketKey(range.bucket, Prisma.sql`at`)} AS bucket, COUNT(DISTINCT uid) AS value FROM events GROUP BY 1 ORDER BY 1`);
  return rowsOf(rows);
}

/** Distinct accounts active in the last day, week and month before `now`, in one pass. */
export async function activeUserWindows(now = new Date()) {
  const day = new Date(now.getTime() - 86_400_000);
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const month = new Date(now.getTime() - 30 * 86_400_000);
  const [row] = await prisma.$queryRaw<Array<{ dau: bigint; wau: bigint; mau: bigint }>>(Prisma.sql`
    WITH events AS (${activityEvents(month, now)})
    SELECT COUNT(DISTINCT uid) FILTER (WHERE at >= ${day}) AS dau, COUNT(DISTINCT uid) FILTER (WHERE at >= ${week}) AS wau, COUNT(DISTINCT uid) AS mau FROM events`);
  return { dau: num(row?.dau), wau: num(row?.wau), mau: num(row?.mau) };
}

/** Distinct accounts active within a range (for "active in period" and its comparison). */
export async function activeUsersBetween(from: Date, to: Date) {
  const [row] = await prisma.$queryRaw<Array<{ value: bigint }>>(Prisma.sql`WITH events AS (${activityEvents(from, to)}) SELECT COUNT(DISTINCT uid) AS value FROM events`);
  return num(row?.value);
}

export async function registrationsSeries(range: Pick<DateRange, "from" | "to" | "bucket">) {
  const rows = await prisma.$queryRaw<BucketRow[]>(Prisma.sql`
    SELECT ${bucketKey(range.bucket, Prisma.sql`"createdAt"`)} AS bucket, COUNT(*) AS value FROM "user"
    WHERE "createdAt" >= ${range.from} AND "createdAt" < ${range.to} GROUP BY 1 ORDER BY 1`);
  return rowsOf(rows);
}

/**
 * Sessions started per bucket that still exist. better-auth deletes a session
 * on sign-out and expiry, so this is a floor on sign-ins, not a count of them.
 */
export async function sessionStartsSeries(range: Pick<DateRange, "from" | "to" | "bucket">) {
  const rows = await prisma.$queryRaw<BucketRow[]>(Prisma.sql`
    SELECT ${bucketKey(range.bucket, Prisma.sql`"createdAt"`)} AS bucket, COUNT(*) AS value FROM "session"
    WHERE "createdAt" >= ${range.from} AND "createdAt" < ${range.to} GROUP BY 1 ORDER BY 1`);
  return rowsOf(rows);
}

/** LifestyleOS messages people sent Michael, and tool calls (all, and failed), per bucket. WorkOS turns are not counted. */
export async function michaelSeries(range: Pick<DateRange, "from" | "to" | "bucket">) {
  const [turns, tools] = await Promise.all([
    prisma.$queryRaw<BucketRow[]>(Prisma.sql`
      SELECT ${bucketKey(range.bucket, Prisma.sql`m."createdAt"`)} AS bucket, COUNT(*) AS value
      FROM "AiConversationMessage" m JOIN "AiConversation" v ON v."id" = m."conversationId"
      WHERE m."role" = 'USER' AND v."product" = 'LIFESTYLE' AND m."createdAt" >= ${range.from} AND m."createdAt" < ${range.to} GROUP BY 1 ORDER BY 1`),
    prisma.$queryRaw<Array<BucketRow & { failed: bigint }>>(Prisma.sql`
      SELECT ${bucketKey(range.bucket, Prisma.sql`"recordedAt"`)} AS bucket, COUNT(*) AS value, COUNT(*) FILTER (WHERE "status" <> 'COMPLETED') AS failed
      FROM "AiToolAuditEvent" WHERE "product" = 'LIFESTYLE' AND "recordedAt" >= ${range.from} AND "recordedAt" < ${range.to} GROUP BY 1 ORDER BY 1`),
  ]);
  return {
    turns: rowsOf(turns),
    toolCalls: rowsOf(tools),
    toolFailures: tools.map((row) => ({ bucket: row.bucket, value: num(row.failed) })),
  };
}

/**
 * Sign-up to habit, for accounts created in the range: verified email,
 * started onboarding, finished it, created a first task, goal or habit, and
 * talked to Michael. Each step counts accounts, not records.
 */
export async function onboardingFunnel(range: Pick<DateRange, "from" | "to">) {
  const [row] = await prisma.$queryRaw<Array<Record<string, bigint>>>(Prisma.sql`
    WITH cohort AS (SELECT "id", "emailVerified" FROM "user" WHERE "createdAt" >= ${range.from} AND "createdAt" < ${range.to})
    SELECT
      COUNT(*) AS registered,
      COUNT(*) FILTER (WHERE c."emailVerified") AS verified,
      COUNT(p."userId") AS started,
      COUNT(p."userId") FILTER (WHERE p."onboardingCompleted") AS completed,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "Task" t WHERE t."userId" = c."id") OR EXISTS (SELECT 1 FROM "Goal" g WHERE g."userId" = c."id") OR EXISTS (SELECT 1 FROM "Habit" h WHERE h."userId" = c."id")) AS planned,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "AiConversation" v WHERE v."userId" = c."id" AND v."product" = 'LIFESTYLE')) AS michael
    FROM cohort c LEFT JOIN "UserProfile" p ON p."userId" = c."id"`);
  return {
    registered: num(row?.registered), verified: num(row?.verified), started: num(row?.started),
    completed: num(row?.completed), planned: num(row?.planned), michael: num(row?.michael),
  };
}

/** Share of all accounts that have ever used each feature. Index-only scans on each table's leading userId index. */
export async function featureAdoption() {
  const [row] = await prisma.$queryRaw<Array<Record<string, bigint>>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "user") AS users,
      (SELECT COUNT(DISTINCT "userId") FROM "Task") AS tasks,
      (SELECT COUNT(DISTINCT "userId") FROM "Goal") AS goals,
      (SELECT COUNT(DISTINCT "userId") FROM "Habit") AS habits,
      (SELECT COUNT(DISTINCT "userId") FROM "CalendarEvent") AS calendar,
      (SELECT COUNT(DISTINCT "userId") FROM "FocusSession") AS focus,
      (SELECT COUNT(DISTINCT "userId") FROM "CaptureItem") AS inbox,
      (SELECT COUNT(DISTINCT "userId") FROM "LifeProject") AS projects,
      (SELECT COUNT(DISTINCT "userId") FROM "KnowledgeEntry") AS knowledge,
      (SELECT COUNT(DISTINCT "userId") FROM "MemoryItem" WHERE "userId" IS NOT NULL) AS memory,
      (SELECT COUNT(DISTINCT "userId") FROM "AiConversation" WHERE "product" = 'LIFESTYLE') AS michael`);
  const users = num(row?.users);
  const share = (key: string) => ({ users: num(row?.[key]), share: users ? num(row?.[key]) / users : 0 });
  return {
    users,
    features: [
      { key: "tasks", label: "Tasks", ...share("tasks") },
      { key: "michael", label: "Michael", ...share("michael") },
      { key: "habits", label: "Habits", ...share("habits") },
      { key: "goals", label: "Goals", ...share("goals") },
      { key: "calendar", label: "Calendar", ...share("calendar") },
      { key: "inbox", label: "Capture inbox", ...share("inbox") },
      { key: "focus", label: "Focus mode", ...share("focus") },
      { key: "projects", label: "Life projects", ...share("projects") },
      { key: "memory", label: "Memories", ...share("memory") },
      { key: "knowledge", label: "Knowledge hub", ...share("knowledge") },
    ].sort((a, b) => b.share - a.share),
  };
}

/** Of accounts created 30–60 days ago, how many were active in the last 30 days. */
export async function thirtyDayRetention(now = new Date()) {
  const month = new Date(now.getTime() - 30 * 86_400_000);
  const twoMonths = new Date(now.getTime() - 60 * 86_400_000);
  const [row] = await prisma.$queryRaw<Array<{ cohort: bigint; retained: bigint }>>(Prisma.sql`
    WITH cohort AS (SELECT "id" FROM "user" WHERE "createdAt" >= ${twoMonths} AND "createdAt" < ${month}),
         events AS (${activityEvents(month, now)})
    SELECT (SELECT COUNT(*) FROM cohort) AS cohort, COUNT(DISTINCT e.uid) AS retained FROM events e JOIN cohort c ON c."id" = e.uid`);
  const cohort = num(row?.cohort);
  return { cohort, retained: num(row?.retained), rate: cohort ? num(row?.retained) / cohort : null };
}

/**
 * Weekly signup cohorts and the share active in each following week, for the
 * last `weeks` weeks. Cohorts under `minimum` accounts are suppressed (null)
 * so a small cohort cannot single anyone out.
 */
export async function weeklyCohorts(weeks = 8, now = new Date(), minimum = MIN_SEGMENT_SIZE) {
  const start = new Date(now.getTime() - weeks * 7 * 86_400_000);
  const rows = await prisma.$queryRaw<Array<{ cohort: string; week: number; users: bigint; size: bigint }>>(Prisma.sql`
    WITH cohort AS (
      SELECT "id", date_trunc('week', "createdAt" AT TIME ZONE 'Asia/Kolkata') AS cw FROM "user" WHERE "createdAt" >= ${start} AND "createdAt" < ${now}
    ), sizes AS (SELECT cw, COUNT(*) AS size FROM cohort GROUP BY cw),
    events AS (${activityEvents(start, now)}),
    activity AS (
      SELECT c.cw, FLOOR(EXTRACT(EPOCH FROM (date_trunc('week', e.at AT TIME ZONE 'Asia/Kolkata') - c.cw)) / 604800)::int AS week, COUNT(DISTINCT e.uid) AS users
      FROM events e JOIN cohort c ON c."id" = e.uid GROUP BY 1, 2
    )
    SELECT to_char(s.cw, 'YYYY-MM-DD') AS cohort, COALESCE(a.week, 0) AS week, COALESCE(a.users, 0) AS users, s.size AS size
    FROM sizes s LEFT JOIN activity a ON a.cw = s.cw ORDER BY 1, 2`);
  const byCohort = new Map<string, { size: number; weeks: Map<number, number> }>();
  for (const row of rows) {
    const entry = byCohort.get(row.cohort) ?? { size: num(row.size), weeks: new Map<number, number>() };
    entry.weeks.set(Number(row.week), num(row.users));
    byCohort.set(row.cohort, entry);
  }
  const currentWeek = (cohort: string) => Math.floor((now.getTime() - new Date(`${cohort}T00:00:00+05:30`).getTime()) / (7 * 86_400_000));
  return [...byCohort.entries()].map(([cohort, entry]) => ({
    cohort, size: entry.size,
    values: Array.from({ length: weeks }, (_, week) => {
      if (week > currentWeek(cohort) || entry.size < minimum) return null;
      return entry.size ? (entry.weeks.get(week) ?? 0) / entry.size : 0;
    }),
  }));
}

export async function countInRange(table: "user" | "session", from: Date, to: Date) {
  const tableSql = Prisma.raw(table === "user" ? `"user"` : `"session"`);
  const [row] = await prisma.$queryRaw<Array<{ value: bigint }>>(Prisma.sql`SELECT COUNT(*) AS value FROM ${tableSql} WHERE "createdAt" >= ${from} AND "createdAt" < ${to}`);
  return num(row?.value);
}
