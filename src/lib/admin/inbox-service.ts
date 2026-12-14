import "server-only";

import { prisma } from "@/lib/prisma";
import { can } from "@/lib/admin/permissions";
import type { AdminSessionActor } from "@/lib/admin/admin-context";

export type InboxItem = { id: string; title: string; detail: string; href: string; tone: "warn" | "bad" | "info" | "brand"; at: string };

const TAKE = 8;
const DAY = 86_400_000;

/**
 * What waits on this admin, from what their role can act on: approvals they
 * may decide (not their own, not for their own role), open incidents, data
 * requests due within a week, urgent or high tickets past their SLA, and the
 * last week's AI budget alerts. Each read is bounded and uses an index;
 * nothing here is user content.
 */
export async function getAdminInbox(actor: AdminSessionActor, now = new Date()) {
  const [approvals, incidents, requests, tickets, budget] = await Promise.all([
    can(actor, "roles.manage")
      ? prisma.adminApprovalRequest.findMany({
        where: { status: "PENDING", requestedById: { not: actor.userId }, OR: [{ role: null }, { role: { key: { not: actor.roleKey } } }] },
        orderBy: { createdAt: "desc" }, take: TAKE, select: { id: true, summary: true, kind: true, createdAt: true },
      })
      : [],
    can(actor, "ops.incidents")
      ? prisma.incident.findMany({ where: { status: { not: "RESOLVED" } }, orderBy: { startedAt: "desc" }, take: TAKE, select: { id: true, title: true, severity: true, startedAt: true } })
      : [],
    can(actor, "privacy.requests")
      ? prisma.dataSubjectRequest.findMany({ where: { status: { in: ["RECEIVED", "VERIFIED", "APPROVED"] }, dueAt: { lte: new Date(now.getTime() + 7 * DAY) } }, orderBy: { dueAt: "asc" }, take: TAKE, select: { id: true, kind: true, dueAt: true, requestedAt: true } })
      : [],
    can(actor, "users.read")
      ? prisma.supportTicket.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS"] }, priority: { in: ["URGENT", "HIGH"] }, slaDueAt: { lte: now } }, orderBy: { slaDueAt: "asc" }, take: TAKE, select: { id: true, number: true, priority: true, slaDueAt: true } })
      : [],
    // The highest percentage reached is the one that matters; the rest are on the screen.
    can(actor, "ai.budget")
      ? prisma.aiBudgetAlert.findMany({ where: { createdAt: { gte: new Date(now.getTime() - 7 * DAY) } }, orderBy: [{ createdAt: "desc" }, { percent: "desc" }], take: 1, select: { id: true, percent: true, createdAt: true } })
      : [],
  ]);

  const items: InboxItem[] = [
    ...incidents.map((incident) => ({ id: `incident:${incident.id}`, title: `${incident.severity} · ${incident.title}`, detail: "Open incident", href: `/admin/incidents?incident=${incident.id}`, tone: incident.severity === "SEV1" || incident.severity === "SEV2" ? "bad" as const : "warn" as const, at: incident.startedAt.toISOString() })),
    ...approvals.map((approval) => ({ id: `approval:${approval.id}`, title: approval.summary, detail: "Awaiting your approval", href: "/admin/roles?tab=approvals", tone: "brand" as const, at: approval.createdAt.toISOString() })),
    ...requests.map((request) => ({ id: `dsr:${request.id}`, title: `Data ${request.kind.toLowerCase()} request`, detail: request.dueAt < now ? "Overdue" : "Due within 7 days", href: `/admin/security?tab=privacy`, tone: request.dueAt < now ? "bad" as const : "warn" as const, at: request.requestedAt.toISOString() })),
    ...tickets.map((ticket) => ({ id: `ticket:${ticket.id}`, title: `Ticket #${ticket.number} past SLA`, detail: `${ticket.priority.toLowerCase()} priority`, href: `/admin/support?ticket=${ticket.id}`, tone: ticket.priority === "URGENT" ? "bad" as const : "warn" as const, at: ticket.slaDueAt.toISOString() })),
    ...budget.map((alert) => ({ id: `budget:${alert.id}`, title: `Michael has used ${alert.percent}% of this month’s budget`, detail: "AI budget alert", href: "/admin/ai/usage", tone: alert.percent >= 100 ? "bad" as const : "warn" as const, at: alert.createdAt.toISOString() })),
  ];
  return { total: items.length, items };
}

/** The admin's open "view as" window, for the persistent banner. */
export async function activeImpersonation(actor: Pick<AdminSessionActor, "userId">, now = new Date()) {
  const session = await prisma.adminImpersonation.findFirst({
    where: { adminId: actor.userId, endedAt: null, expiresAt: { gt: now } },
    orderBy: { expiresAt: "desc" },
    select: { id: true, expiresAt: true, target: { select: { name: true, email: true } } },
  });
  return session ? { id: session.id, userLabel: session.target.name || session.target.email, expiresAt: session.expiresAt.toISOString() } : null;
}
