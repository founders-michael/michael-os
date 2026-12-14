import "server-only";

import type { ConfigScope, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal } from "@/lib/admin/admin-errors";
import { diffConfig, type ConfigChange } from "@/lib/admin/config-diff";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Published configuration, shared by platform settings and product
 * configuration. Versions are append-only: a change or a rollback is always a
 * new version, so "what was live on that day" can be answered.
 */
type Read<T> = (values: unknown) => T;

export async function latestConfig<T>(tx: Prisma.TransactionClient, scope: ConfigScope, read: Read<T>) {
  const row = await tx.configVersion.findFirst({ where: { scope }, orderBy: { version: "desc" }, select: { version: true, values: true } });
  return { version: row?.version ?? 0, values: read(row?.values) };
}

/** Publishes `next` as a new version inside the caller's transaction, with its audit row. Refuses a publish that changes nothing. */
export async function publishConfig(tx: Prisma.TransactionClient, input: {
  scope: ConfigScope; current: { version: number; values: unknown }; next: object; actor: AdminSessionActor; reason: string; meta: RequestMeta; action: string; category: "config" | "ai" | "ops" | "features" | "notifications"; expectedVersion?: number;
}): Promise<{ version: number; changes: ConfigChange[] }> {
  if (input.expectedVersion !== undefined && input.expectedVersion !== input.current.version) {
    throw adminRefusal.conflict("Someone else published while you were editing. Reload to see their changes, then try again.");
  }
  const changes = diffConfig(input.current.values, input.next);
  if (changes.length === 0) throw adminRefusal.conflict("Nothing changed, so nothing was published.");
  const version = input.current.version + 1;
  await tx.configVersion.create({ data: { scope: input.scope, version, values: input.next as Prisma.InputJsonValue, reason: input.reason, publishedById: input.actor.userId } });
  await writeAudit(tx, {
    actor: { userId: input.actor.userId, email: input.actor.email, roleKey: input.actor.roleKey }, action: input.action, category: input.category, result: "SUCCESS",
    targetType: "config", targetId: `${input.scope}:v${version}`, reason: input.reason,
    details: { version, changed: changes.slice(0, 20).map((change) => `${change.key}: ${change.before} → ${change.after}`.slice(0, 160)) }, meta: input.meta,
  });
  return { version, changes };
}

const HISTORY = 25;

/** The newest 25 versions, each with what it changed from the one before. */
export async function configHistory<T>(scope: ConfigScope, read: Read<T>, defaults: T) {
  const rows = await prisma.configVersion.findMany({ where: { scope }, orderBy: { version: "desc" }, take: HISTORY + 1, select: { version: true, values: true, reason: true, publishedById: true, publishedAt: true } });
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.publishedById))] } }, select: { id: true, email: true } });
  const email = new Map(people.map((person) => [person.id, person.email]));
  return rows.slice(0, HISTORY).map((row, index) => ({
    version: row.version, reason: row.reason, publishedAt: row.publishedAt.toISOString(), publishedBy: email.get(row.publishedById) ?? "a removed admin",
    changes: diffConfig(rows[index + 1] ? read(rows[index + 1]!.values) : defaults, read(row.values)),
    live: index === 0,
  }));
}

/** The stored values of one version, for a rollback. */
export async function configVersionValues(tx: Prisma.TransactionClient, scope: ConfigScope, version: number) {
  const row = await tx.configVersion.findUnique({ where: { scope_version: { scope, version } }, select: { values: true } });
  if (!row) throw adminRefusal.notFound(`Version ${version}`);
  return row.values;
}
