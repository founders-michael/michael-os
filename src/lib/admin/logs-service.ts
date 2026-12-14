import "server-only";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { DateRange } from "@/lib/admin/date-range";
import type { LogEvent, LogSeverity, LogSource } from "@/lib/admin/logs-model";

export const logsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(400).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  severity: z.enum(["error", "warning"]).optional(),
  source: z.enum(["app", "jobs", "services", "michael", "console"]).optional(),
  q: z.string().trim().max(80).optional(),
});

/**
 * Warnings and errors from the records that hold them: server errors, failed
 * or partly failed jobs, hours with failed service checks, Michael's failed
 * tools, and refused or failed admin actions. One statement; every arm is
 * bounded by the range on its time index. Names, counts and codes only.
 */
export async function listLogEvents(query: z.infer<typeof logsQuerySchema>, range: Pick<DateRange, "from" | "to">) {
  const { from, to } = range;
  const like = query.q ? `%${query.q.replace(/[\\%_]/g, (match) => `\\${match}`)}%` : null;
  const events = Prisma.sql`
    SELECT 'app-' || "id" AS id, "occurredAt" AS at, 'error' AS severity, 'app' AS source, "errorName" AS title, "method" || ' ' || "route" AS detail, "digest" AS ref, "frames" AS frames
      FROM "ServerErrorEvent" WHERE "occurredAt" >= ${from} AND "occurredAt" < ${to}
    UNION ALL SELECT 'job-' || "id", "startedAt", CASE WHEN "status" = 'FAILED' THEN 'error' ELSE 'warning' END, 'jobs', "job", CASE WHEN "status" = 'FAILED' THEN COALESCE("error", 'Failed') ELSE "failed" || ' of ' || "processed" || ' emails refused' END, NULL, ARRAY[]::text[]
      FROM "JobRun" WHERE "startedAt" >= ${from} AND "startedAt" < ${to} AND ("status" = 'FAILED' OR "failed" > 0)
    UNION ALL SELECT 'service-' || "name" || '-' || EXTRACT(EPOCH FROM "hour")::bigint, "hour", CASE WHEN "failures" * 2 >= "runs" THEN 'error' ELSE 'warning' END, 'services', "name", "failures" || ' of ' || "runs" || ' checks failed in this hour', NULL, ARRAY[]::text[]
      FROM "OpsMetricHour" WHERE "kind" = 'SERVICE' AND "failures" > 0 AND "hour" >= ${from} AND "hour" < ${to}
    UNION ALL SELECT 'tool-' || "id", "recordedAt", 'warning', 'michael', "tool", 'Tool did not complete: ' || lower("status"::text), NULL, ARRAY[]::text[]
      FROM "AiToolAuditEvent" WHERE "product" = 'LIFESTYLE' AND "status"::text <> 'COMPLETED' AND "recordedAt" >= ${from} AND "recordedAt" < ${to}
    UNION ALL SELECT 'audit-' || "id", "occurredAt", CASE WHEN "result" = 'FAILED' THEN 'error' ELSE 'warning' END, 'console', "action", CASE WHEN "result" = 'FAILED' THEN 'Action failed' ELSE 'Refused by access rules' END, "id"::text, ARRAY[]::text[]
      FROM "AdminAuditLog" WHERE "result" IN ('FAILED', 'DENIED') AND "occurredAt" >= ${from} AND "occurredAt" < ${to}`;
  const filter = Prisma.sql`WHERE TRUE
    ${query.severity ? Prisma.sql`AND severity = ${query.severity}` : Prisma.empty}
    ${query.source ? Prisma.sql`AND source = ${query.source}` : Prisma.empty}
    ${like ? Prisma.sql`AND (title ILIKE ${like} OR detail ILIKE ${like})` : Prisma.empty}`;
  const [rows, [totals]] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string; at: Date; severity: LogSeverity; source: LogSource; title: string; detail: string; ref: string | null; frames: string[] }>>(Prisma.sql`
      SELECT * FROM (${events}) AS e ${filter} ORDER BY at DESC, id DESC LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}`),
    prisma.$queryRaw<Array<{ total: number; errors: number; warnings: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE severity = 'error')::int AS errors, COUNT(*) FILTER (WHERE severity = 'warning')::int AS warnings FROM (${events}) AS e ${filter}`),
  ]);
  return { page: query.page, limit: query.limit, total: totals?.total ?? 0, errors: totals?.errors ?? 0, warnings: totals?.warnings ?? 0, rows: rows.map((row): LogEvent => ({ ...row, at: row.at.toISOString(), frames: row.frames ?? [] })) };
}
