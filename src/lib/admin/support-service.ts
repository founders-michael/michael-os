import "server-only";

import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { buildBrandedEmail } from "@/lib/reminder-email";
import { sendEmail } from "@/lib/email-sender";
import { getApplicationOrigin } from "@/lib/organization-invitation-delivery";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { adminRefusal } from "@/lib/admin/admin-errors";
import { describeUserAgent } from "@/lib/admin/user-dto";
import { can } from "@/lib/admin/permissions";
import {
  ACTIVE_STATUSES, slaDue, slaState, TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUS_LABEL, TICKET_STATUSES, ticketChange, ticketSearch, UNRESOLVED_STATUSES,
} from "@/lib/admin/support-model";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { DateRange } from "@/lib/admin/date-range";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Support tickets. A ticket holds what someone wrote to support, which is the
 * one thing the console may show in full; everything about their account stays
 * counts and states. No inbound mailbox is connected, so an admin logs each
 * message a person sends; answers go out by email.
 */
const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });

export const TICKET_VIEWS = ["open", "waiting", "mine", "done", "all"] as const;
export type TicketView = (typeof TICKET_VIEWS)[number];

export const ticketsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  view: z.enum(TICKET_VIEWS).default("open"),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  category: z.enum(TICKET_CATEGORIES).optional(),
  q: z.string().trim().max(120).optional(),
});
export type TicketsQuery = z.infer<typeof ticketsQuerySchema>;

const VIEW_WHERE: Record<TicketView, (actorId: string) => Prisma.SupportTicketWhereInput> = {
  open: () => ({ status: { in: [...ACTIVE_STATUSES] } }),
  waiting: () => ({ status: "WAITING" }),
  mine: (actorId) => ({ assigneeId: actorId, status: { in: [...UNRESOLVED_STATUSES] } }),
  done: () => ({ status: { in: ["RESOLVED", "CLOSED"] } }),
  all: () => ({}),
};

async function emailsOf(ids: ReadonlyArray<string | null>) {
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.filter((id): id is string => Boolean(id)))] } }, select: { id: true, email: true } });
  return new Map(people.map((person) => [person.id, person.email]));
}

export async function listTickets(actor: Pick<AdminSessionActor, "userId">, query: TicketsQuery, now = new Date()) {
  const search = ticketSearch(query.q);
  const where: Prisma.SupportTicketWhereInput = {
    // A search looks everywhere: someone typing a ticket number should not have to guess its tab.
    ...(search ? {} : VIEW_WHERE[query.view](actor.userId)),
    priority: query.priority, category: query.category,
    ...(search && "number" in search ? { number: search.number } : search && "email" in search ? { requesterEmail: { contains: search.email, mode: "insensitive" } } : search ? { subject: { contains: search.subject, mode: "insensitive" } } : {}),
  };
  const urgentFirst = !search && (query.view === "open" || query.view === "mine");
  const [total, rows] = await Promise.all([
    prisma.supportTicket.count({ where }),
    prisma.supportTicket.findMany({
      where, orderBy: urgentFirst ? [{ slaDueAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "asc" }], skip: (query.page - 1) * query.limit, take: query.limit,
      select: { id: true, number: true, userId: true, requesterEmail: true, subject: true, category: true, priority: true, status: true, assigneeId: true, slaDueAt: true, resolvedAt: true, createdAt: true },
    }),
  ]);
  const emails = await emailsOf(rows.map((row) => row.assigneeId));
  return {
    page: query.page, limit: query.limit, total,
    rows: rows.map((row) => ({ ...row, assignee: row.assigneeId ? emails.get(row.assigneeId) ?? "a removed admin" : null, sla: slaState(row, now), slaDueAt: row.slaDueAt.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString() })),
  };
}
export type TicketRow = Awaited<ReturnType<typeof listTickets>>["rows"][number];

export async function ticketSummary(actor: Pick<AdminSessionActor, "userId">, range: Pick<DateRange, "from" | "to">, now = new Date()) {
  const [byStatus, high, late, mine, resolved, total] = await Promise.all([
    prisma.supportTicket.groupBy({ by: ["status"], where: { status: { in: [...UNRESOLVED_STATUSES] } }, _count: true }),
    prisma.supportTicket.count({ where: { status: { in: [...ACTIVE_STATUSES] }, priority: { in: ["URGENT", "HIGH"] } } }),
    prisma.supportTicket.count({ where: { status: { in: [...ACTIVE_STATUSES] }, slaDueAt: { lt: now } } }),
    prisma.supportTicket.count({ where: { assigneeId: actor.userId, status: { in: [...UNRESOLVED_STATUSES] } } }),
    prisma.supportTicket.findMany({ where: { createdAt: { gte: new Date(range.from.getTime() - 90 * 86_400_000) }, resolvedAt: { gte: range.from, lt: range.to } }, orderBy: { createdAt: "desc" }, take: 2_000, select: { createdAt: true, resolvedAt: true, slaDueAt: true, firstResponseAt: true } }),
    prisma.supportTicket.count(),
  ]);
  const count = (status: string) => byStatus.find((row) => row.status === status)?._count ?? 0;
  const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
  return {
    open: count("OPEN"), inProgress: count("IN_PROGRESS"), waiting: count("WAITING"), high, late, mine, total,
    resolved: resolved.length,
    withinLimit: resolved.length ? resolved.filter((row) => row.resolvedAt! <= row.slaDueAt).length / resolved.length : null,
    firstResponseMs: mean(resolved.flatMap((row) => (row.firstResponseAt ? [row.firstResponseAt.getTime() - row.createdAt.getTime()] : []))),
    resolveMs: mean(resolved.map((row) => row.resolvedAt!.getTime() - row.createdAt.getTime())),
  };
}

/** Who a ticket can be assigned to: the admins whose role answers tickets. */
export async function supportAgents() {
  const admins = await prisma.adminAssignment.findMany({
    where: { role: { OR: [{ key: "SUPER_ADMIN" }, { permissions: { has: "support.manage" } }] }, user: { suspension: { is: null } } },
    orderBy: { user: { email: "asc" } }, take: 200, select: { userId: true, user: { select: { email: true } } },
  });
  return admins.map((admin) => ({ id: admin.userId, email: admin.user.email }));
}

/** One ticket: the conversation, where it stands, what changed, and what we can say about the account without opening anything in it. */
export async function getTicket(id: string, now = new Date()) {
  const ticket = await prisma.supportTicket.findUnique({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" }, take: 200 } } });
  if (!ticket) return null;
  const [emails, history, account] = await Promise.all([
    emailsOf([ticket.assigneeId, ...ticket.messages.map((message) => message.authorId)]),
    prisma.adminAuditLog.findMany({ where: { targetType: "ticket", targetId: id, result: "SUCCESS", occurredAt: { gte: ticket.createdAt } }, orderBy: { id: "desc" }, take: 30, select: { id: true, occurredAt: true, actorEmail: true, action: true, details: true } }),
    ticket.userId ? prisma.user.findUnique({
      where: { id: ticket.userId },
      select: {
        id: true, emailVerified: true, createdAt: true, suspension: { select: { suspendedAt: true } }, profile: { select: { onboardingCompleted: true, timeZone: true } },
        accounts: { select: { providerId: true } }, adminAssignment: { select: { userId: true } },
        sessions: { orderBy: { updatedAt: "desc" }, take: 3, select: { updatedAt: true, userAgent: true } },
        _count: { select: { tasks: true, goals: true, habits: true, aiConversations: true, supportTickets: true } },
      },
    }) : null,
  ]);
  const name = (userId: string | null) => (userId ? emails.get(userId) ?? "a removed admin" : null);
  return {
    id: ticket.id, number: ticket.number, subject: ticket.subject, requesterEmail: ticket.requesterEmail, userId: ticket.userId, category: ticket.category, priority: ticket.priority, status: ticket.status,
    assigneeId: ticket.assigneeId, assignee: name(ticket.assigneeId), sla: slaState(ticket, now), slaDueAt: ticket.slaDueAt.toISOString(), createdAt: ticket.createdAt.toISOString(),
    firstResponseAt: ticket.firstResponseAt?.toISOString() ?? null, resolvedAt: ticket.resolvedAt?.toISOString() ?? null, resolution: ticket.resolution,
    messages: ticket.messages.map((message) => ({ id: message.id, kind: message.kind, body: message.body, delivery: message.delivery, by: message.kind === "USER_MESSAGE" ? ticket.requesterEmail : name(message.authorId), at: message.createdAt.toISOString() })),
    history: history.map((row) => ({ id: row.id.toString(), at: row.occurredAt.toISOString(), by: row.actorEmail ?? "system", action: row.action, status: statusOf(row.details) })),
    account: account ? {
      verified: account.emailVerified, joinedAt: account.createdAt.toISOString(), suspended: Boolean(account.suspension), isAdmin: Boolean(account.adminAssignment), onboarded: Boolean(account.profile?.onboardingCompleted), timeZone: account.profile?.timeZone ?? null,
      signIn: [...new Set(account.accounts.map((item) => item.providerId))], lastActiveAt: account.sessions[0]?.updatedAt.toISOString() ?? null, devices: [...new Set(account.sessions.map((session) => describeUserAgent(session.userAgent)))],
      counts: { tasks: account._count.tasks, goals: account._count.goals, habits: account._count.habits, conversations: account._count.aiConversations, tickets: account._count.supportTickets },
    } : null,
  };
}
export type TicketDetail = NonNullable<Awaited<ReturnType<typeof getTicket>>>;

const statusOf = (details: Prisma.JsonValue) => (details && typeof details === "object" && !Array.isArray(details) && typeof details.status === "string" ? TICKET_STATUS_LABEL[details.status as keyof typeof TICKET_STATUS_LABEL] ?? null : null);

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
export const createTicketSchema = z.object({
  requesterEmail: z.email().max(320).transform((value) => value.toLowerCase()), subject: text(4, 200), category: z.enum(TICKET_CATEGORIES), priority: z.enum(TICKET_PRIORITIES), message: text(4, 4000), assigneeId: z.string().min(1).max(64).nullable().default(null),
}).strict();

async function assertAgent(tx: Prisma.TransactionClient, assigneeId: string | null | undefined) {
  if (!assigneeId) return;
  const agent = await tx.adminAssignment.findUnique({ where: { userId: assigneeId }, select: { role: { select: { key: true, permissions: true } } } });
  if (!agent || (agent.role.key !== "SUPER_ADMIN" && !can({ permissions: agent.role.permissions }, "support.manage"))) throw adminRefusal.invalid("The assignee must be an admin who answers tickets.");
}

/** Logs a message someone sent to support as a ticket, linked to their account when the address has one. */
export async function createTicket(actor: AdminSessionActor, input: z.infer<typeof createTicketSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    await assertAgent(tx, input.assigneeId);
    const now = new Date();
    const account = await tx.user.findUnique({ where: { email: input.requesterEmail }, select: { id: true } });
    const ticket = await tx.supportTicket.create({
      data: {
        userId: account?.id ?? null, requesterEmail: input.requesterEmail, subject: input.subject, category: input.category, priority: input.priority, assigneeId: input.assigneeId, slaDueAt: slaDue(now, input.priority), createdAt: now,
        messages: { create: { kind: "USER_MESSAGE", body: input.message, createdAt: now } },
      },
      select: { id: true, number: true },
    });
    await writeAudit(tx, { actor: actorOf(actor), action: "support.ticket.create", category: "support", result: "SUCCESS", targetType: "ticket", targetId: ticket.id, details: { number: ticket.number, priority: input.priority, category: input.category, linked: Boolean(account), status: "OPEN" }, meta });
    return ticket;
  });
}

/** A field left out stays as it is now, so a page opened before a colleague's change cannot undo it. */
export const updateTicketSchema = z.object({
  status: z.enum(TICKET_STATUSES).optional(), priority: z.enum(TICKET_PRIORITIES).optional(), category: z.enum(TICKET_CATEGORIES).optional(), assigneeId: z.string().min(1).max(64).nullable().optional(), resolution: text(0, 1000).optional(),
}).strict().refine((value) => Object.values(value).some((item) => item !== undefined), "Change something first.");

export async function updateTicket(actor: AdminSessionActor, id: string, input: z.infer<typeof updateTicketSchema>, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const current = await tx.supportTicket.findUnique({ where: { id }, select: { status: true, priority: true, category: true, assigneeId: true, slaDueAt: true, waitingSince: true, resolvedAt: true, resolution: true } });
    if (!current) throw adminRefusal.notFound("That ticket");
    if (input.assigneeId !== undefined && input.assigneeId !== current.assigneeId) await assertAgent(tx, input.assigneeId);
    const change = ticketChange(current, input, new Date());
    if (!change.ok) throw adminRefusal.invalid(change.message);
    const assigneeId = input.assigneeId === undefined ? current.assigneeId : input.assigneeId;
    await tx.supportTicket.update({ where: { id }, data: { ...change.next, category: input.category ?? current.category, assigneeId, resolution: change.next.resolvedAt ? input.resolution?.trim() || current.resolution : null } });
    const solvedNow = change.next.status === "RESOLVED" && current.status !== "RESOLVED";
    const action = solvedNow ? "support.ticket.resolve" : change.next.status !== current.status ? "support.ticket.status" : assigneeId !== current.assigneeId ? "support.ticket.assign" : "support.ticket.update";
    await writeAudit(tx, { actor: actorOf(actor), action, category: "support", result: "SUCCESS", targetType: "ticket", targetId: id, details: { status: change.next.status, priority: change.next.priority, assigneeChanged: assigneeId !== current.assigneeId }, meta });
    return { id, status: change.next.status };
  });
}

export const messageSchema = z.object({ kind: z.enum(["AGENT_REPLY", "INTERNAL_NOTE", "USER_MESSAGE"]), body: text(2, 4000), wait: z.boolean().default(true) }).strict();

/**
 * Adds to the conversation. An answer is saved first and then emailed, so a
 * failed send is visible and can be sent again, never lost. The person's own
 * message puts a waiting or solved ticket back in our hands.
 */
export async function addMessage(actor: AdminSessionActor, id: string, input: z.infer<typeof messageSchema>, meta: RequestMeta) {
  const saved = await adminTransaction(async (tx) => {
    const current = await tx.supportTicket.findUnique({ where: { id }, select: { status: true, priority: true, slaDueAt: true, waitingSince: true, resolvedAt: true, firstResponseAt: true, assigneeId: true, resolution: true } });
    if (!current) throw adminRefusal.notFound("That ticket");
    if (input.kind === "AGENT_REPLY" && current.status === "CLOSED") throw adminRefusal.conflict("This ticket is closed. Reopen it to answer.");
    const now = new Date();
    const solved = current.status === "RESOLVED" || current.status === "CLOSED";
    const status = input.kind === "USER_MESSAGE" ? (solved ? "OPEN" as const : current.status === "WAITING" ? "IN_PROGRESS" as const : undefined)
      : input.kind === "AGENT_REPLY" && !solved ? (input.wait ? "WAITING" as const : current.status === "OPEN" ? "IN_PROGRESS" as const : undefined) : undefined;
    const change = ticketChange(current, { status }, now);
    if (!change.ok) throw adminRefusal.invalid(change.message);
    const message = await tx.supportTicketMessage.create({ data: { ticketId: id, kind: input.kind, authorId: input.kind === "USER_MESSAGE" ? null : actor.userId, body: input.body, delivery: input.kind === "AGENT_REPLY" ? "SENDING" : null, createdAt: now }, select: { id: true } });
    await tx.supportTicket.update({ where: { id }, data: { ...change.next, firstResponseAt: input.kind === "AGENT_REPLY" ? current.firstResponseAt ?? now : current.firstResponseAt, assigneeId: input.kind === "AGENT_REPLY" ? current.assigneeId ?? actor.userId : current.assigneeId, resolution: change.next.resolvedAt ? current.resolution : null } });
    // The words stay in the ticket; the audit log says only that they were written.
    await writeAudit(tx, { actor: actorOf(actor), action: input.kind === "AGENT_REPLY" ? "support.ticket.reply" : input.kind === "INTERNAL_NOTE" ? "support.ticket.note" : "support.ticket.customer_message", category: "support", result: "SUCCESS", targetType: "ticket", targetId: id, details: { status: change.next.status }, meta });
    return message;
  });
  return input.kind === "AGENT_REPLY" ? { id: saved.id, delivery: await deliverReply(id, saved.id) } : { id: saved.id, delivery: null };
}

/** Emails one saved answer and records whether the mail provider took it. */
async function deliverReply(ticketId: string, messageId: string): Promise<"SENT" | "FAILED"> {
  const [message, settings] = await Promise.all([
    prisma.supportTicketMessage.findFirst({ where: { id: messageId, ticketId, kind: "AGENT_REPLY" }, select: { body: true, ticket: { select: { number: true, subject: true, requesterEmail: true, user: { select: { name: true, profile: { select: { preferredName: true } } } } } } } }),
    getPlatformSettings(),
  ]);
  const origin = getApplicationOrigin();
  let accepted = false;
  if (message && origin) {
    const { ticket } = message;
    try {
      const email = await buildBrandedEmail("supportReply", {
        greetingName: ticket.user?.profile?.preferredName || ticket.user?.name.split(" ")[0] || null, values: { ticketSubject: ticket.subject, reply: message.body }, url: origin, settingsUrl: `${origin}/settings/notifications`,
      });
      accepted = (await sendEmail({ to: ticket.requesterEmail, ...email, subject: `${email.subject} [#${ticket.number}]`.slice(0, 240), replyTo: settings.supportEmail })).accepted;
    } catch { console.error("[support] A reply could not be emailed."); }
  }
  const delivery = accepted ? "SENT" as const : "FAILED" as const;
  await prisma.supportTicketMessage.updateMany({ where: { id: messageId, ticketId }, data: { delivery } });
  return delivery;
}

/** Sends an answer whose email failed once more. Claimed first, so two clicks cannot send it twice. */
export async function resendReply(actor: AdminSessionActor, ticketId: string, messageId: string, meta: RequestMeta) {
  await adminTransaction(async (tx) => {
    const { count } = await tx.supportTicketMessage.updateMany({ where: { id: messageId, ticketId, kind: "AGENT_REPLY", delivery: "FAILED" }, data: { delivery: "SENDING" } });
    if (count === 0) throw adminRefusal.conflict("That answer was already sent, or is being sent now.");
    await writeAudit(tx, { actor: actorOf(actor), action: "support.ticket.resend", category: "support", result: "SUCCESS", targetType: "ticket", targetId: ticketId, meta });
  });
  return { id: messageId, delivery: await deliverReply(ticketId, messageId) };
}
