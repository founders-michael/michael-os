import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal, AdminError } from "@/lib/admin/admin-errors";
import { ADMIN_PERMISSION_KEYS, can, canDecideApproval, decideAssignment, decideRoleEdit, isRestrictedPermission, permissionChanges, permissionsForNewRole, SUPER_ADMIN, type AdminPermission } from "@/lib/admin/permissions";
import { effectivePermissions } from "@/lib/admin/role-seed";
import { confirmPhrases, phraseMatches } from "@/lib/admin/confirmations";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Roles, administrators and approvals. Every rule about who may change what
 * is a pure function in permissions.ts; this file loads, applies and audits.
 * A refusal is raised as an AdminError (403) so the route audits it as DENIED.
 */

const auditActor = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const refuse = (code: string, message: string) => new AdminError(403, code, message);

export async function listRoles() {
  const roles = await prisma.adminRole.findMany({
    orderBy: [{ system: "desc" }, { createdAt: "asc" }],
    select: { id: true, key: true, name: true, description: true, permissions: true, system: true, baseRoleKey: true, updatedAt: true, _count: { select: { assignments: true } } },
  });
  return roles.map((role) => ({
    id: role.id, key: role.key, name: role.name, description: role.description, system: role.system, baseRoleKey: role.baseRoleKey,
    permissions: effectivePermissions(role), members: role._count.assignments, updatedAt: role.updatedAt.toISOString(),
  }));
}

export async function listAdmins() {
  const assignments = await prisma.adminAssignment.findMany({
    orderBy: { assignedAt: "asc" },
    take: 200,
    select: {
      userId: true, assignedAt: true, assignedById: true, reason: true,
      role: { select: { key: true, name: true } },
      user: { select: { name: true, email: true, adminMfaFactor: { select: { confirmedAt: true, lockedUntil: true } } } },
    },
  });
  const ids = assignments.map((assignment) => assignment.userId);
  const lastVerified = ids.length
    ? await prisma.adminMfaSession.groupBy({ by: ["userId"], where: { userId: { in: ids } }, _max: { verifiedAt: true } })
    : [];
  const verifiedBy = new Map(lastVerified.map((row) => [row.userId, row._max.verifiedAt?.toISOString() ?? null]));
  return assignments.map((assignment) => ({
    userId: assignment.userId, name: assignment.user.name, email: assignment.user.email,
    roleKey: assignment.role.key, roleName: assignment.role.name, assignedAt: assignment.assignedAt.toISOString(), viaCli: assignment.assignedById === null,
    mfa: assignment.user.adminMfaFactor?.confirmedAt ? (assignment.user.adminMfaFactor.lockedUntil && assignment.user.adminMfaFactor.lockedUntil > new Date() ? "locked" as const : "enrolled" as const) : "pending" as const,
    lastVerifiedAt: verifiedBy.get(assignment.userId) ?? null,
  }));
}

export const approvalQuerySchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]).default("PENDING"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export async function listApprovals(query: z.infer<typeof approvalQuerySchema>) {
  const where = { status: query.status, kind: { in: ["ROLE_PERMISSION_GRANT" as const, "ADMIN_ASSIGNMENT" as const] } };
  const [rows, total] = await Promise.all([
    prisma.adminApprovalRequest.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit,
      select: { id: true, kind: true, status: true, permission: true, subjectId: true, summary: true, reason: true, requestedById: true, decidedById: true, decisionNote: true, createdAt: true, decidedAt: true, role: { select: { key: true, name: true } } },
    }),
    prisma.adminApprovalRequest.count({ where }),
  ]);
  const people = [...new Set(rows.flatMap((row) => [row.requestedById, row.decidedById].filter((id): id is string => Boolean(id))))];
  const users = people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, email: true } }) : [];
  const email = new Map(users.map((user) => [user.id, user.email]));
  return {
    page: query.page, limit: query.limit, total,
    rows: rows.map((row) => ({
      id: row.id, kind: row.kind, status: row.status, permission: row.permission, subjectId: row.subjectId, summary: row.summary, reason: row.reason,
      roleKey: row.role?.key ?? null, roleName: row.role?.name ?? null,
      requestedById: row.requestedById, requestedBy: email.get(row.requestedById) ?? "former admin",
      decidedBy: row.decidedById ? email.get(row.decidedById) ?? "former admin" : null, decisionNote: row.decisionNote,
      createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null,
    })),
  };
}

/** Asks for a permission to be added to the actor's own role. Never applied here: another admin decides. */
export async function requestAccess(actor: AdminSessionActor, permission: string, reason: string, meta: RequestMeta) {
  if (!ADMIN_PERMISSION_KEYS.includes(permission as AdminPermission)) throw adminRefusal.invalid("Unknown permission.");
  if (actor.roleKey === SUPER_ADMIN || can(actor, permission as AdminPermission)) throw adminRefusal.conflict("Your role already includes that permission.");
  return adminTransaction(async (tx) => {
    const role = await tx.adminRole.findUniqueOrThrow({ where: { key: actor.roleKey }, select: { id: true, name: true } });
    const existing = await tx.adminApprovalRequest.findFirst({ where: { roleId: role.id, permission, status: "PENDING", kind: "ROLE_PERMISSION_GRANT" }, select: { id: true } });
    if (existing) throw adminRefusal.conflict("A request for that permission on your role is already waiting.");
    const approval = await tx.adminApprovalRequest.create({
      data: { kind: "ROLE_PERMISSION_GRANT", roleId: role.id, permission, summary: `Add ${permission} to ${role.name}`, reason, requestedById: actor.userId },
      select: { id: true },
    });
    await writeAudit(tx, { actor: auditActor(actor), action: "admin.access.request", category: "roles", result: "SUCCESS", targetType: "role", targetId: actor.roleKey, reason, details: { permission, approvalId: approval.id }, meta });
    return approval;
  });
}

export const roleEditSchema = z.object({
  permissions: z.array(z.string().max(60)).max(ADMIN_PERMISSION_KEYS.length),
  reason: z.string().trim().min(8).max(500),
}).strict();

/** Removals and ordinary additions apply at once; each added restricted permission becomes an approval request. */
export async function updateRolePermissions(actor: AdminSessionActor, roleId: string, next: string[], reason: string, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const role = await tx.adminRole.findUnique({ where: { id: roleId }, select: { id: true, key: true, name: true, permissions: true } });
    if (!role) throw adminRefusal.notFound("That role");
    const decision = decideRoleEdit(actor, role, next);
    if (!decision.ok) throw refuse(`ADMIN_${decision.code}`, decision.message);
    const { added, removed } = permissionChanges(role.permissions, decision.apply);
    await tx.adminRole.update({ where: { id: role.id }, data: { permissions: decision.apply } });
    const waiting = decision.needsApproval.length
      ? await tx.adminApprovalRequest.findMany({ where: { roleId: role.id, permission: { in: decision.needsApproval }, status: "PENDING" }, select: { permission: true } })
      : [];
    const already = new Set(waiting.map((row) => row.permission));
    const pending = decision.needsApproval.filter((permission) => !already.has(permission));
    if (pending.length) {
      await tx.adminApprovalRequest.createMany({ data: pending.map((permission) => ({ kind: "ROLE_PERMISSION_GRANT" as const, roleId: role.id, permission, summary: `Add ${permission} to ${role.name}`, reason, requestedById: actor.userId })) });
    }
    await writeAudit(tx, { actor: auditActor(actor), action: "admin.role.update", category: "roles", result: "SUCCESS", targetType: "role", targetId: role.key, reason, details: { added, removed, pendingApproval: pending }, meta });
    return { added, removed, pendingApproval: pending };
  });
}

export const roleCreateSchema = z.object({
  name: z.string().trim().min(3).max(60),
  description: z.string().trim().min(8).max(280),
  baseRoleKey: z.string().max(60),
  reason: z.string().trim().min(8).max(500),
}).strict();

/** A custom role starts from a base role minus every restricted permission (granted later, through approval). */
export async function createRole(actor: AdminSessionActor, input: z.infer<typeof roleCreateSchema>, meta: RequestMeta) {
  if (!can(actor, "roles.manage")) throw adminRefusal.permission("roles.manage");
  const key = input.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50);
  if (!key || key === SUPER_ADMIN) throw adminRefusal.invalid("Choose another role name.");
  return adminTransaction(async (tx) => {
    const base = await tx.adminRole.findUnique({ where: { key: input.baseRoleKey }, select: { key: true, permissions: true } });
    if (!base) throw adminRefusal.notFound("The base role");
    if (await tx.adminRole.findUnique({ where: { key }, select: { id: true } })) throw adminRefusal.conflict("A role with that name already exists.");
    const permissions = permissionsForNewRole(effectivePermissions(base));
    const role = await tx.adminRole.create({ data: { key, name: input.name, description: input.description, permissions, system: false, baseRoleKey: base.key, createdById: actor.userId }, select: { id: true, key: true } });
    await writeAudit(tx, { actor: auditActor(actor), action: "admin.role.create", category: "roles", result: "SUCCESS", targetType: "role", targetId: role.key, reason: input.reason, details: { baseRole: base.key, permissions }, meta });
    return role;
  });
}

export const assignSchema = z.object({ email: z.email().max(320), roleKey: z.string().max(60), reason: z.string().trim().min(8).max(500) }).strict();

/**
 * Makes an existing account an admin, or moves an admin to another role. A
 * role that holds a restricted permission is a restricted grant, so it waits
 * for a second approver instead of applying.
 */
export async function assignAdmin(actor: AdminSessionActor, input: z.infer<typeof assignSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { email: input.email.toLowerCase() }, select: { id: true, adminAssignment: { select: { role: { select: { key: true } } } } } });
    if (!user) throw adminRefusal.notFound("An account with that email");
    const role = await tx.adminRole.findUnique({ where: { key: input.roleKey }, select: { id: true, key: true, name: true, permissions: true } });
    if (!role) throw adminRefusal.notFound("That role");
    const current = user.adminAssignment?.role.key ?? null;
    const decision = decideAssignment(actor, user.id, current, role.key);
    if (!decision.ok) throw refuse(`ADMIN_${decision.code}`, decision.message);
    if (current === role.key) throw adminRefusal.conflict("That admin already has this role.");
    const restricted = effectivePermissions(role).filter(isRestrictedPermission);
    if (restricted.length > 0) {
      const waiting = await tx.adminApprovalRequest.findFirst({ where: { kind: "ADMIN_ASSIGNMENT", subjectId: user.id, status: "PENDING" }, select: { id: true } });
      if (waiting) throw adminRefusal.conflict("An assignment for this person is already waiting for approval.");
      const approval = await tx.adminApprovalRequest.create({ data: { kind: "ADMIN_ASSIGNMENT", roleId: role.id, subjectId: user.id, summary: `Make ${input.email} ${role.name}`, reason: input.reason, requestedById: actor.userId }, select: { id: true } });
      await writeAudit(tx, { actor: auditActor(actor), action: "admin.assignment.request", category: "roles", result: "SUCCESS", targetType: "admin", targetId: user.id, reason: input.reason, details: { role: role.key, previousRole: current, restricted, approvalId: approval.id }, meta });
      return { applied: false, approvalId: approval.id };
    }
    await tx.adminAssignment.upsert({ where: { userId: user.id }, create: { userId: user.id, roleId: role.id, reason: input.reason, assignedById: actor.userId }, update: { roleId: role.id, reason: input.reason, assignedById: actor.userId, assignedAt: new Date() } });
    await writeAudit(tx, { actor: auditActor(actor), action: "admin.assignment.set", category: "roles", result: "SUCCESS", targetType: "admin", targetId: user.id, reason: input.reason, details: { role: role.key, previousRole: current }, meta });
    return { applied: true, approvalId: null };
  });
}

export const removeAdminSchema = z.object({ reason: z.string().trim().min(8).max(500), confirmation: z.string().max(60) }).strict();

/** Removes console access. Destructive: needs the typed phrase. Their open console sessions end with it. */
export async function removeAdmin(actor: AdminSessionActor, userId: string, input: z.infer<typeof removeAdminSchema>, meta: RequestMeta) {
  if (!phraseMatches(input.confirmation, confirmPhrases.removeAdmin())) throw adminRefusal.invalid(`Type ${confirmPhrases.removeAdmin()} to confirm.`);
  return adminTransaction(async (tx) => {
    const assignment = await tx.adminAssignment.findUnique({ where: { userId }, select: { role: { select: { key: true } } } });
    if (!assignment) throw adminRefusal.notFound("That admin");
    const decision = decideAssignment(actor, userId, assignment.role.key, null);
    if (!decision.ok) throw refuse(`ADMIN_${decision.code}`, decision.message);
    await tx.adminAssignment.delete({ where: { userId } });
    await tx.adminMfaSession.deleteMany({ where: { userId } });
    await tx.adminImpersonation.updateMany({ where: { adminId: userId, endedAt: null }, data: { endedAt: new Date() } });
    await writeAudit(tx, { actor: auditActor(actor), action: "admin.assignment.remove", category: "roles", result: "SUCCESS", targetType: "admin", targetId: userId, reason: input.reason, details: { previousRole: assignment.role.key }, meta });
  });
}

export const decisionSchema = z.object({ decision: z.enum(["APPROVE", "REJECT"]), note: z.string().trim().min(8).max(500) }).strict();

/**
 * Decides a request: someone other than the requester, holding roles.manage,
 * outside the role being widened — and never for their own assignment.
 */
export async function decideApproval(actor: AdminSessionActor, approvalId: string, input: z.infer<typeof decisionSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const approval = await tx.adminApprovalRequest.findUnique({ where: { id: approvalId }, select: { id: true, kind: true, status: true, permission: true, subjectId: true, requestedById: true, role: { select: { id: true, key: true, permissions: true } } } });
    if (!approval || (approval.kind !== "ROLE_PERMISSION_GRANT" && approval.kind !== "ADMIN_ASSIGNMENT")) throw adminRefusal.notFound("That request");
    if (approval.status !== "PENDING") throw adminRefusal.conflict("That request has already been decided.");
    if (!canDecideApproval(actor, { requestedById: approval.requestedById, roleKey: approval.role?.key ?? null })) {
      throw refuse("ADMIN_APPROVAL_FORBIDDEN", approval.requestedById === actor.userId ? "You cannot decide your own request." : "Another admin, outside the role being changed, must decide this.");
    }
    if (approval.subjectId === actor.userId) throw refuse("ADMIN_OWN_ROLE", "You cannot decide a change to your own access.");
    const approve = input.decision === "APPROVE";
    if (approve && approval.role) {
      if (approval.role.key === SUPER_ADMIN) throw refuse("ADMIN_SUPER_ADMIN_IMMUTABLE", "Super Admin cannot be changed from the console.");
      if (approval.kind === "ROLE_PERMISSION_GRANT" && approval.permission) {
        const permissions = [...new Set([...approval.role.permissions, approval.permission])].sort();
        await tx.adminRole.update({ where: { id: approval.role.id }, data: { permissions } });
      }
      if (approval.kind === "ADMIN_ASSIGNMENT" && approval.subjectId) {
        const current = await tx.adminAssignment.findUnique({ where: { userId: approval.subjectId }, select: { role: { select: { key: true } } } });
        const decision = decideAssignment(actor, approval.subjectId, current?.role.key ?? null, approval.role.key);
        if (!decision.ok) throw refuse(`ADMIN_${decision.code}`, decision.message);
        await tx.adminAssignment.upsert({ where: { userId: approval.subjectId }, create: { userId: approval.subjectId, roleId: approval.role.id, reason: input.note, assignedById: approval.requestedById }, update: { roleId: approval.role.id, reason: input.note, assignedById: approval.requestedById, assignedAt: new Date() } });
      }
    }
    await tx.adminApprovalRequest.update({ where: { id: approval.id }, data: { status: approve ? "APPROVED" : "REJECTED", decidedById: actor.userId, decidedAt: new Date(), decisionNote: input.note } });
    await writeAudit(tx, {
      actor: auditActor(actor), action: approve ? "admin.approval.approve" : "admin.approval.reject", category: "roles", result: "SUCCESS",
      targetType: approval.kind === "ADMIN_ASSIGNMENT" ? "admin" : "role", targetId: approval.kind === "ADMIN_ASSIGNMENT" ? approval.subjectId : approval.role?.key ?? null,
      reason: input.note, details: { approvalId: approval.id, kind: approval.kind, permission: approval.permission, role: approval.role?.key ?? null }, meta,
    });
    return { status: approve ? "APPROVED" : "REJECTED" };
  });
}
