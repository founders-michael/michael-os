import { z } from "zod";

/**
 * Plans and subscriptions: the rules that do not need a database or a gateway. Pure.
 *
 * Prices include GST and are kept in paise. A plan's key never changes once made (limits, usage records and the
 * gateway refer to it). A subscription entitles its plan while it is paid for, in a trial, or cancelled but not
 * yet at the end of what was paid; everything else is the free plan. Plan changes between paid plans start when
 * the current period ends, so nobody pays twice for the same days and no refund is owed.
 */

export const INTERVALS = [
  { key: "MONTHLY", label: "Monthly", per: "month", months: 1, cycles: 120 },
  { key: "YEARLY", label: "Yearly", per: "year", months: 12, cycles: 10 },
] as const;
export type BillingInterval = (typeof INTERVALS)[number]["key"];
export const intervalOf = (key: BillingInterval) => INTERVALS.find((item) => item.key === key)!;

export const PLAN_KEY_PATTERN = /^[a-z][a-z0-9-]{1,11}$/;
export const MAX_PRICE_INR = 100_000;
export const MAX_TRIAL_DAYS = 90;
export const MAX_HIGHLIGHTS = 8;
/** A renewal the gateway is still retrying keeps the plan this long past the period's end. */
export const RENEWAL_GRACE_DAYS = 3;
/** An unfinished checkout stops blocking a new one after this. */
export const CHECKOUT_MINUTES = 30;

const DAY = 86_400_000;

export const planKeySchema = z.string().trim().toLowerCase().regex(PLAN_KEY_PATTERN, "Use 2 to 12 small letters, numbers or hyphens, starting with a letter.");
const rupees = z.number().int("Use whole rupees.").min(0).max(MAX_PRICE_INR, `Keep a price to ₹${MAX_PRICE_INR.toLocaleString("en-IN")} or less.`);

/** What an admin sets on a plan. The key is given only when creating one. */
export const planFieldsSchema = z.object({
  name: z.string().trim().min(1, "Give the plan a name.").max(40),
  tagline: z.string().trim().max(160),
  highlights: z.array(z.string().trim().min(1).max(80)).max(MAX_HIGHLIGHTS),
  monthlyInr: rupees,
  yearlyInr: rupees,
  trialDays: z.number().int().min(0).max(MAX_TRIAL_DAYS),
  featured: z.boolean(),
  available: z.boolean(),
}).strict();
export type PlanFields = z.infer<typeof planFieldsSchema>;

/** Why these fields cannot be saved, or null. `isFree` is the one plan everyone without a subscription is on. */
export function planProblem(fields: PlanFields, isFree: boolean): string | null {
  if (isFree) {
    if (fields.monthlyInr !== 0 || fields.yearlyInr !== 0) return "The free plan has no price.";
    if (fields.trialDays !== 0) return "The free plan has no trial.";
    if (!fields.available) return "The free plan is always offered: it is where everyone without a subscription is.";
    return null;
  }
  if (fields.monthlyInr === 0 && fields.yearlyInr === 0) return "Give a monthly price, a yearly price, or both.";
  if (fields.monthlyInr > 0 && fields.yearlyInr > fields.monthlyInr * 12) return "A yearly price above twelve monthly payments would never be chosen.";
  return null;
}

export const planNameTaken = (name: string, others: readonly { name: string }[]) => others.some((plan) => plan.name.trim().toLowerCase() === name.trim().toLowerCase());

/** 0 means "not offered" for that interval. */
export const offered = (amountPaise: number | null | undefined) => typeof amountPaise === "number" && amountPaise > 0;

/** A price as a month's share: what MRR counts. */
export const monthlyEquivalentPaise = (amountPaise: number, interval: BillingInterval) => Math.round(amountPaise / intervalOf(interval).months);

/** What a yearly price saves against twelve monthly ones, 0 to 1. */
export const yearlySaving = (monthlyPaise: number, yearlyPaise: number) => (monthlyPaise > 0 && yearlyPaise > 0 ? Math.max(0, 1 - yearlyPaise / (monthlyPaise * 12)) : 0);

/** The end of one billing period from `start`, by calendar month, held to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addInterval(start: Date, interval: BillingInterval) {
  const months = intervalOf(interval).months;
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, last));
  return end;
}

export const addDays = (start: Date, days: number) => new Date(start.getTime() + days * DAY);

// ---------------------------------------------------------------- subscriptions

export const SUBSCRIPTION_STATUSES = ["CREATED", "AUTHENTICATED", "ACTIVE", "PENDING", "HALTED", "CANCELLED", "COMPLETED", "EXPIRED"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
/** Not finished: the partial unique index allows one of these per person, scheduled changes aside. */
export const OPEN_STATUSES = ["CREATED", "AUTHENTICATED", "ACTIVE", "PENDING", "HALTED"] as const satisfies readonly SubscriptionStatus[];
export const isOpen = (status: SubscriptionStatus) => (OPEN_STATUSES as readonly string[]).includes(status);

export type SubscriptionFacts = {
  status: SubscriptionStatus;
  scheduled: boolean;
  startsAt: Date | null;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
};

/** Whether this subscription gives its plan at `now`. */
export function entitles(row: SubscriptionFacts, now: Date) {
  if (row.scheduled) return false;
  const at = now.getTime();
  if (row.status === "AUTHENTICATED") return row.trialEndsAt !== null && row.trialEndsAt.getTime() > at;
  if (row.status !== "ACTIVE" && row.status !== "PENDING") return false;
  if (!row.currentPeriodEnd) return true;
  const end = row.currentPeriodEnd.getTime();
  return row.cancelAtPeriodEnd ? end > at : end + RENEWAL_GRACE_DAYS * DAY > at;
}

/** The plan someone is on: the subscription that entitles, else the free plan. */
export function entitledPlanKey<T extends SubscriptionFacts & { planKey: string }>(rows: readonly T[], freeKey: string, now: Date) {
  return rows.find((row) => entitles(row, now))?.planKey ?? freeKey;
}

/** Whether someone has had a trial on any plan before. One trial per person. */
export const hadTrial = (rows: readonly { trialEndsAt: Date | null }[]) => rows.some((row) => row.trialEndsAt !== null);

/** When a paid period, or a trial, ends: where a plan change or a cancellation takes effect. */
export const periodEnd = (row: Pick<SubscriptionFacts, "trialEndsAt" | "currentPeriodEnd" | "status">) => (row.status === "AUTHENTICATED" ? row.trialEndsAt : row.currentPeriodEnd);

export type PlanChoice =
  | { kind: "current" }
  | { kind: "subscribe"; trialDays: number }
  | { kind: "switch"; startsAt: Date }
  | { kind: "cancel"; endsAt: Date | null }
  | { kind: "unavailable"; reason: string };

/**
 * What choosing `target` at `interval` does for someone whose entitling subscription is `current` (null on the
 * free plan). A subscription whose renewal failed (PENDING, HALTED) is replaced now, without a trial.
 */
export function planChoice(input: {
  current: (SubscriptionFacts & { planKey: string; interval: BillingInterval }) | null;
  target: { key: string; isFree: boolean; available: boolean; retired: boolean; trialDays: number; amountPaise: number | null };
  interval: BillingInterval;
  hadTrial: boolean;
  now: Date;
}): PlanChoice {
  const { current, target } = input;
  if (target.isFree) {
    if (!current) return { kind: "current" };
    return { kind: "cancel", endsAt: current.status === "AUTHENTICATED" ? input.now : periodEnd(current) };
  }
  if (current && current.planKey === target.key && current.interval === input.interval && !current.cancelAtPeriodEnd) return { kind: "current" };
  if (target.retired || !target.available) return { kind: "unavailable", reason: "This plan is no longer offered." };
  if (!offered(target.amountPaise)) return { kind: "unavailable", reason: `This plan is not offered ${input.interval === "MONTHLY" ? "monthly" : "yearly"}.` };
  const end = current ? periodEnd(current) : null;
  if (current && (current.status === "ACTIVE" || current.status === "AUTHENTICATED") && end && end.getTime() > input.now.getTime()) return { kind: "switch", startsAt: end };
  return { kind: "subscribe", trialDays: current || input.hadTrial ? 0 : target.trialDays };
}

export const STATUS_WORDS: Record<SubscriptionStatus, string> = {
  CREATED: "Waiting for checkout", AUTHENTICATED: "Approved", ACTIVE: "Active", PENDING: "Payment being retried", HALTED: "Payments stopped",
  CANCELLED: "Cancelled", COMPLETED: "Finished", EXPIRED: "Checkout not finished",
};

/** The words for a subscription's state, for the person and for admins. */
export function statusLabel(row: SubscriptionFacts, now: Date) {
  if (row.scheduled) return "Starts when the current plan ends";
  if (row.status === "AUTHENTICATED" && row.trialEndsAt && row.trialEndsAt.getTime() > now.getTime()) return "Trial";
  if (row.status === "ACTIVE" && row.cancelAtPeriodEnd) return "Ends at period end";
  return STATUS_WORDS[row.status];
}

// ---------------------------------------------------------------- revenue

/** MRR from subscriptions that are paying now (a trial pays nothing yet), GST included, in paise. */
export function mrrPaise(rows: readonly (SubscriptionFacts & { amountPaise: number; interval: BillingInterval })[], now: Date) {
  return rows.filter((row) => entitles(row, now) && row.status !== "AUTHENTICATED").reduce((sum, row) => sum + monthlyEquivalentPaise(row.amountPaise, row.interval), 0);
}

// ---------------------------------------------------------------- gateway events

/** A gateway webhook reduced to what we keep: ids, states, times and amounts. No card, UPI or bank detail. */
export type GatewayEvent = {
  id: string;
  type: string;
  subscription: { gatewayId: string; status: SubscriptionStatus | null; currentStart: Date | null; currentEnd: Date | null; endedAt: Date | null } | null;
  payment: { gatewayId: string; amountPaise: number; status: "CAPTURED" | "FAILED" | "REFUNDED"; method: string | null; failure: string | null } | null;
};

const GATEWAY_STATUS: Record<string, SubscriptionStatus> = {
  created: "CREATED", authenticated: "AUTHENTICATED", active: "ACTIVE", pending: "PENDING", halted: "HALTED", cancelled: "CANCELLED", completed: "COMPLETED", expired: "EXPIRED",
};
export const gatewayStatus = (value: unknown) => (typeof value === "string" ? GATEWAY_STATUS[value] ?? null : null);

const METHODS: Record<string, string> = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet", emandate: "Bank mandate", nach: "NACH", bank_transfer: "Bank transfer" };
/** Every name a payment's method can be stored as, for the console's filter. */
export const METHOD_NAMES = [...new Set([...Object.values(METHODS), "Other"])];
/** The method's name only. */
export const methodName = (value: unknown) => (typeof value === "string" ? METHODS[value] ?? "Other" : null);

const FAILURES: Record<string, string> = {
  insufficient_funds: "Not enough balance", payment_timed_out: "The payment timed out", payment_cancelled: "Cancelled by the payer",
  card_expired: "Card expired", incorrect_pin: "Wrong PIN", transaction_declined: "Declined by the bank", payment_declined: "Declined by the bank",
  authentication_failed: "Approval failed", mandate_not_active: "The mandate is not active", debit_instrument_blocked: "Account blocked for payments",
};
/** A failure as our own words, from the gateway's reason code; its free text is never kept. */
export const failureWords = (reason: unknown) => (typeof reason === "string" && FAILURES[reason] ? FAILURES[reason]! : "Payment failed");

const seconds = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? new Date(value * 1000) : null);
const text = (value: unknown, max = 64) => (typeof value === "string" && value.length > 0 && value.length <= max ? value : null);
const object = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);

/** A Razorpay webhook body as a GatewayEvent, or null when it is not one we act on. */
export function readRazorpayEvent(eventId: string, body: unknown): GatewayEvent | null {
  const root = object(body);
  const type = text(root?.event, 60);
  if (!root || !type) return null;
  const payload = object(root.payload);
  const sub = object(object(payload?.subscription)?.entity);
  const pay = object(object(payload?.payment)?.entity);
  const subscription = sub && text(sub.id) ? {
    gatewayId: text(sub.id)!, status: gatewayStatus(sub.status), currentStart: seconds(sub.current_start), currentEnd: seconds(sub.current_end), endedAt: seconds(sub.ended_at),
  } : null;
  let payment: GatewayEvent["payment"] = null;
  if (pay && text(pay.id) && typeof pay.amount === "number") {
    const refunded = type.startsWith("refund.") || pay.status === "refunded" || (typeof pay.amount_refunded === "number" && pay.amount_refunded > 0);
    const status = refunded ? "REFUNDED" : pay.status === "captured" ? "CAPTURED" : pay.status === "failed" ? "FAILED" : null;
    if (status) payment = { gatewayId: text(pay.id)!, amountPaise: Math.max(0, Math.round(pay.amount)), status, method: methodName(pay.method), failure: status === "FAILED" ? failureWords(pay.error_reason) : null };
  }
  if (!subscription && !payment) return null;
  return { id: eventId, type, subscription, payment };
}

export type SubscriptionPatch = Partial<{
  status: SubscriptionStatus; scheduled: boolean; currentPeriodStart: Date; currentPeriodEnd: Date; endedAt: Date; cancelAtPeriodEnd: boolean;
}>;

/**
 * How a subscription event changes our row. Never moves a finished subscription back to open: a late or
 * repeated delivery of an older event cannot undo a cancellation.
 */
export function subscriptionPatch(current: { status: SubscriptionStatus }, event: GatewayEvent, now: Date): SubscriptionPatch | null {
  const sub = event.subscription;
  if (!sub?.status) return null;
  if (!isOpen(current.status) && isOpen(sub.status)) return null;
  const patch: SubscriptionPatch = { status: sub.status };
  if (sub.status === "ACTIVE") patch.scheduled = false;
  if (sub.currentStart) patch.currentPeriodStart = sub.currentStart;
  if (sub.currentEnd) patch.currentPeriodEnd = sub.currentEnd;
  if (!isOpen(sub.status)) patch.endedAt = sub.endedAt ?? now;
  return patch;
}

// ---------------------------------------------------------------- requests

export const billingQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }).strict();
export const checkoutSchema = z.object({ plan: planKeySchema, interval: z.enum(["MONTHLY", "YEARLY"]) }).strict();
const gatewayId = z.string().min(4).max(64).regex(/^[A-Za-z0-9_]+$/);
export const confirmCheckoutSchema = z.object({ subscriptionId: z.string().min(1).max(40).regex(/^[a-z0-9]+$/), paymentId: gatewayId, signature: z.string().regex(/^[0-9a-f]{64}$/i) }).strict();
export const testCheckoutSchema = z.object({ subscriptionId: z.string().min(1).max(40).regex(/^[a-z0-9]+$/), outcome: z.enum(["paid", "failed"]) }).strict();

// ---------------------------------------------------------------- words for screens

/** ₹299, ₹2,990, or ₹299.50 when there are paise. Indian digit grouping. */
export function formatRupees(amountPaise: number) {
  const fraction = amountPaise % 100 !== 0;
  return `₹${(amountPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: fraction ? 2 : 0, maximumFractionDigits: fraction ? 2 : 0 })}`;
}

/** 16 Jan 2027, on the person's own calendar. */
export const formatBillingDate = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
