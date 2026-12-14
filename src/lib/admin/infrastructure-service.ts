import "server-only";

import os from "node:os";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCached, getCacheMetrics, isSharedCacheConfigured } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";

/** Where this server runs, from what the host sets. Nothing here is a secret. */
export function environmentInfo() {
  const memory = process.memoryUsage();
  return {
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown",
    host: process.env.VERCEL ? "Vercel" : `This machine (${process.platform})`,
    region: process.env.VERCEL_REGION ?? null,
    commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
    branch: process.env.VERCEL_GIT_COMMIT_REF ?? null,
    node: process.version,
    uptimeMs: Math.round(process.uptime() * 1000),
    rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, totalBytes: os.totalmem(),
    cpus: os.availableParallelism(), load: os.loadavg()[0] ?? 0,
  };
}

/** Tables that belong to WorkOS; this console reports on LifestyleOS and the platform only. */
const OTHER_PRODUCT = ["Organization", "Team", "Project", "WorkTask", "MemberAvailability"];

/** Size, connections, cache hits and the largest tables, from PostgreSQL's own statistics. Sizes and counts only. */
export async function databaseStats() {
  return getCached({
    namespace: "admin", scope: "platform", query: "database-stats", tags: [resourceCacheTags.adminHealth()], ttlSeconds: cacheTtlSeconds.adminMetrics,
    compute: async () => {
      const [[summary], tables, migrations] = await Promise.all([
        prisma.$queryRaw<Array<{ version: string; size: number; connections: number; maxConnections: number; hitRatio: number | null; deadlocks: number; committed: number; rolledBack: number }>>(Prisma.sql`
          SELECT current_setting('server_version') AS version, pg_database_size(current_database())::float8 AS size,
            (SELECT COUNT(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections,
            current_setting('max_connections')::int AS "maxConnections",
            (blks_hit::float8 / NULLIF(blks_hit + blks_read, 0)) AS "hitRatio", deadlocks::int AS deadlocks, xact_commit::float8 AS committed, xact_rollback::float8 AS "rolledBack"
          FROM pg_stat_database WHERE datname = current_database()`),
        prisma.$queryRaw<Array<{ name: string; rows: number; size: number }>>(Prisma.sql`
          SELECT relname::text AS name, n_live_tup::float8 AS rows, pg_total_relation_size(relid)::float8 AS size
          FROM pg_stat_user_tables WHERE relname !~ ${`^(${OTHER_PRODUCT.join("|")})`} AND relname <> '_prisma_migrations' ORDER BY 3 DESC LIMIT 10`),
        prisma.$queryRaw<Array<{ name: string; at: Date | null }>>(Prisma.sql`SELECT migration_name AS name, finished_at AS at FROM "_prisma_migrations" WHERE rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 8`),
      ]);
      return { ...summary!, tables, migrations: migrations.map((row) => ({ name: row.name, at: row.at?.toISOString() ?? null })) };
    },
  });
}

export function cacheStats() {
  const metrics = getCacheMetrics();
  return { configured: isSharedCacheConfigured(), hits: metrics.hits, misses: metrics.misses, hitRatio: metrics.hits + metrics.misses > 0 ? metrics.hitRatio : null };
}

export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toLocaleString("en-IN", { maximumFractionDigits: value < 10 && unit > 0 ? 1 : 0 })} ${units[unit]}`;
}
