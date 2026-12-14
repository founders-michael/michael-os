import "server-only";

import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal } from "@/lib/admin/admin-errors";
import { INCIDENT_SERVICES, INCIDENT_STATUSES, incidentChange, incidentTimes, SEVERITIES } from "@/lib/admin/incident-model";
import type { DateRange } from "@/lib/admin/date-range";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });

export const incidentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  state: z.enum(["open", "resolved"]).optional(),
  severity: z.enum(SEVERITIES).optional(),
});

/** Who can own an incident: the current admins. */
export async function incidentOwners() {
  const admins = await prisma.adminAssignment.findMany({ orderBy: { user: { email: "asc" } }, take: 200, select: { userId: true, user: { select: { email: true } } } });
  return admins.map((admin) => ({ id: admin.userId, email: admin.user.email }));
}

async function emailsOf(ids: ReadonlyArray<string | null>) {
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter((id): id is string => Boolean(id)))] } }, select: { id: true, email: true } });
  return new Map(people.map((person) => [person.id, person.email]));
}

/** Incidents that started in the range, plus any still open from before it. */
export async function listIncidents(query: z.infer<typeof incidentsQuerySchema>, range: Pick<DateRange, "from" | "to">) {
  const where: Prisma.IncidentWhereInput = {
    severity: query.severity,
    ...(query.state === "open" ? { status: { not: "RESOLVED" } } : query.state === "resolved" ? { status: "RESOLVED", startedAt: { gte: range.from } } : { OR: [{ startedAt: { gte: range.from } }, { status: { not: "RESOLVED" } }] }),
  };
  const [total, rows] = await Promise.all([
    prisma.incident.count({ where }),
    prisma.incident.findMany({ where, orderBy: { startedAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit, select: { id: true, title: true, severity: true, status: true, service: true, ownerId: true, startedAt: true, resolvedAt: true } }),
  ]);
  const emails = await emailsOf(rows.map((row) => row.ownerId));
  return { page: query.page, limit: query.limit, total, rows: rows.map((row) => ({ ...row, owner: row.ownerId ? emails.get(row.ownerId) ?? "a removed admin" : null, startedAt: row.startedAt.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null })) };
}
export type IncidentRow = Awaited<ReturnType<typeof listIncidents>>["rows"][number];

export async function incidentSummary(range: Pick<DateRange, "from" | "to">) {
  const [open, inRange] = await Promise.all([
    prisma.incident.groupBy({ by: ["severity"], where: { status: { not: "RESOLVED" } }, _count: true }),
    prisma.incident.findMany({ where: { startedAt: { gte: range.from, lt: range.to } }, take: 500, orderBy: { startedAt: "desc" }, select: { startedAt: true, acknowledgedAt: true, resolvedAt: true } }),
  ]);
  return { open: open.reduce((sum, row) => sum + row._count, 0), openSevere: open.filter((row) => row.severity === "SEV1" || row.severity === "SEV2").reduce((sum, row) => sum + row._count, 0), declared: inRange.length, ...incidentTimes(inRange) };
}

export async function getIncident(id: string) {
  const row = await prisma.incident.findUnique({ where: { id }, include: { updates: { orderBy: { createdAt: "desc" }, take: 100 } } });
  if (!row) return null;
  const emails = await emailsOf([row.ownerId, row.declaredById, ...row.updates.map((update) => update.authorId)]);
  const name = (userId: string | null) => (userId ? emails.get(userId) ?? "a removed admin" : null);
  return {
    id: row.id, title: row.title, severity: row.severity, status: row.status, service: row.service, impact: row.impact, resolution: row.resolution, ownerId: row.ownerId, owner: name(row.ownerId), declaredBy: name(row.declaredById),
    startedAt: row.startedAt.toISOString(), acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null, resolvedAt: row.resolvedAt?.toISOString() ?? null,
    updates: row.updates.map((update) => ({ id: update.id, status: update.status, note: update.note, by: name(update.authorId), at: update.createdAt.toISOString() })),
  };
}
export type IncidentDetail = NonNullable<Awaited<ReturnType<typeof getIncident>>>;

const line = (min: number, max: number) => z.string().trim().min(min).max(max);
export const declareSchema = z.object({ title: line(8, 160), severity: z.enum(SEVERITIES), service: z.enum(INCIDENT_SERVICES), impact: line(8, 500), ownerId: z.string().min(1).max(64).nullable().default(null) }).strict();

async function assertOwner(tx: Prisma.TransactionClient, ownerId: string | null | undefined) {
  if (ownerId && !(await tx.adminAssignment.findUnique({ where: { userId: ownerId }, select: { userId: true } }))) throw adminRefusal.invalid("The owner must be a current admin.");
}

export async function declareIncident(actor: AdminSessionActor, input: z.infer<typeof declareSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    await assertOwner(tx, input.ownerId);
    const now = new Date();
    const incident = await tx.incident.create({
      data: { ...input, declaredById: actor.userId, startedAt: now, acknowledgedAt: input.ownerId ? now : null, updates: { create: { status: "INVESTIGATING", note: "Incident declared.", authorId: actor.userId, createdAt: now } } },
      select: { id: true },
    });
    await writeAudit(tx, { actor: actorOf(actor), action: "ops.incident.declare", category: "ops", result: "SUCCESS", targetType: "incident", targetId: incident.id, reason: input.title, details: { severity: input.severity, service: input.service }, meta });
    return incident;
  });
}

/** A field left out stays as it is now, so a page opened before a colleague's update cannot undo it. */
export const incidentUpdateSchema = z.object({
  note: line(4, 1000), status: z.enum(INCIDENT_STATUSES).optional(), severity: z.enum(SEVERITIES).optional(), ownerId: z.string().min(1).max(64).nullable().optional(), resolution: line(0, 1000).optional(),
}).strict();

export async function updateIncident(actor: AdminSessionActor, id: string, input: z.infer<typeof incidentUpdateSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const current = await tx.incident.findUnique({ where: { id }, select: { status: true, severity: true, ownerId: true, acknowledgedAt: true, resolvedAt: true, resolution: true } });
    if (!current) throw adminRefusal.notFound("That incident");
    const status = input.status ?? current.status;
    const severity = input.severity ?? current.severity;
    const ownerId = input.ownerId === undefined ? current.ownerId : input.ownerId;
    if (ownerId !== current.ownerId) await assertOwner(tx, ownerId);
    const now = new Date();
    const change = incidentChange(current, { status, ownerAssigned: Boolean(ownerId), resolution: input.resolution }, now);
    if (!change.ok) throw adminRefusal.invalid(change.message);
    await tx.incident.update({
      where: { id },
      data: { status, severity, ownerId, acknowledgedAt: change.acknowledgedAt, resolvedAt: change.resolvedAt, resolution: status === "RESOLVED" ? input.resolution?.trim() || current.resolution : current.resolution, updates: { create: { status, note: input.note, authorId: actor.userId, createdAt: now } } },
    });
    const action = status === "RESOLVED" && current.status !== "RESOLVED" ? "ops.incident.resolve" : current.status === "RESOLVED" && status !== "RESOLVED" ? "ops.incident.reopen" : "ops.incident.update";
    await writeAudit(tx, { actor: actorOf(actor), action, category: "ops", result: "SUCCESS", targetType: "incident", targetId: id, reason: input.note.slice(0, 500), details: { status, severity, ownerChanged: ownerId !== current.ownerId }, meta });
    return { id, status };
  });
}
