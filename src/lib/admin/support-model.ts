/**
 * Support ticket rules: how fast each priority must be solved, what a change
 * may do, and where a ticket stands against its time limit. Pure.
 */
export const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING", "RESOLVED", "CLOSED"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", WAITING: "Waiting on customer", RESOLVED: "Resolved", CLOSED: "Closed" };
/** Statuses where we still owe the person something. */
export const ACTIVE_STATUSES = ["OPEN", "IN_PROGRESS"] as const satisfies readonly TicketStatus[];
export const UNRESOLVED_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING"] as const satisfies readonly TicketStatus[];

export const TICKET_PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = { URGENT: "Urgent", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };

export const TICKET_CATEGORIES = ["ACCOUNT", "BILLING", "BUG", "FEATURE_REQUEST", "AI", "PRIVACY", "OTHER"] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export const TICKET_CATEGORY_LABEL: Record<TicketCategory, string> = { ACCOUNT: "Account", BILLING: "Billing", BUG: "Something broken", FEATURE_REQUEST: "Feature request", AI: "Michael", PRIVACY: "Privacy", OTHER: "Other" };

const HOUR = 3_600_000;
/** Hours from opening to solved. The clock stops while we wait for the person. */
export const SLA_HOURS: Record<TicketPriority, number> = { URGENT: 4, HIGH: 12, MEDIUM: 24, LOW: 72 };
export const slaDue = (from: Date, priority: TicketPriority) => new Date(from.getTime() + SLA_HOURS[priority] * HOUR);

type State = { status: TicketStatus; priority: TicketPriority; slaDueAt: Date; waitingSince: Date | null; resolvedAt: Date | null };
export type TicketChange = { status: TicketStatus; priority: TicketPriority; slaDueAt: Date; waitingSince: Date | null; resolvedAt: Date | null };

/**
 * What a change of status or priority records. Time spent waiting on the
 * person is added to the limit; a new priority moves the limit by the
 * difference between the two; reopening starts a fresh one. Solving needs a
 * written resolution, and only a solved ticket can be closed.
 */
export function ticketChange(current: State, input: { status?: TicketStatus; priority?: TicketPriority; resolution?: string }, now: Date):
  { ok: true; next: TicketChange } | { ok: false; message: string } {
  const status = input.status ?? current.status;
  const priority = input.priority ?? current.priority;
  const wasDone = current.status === "RESOLVED" || current.status === "CLOSED";
  const isDone = status === "RESOLVED" || status === "CLOSED";
  if (status === "CLOSED" && current.status !== "CLOSED" && current.status !== "RESOLVED") return { ok: false, message: "Resolve the ticket before closing it." };
  if (status === "RESOLVED" && !wasDone && (input.resolution?.trim().length ?? 0) < 10) return { ok: false, message: "Write how it was solved (at least 10 characters)." };
  if (isDone && priority !== current.priority) return { ok: false, message: "The priority of a solved ticket cannot change. Reopen it first." };
  if (wasDone && !isDone) return { ok: true, next: { status, priority, slaDueAt: slaDue(now, priority), waitingSince: status === "WAITING" ? now : null, resolvedAt: null } };

  let due = current.slaDueAt.getTime() + (SLA_HOURS[priority] - SLA_HOURS[current.priority]) * HOUR;
  let waitingSince = current.waitingSince;
  if (current.status === "WAITING" && status !== "WAITING") { due += waitingSince ? Math.max(0, now.getTime() - waitingSince.getTime()) : 0; waitingSince = null; }
  if (status === "WAITING" && current.status !== "WAITING") waitingSince = now;
  return { ok: true, next: { status, priority, slaDueAt: new Date(due), waitingSince, resolvedAt: isDone ? current.resolvedAt ?? now : null } };
}

export type SlaState = "done" | "late" | "waiting" | "soon" | "ok";
export function slaState(ticket: { status: TicketStatus; priority: TicketPriority; slaDueAt: Date; resolvedAt: Date | null }, now: Date): { state: SlaState; met: boolean | null } {
  if (ticket.resolvedAt) return { state: "done", met: ticket.resolvedAt <= ticket.slaDueAt };
  if (ticket.status === "WAITING") return { state: "waiting", met: null };
  const left = ticket.slaDueAt.getTime() - now.getTime();
  if (left <= 0) return { state: "late", met: false };
  return { state: left <= Math.min(2 * HOUR, SLA_HOURS[ticket.priority] * HOUR * 0.25) ? "soon" : "ok", met: null };
}

/** What a search box value means: "#1042" or "1042" a ticket number, an address an email, anything else words in the subject. */
export function ticketSearch(text: string | undefined): { number: number } | { email: string } | { subject: string } | null {
  const value = text?.trim();
  if (!value) return null;
  const number = value.match(/^#?(\d{1,9})$/);
  if (number) return { number: Number(number[1]) };
  return value.includes("@") ? { email: value.toLowerCase() } : { subject: value };
}
