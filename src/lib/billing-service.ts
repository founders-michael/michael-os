import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { DomainError } from "@/lib/domain-error";
import { getCached, invalidateCacheTags } from "@/lib/server-cache";
import { cacheTtlSeconds, lifestyleInvalidationTags, resourceCacheTags } from "@/lib/resource-cache";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { catalogSelect, freePlanOf, getPlanCatalog, offeredPlans, toCatalogPlan, type CatalogPlan } from "@/lib/billing-catalog";
import { billingGateway, gatewayNamed, type PaymentGateway } from "@/lib/billing-gateway";
import {
  CHECKOUT_MINUTES, OPEN_STATUSES, addDays, addInterval, entitledPlanKey, entitles, intervalOf, isOpen, periodEnd, planChoice, statusLabel, subscriptionPatch,
  type BillingInterval, type GatewayEvent, type SubscriptionFacts,
} from "@/lib/billing-model";
import { entitlementsFor } from "@/lib/plan-limits-model";
import { getEntitlements } from "@/lib/plan-entitlements";

/**
 * Subscriptions for LifestyleOS: the only writer of `Subscription` and `BillingPayment` (admins act through
 * `admin/billing-admin-service.ts`, which calls back into this file for anything that touches the gateway).
 *
 * The gateway is the source of truth for money; our rows follow it. Checkout creates a subscription at the
 * gateway that the person approves there; the checkout's signed proof, or the webhook, moves our row on. A call
 * to the gateway is never made inside a database transaction.
 */

export class BillingError extends DomainError {}

const userSubscriptionSelect = {
  id: true, status: true, scheduled: true, startsAt: true, trialEndsAt: true, currentPeriodStart: true, currentPeriodEnd: true, cancelAtPeriodEnd: true,
  gateway: true, gatewaySubscriptionId: true, replacesId: true, createdAt: true,
  plan: { select: { key: true, name: true, isFree: true } },
  price: { select: { id: true, interval: true, amountPaise: true } },
} satisfies Prisma.SubscriptionSelect;
type UserSubscription = Prisma.SubscriptionGetPayload<{ select: typeof userSubscriptionSelect }>;

const openOf = (tx: Prisma.TransactionClient, userId: string) =>
  tx.subscription.findMany({ where: { userId, status: { in: [...OPEN_STATUSES] } }, select: userSubscriptionSelect, orderBy: { createdAt: "desc" }, take: 6 });

const facts = (row: UserSubscription): SubscriptionFacts & { planKey: string; interval: BillingInterval } => ({ ...row, planKey: row.plan.key, interval: row.price.interval });

/** The subscription someone's plan comes from now, or one whose payments failed: what a change replaces. */
function currentOf(rows: readonly UserSubscription[], now: Date) {
  return rows.find((row) => !row.scheduled && row.status !== "CREATED" && (entitles(row, now) || row.status === "PENDING" || row.status === "HALTED")) ?? null;
}
const scheduledOf = (rows: readonly UserSubscription[]) => rows.find((row) => row.scheduled && row.status === "AUTHENTICATED") ?? null;

const changed = (userId: string) => invalidateCacheTags(lifestyleInvalidationTags.billingMutation(userId));

// ---------------------------------------------------------------- which plan

export type CurrentPlan = { key: string; name: string; isFree: boolean };

/** The plan someone is on, at most a minute old. A failed read is the free plan: nobody is ever refused for a lookup. */
/**
 * A trial counts as taken once a subscription with one was put in place. A checkout nobody finished (CREATED, or
 * EXPIRED when abandoned or withdrawn) carries the trial it would have had, but never used it.
 */
const trialTaken = (userId: string) => ({ userId, trialEndsAt: { not: null }, status: { notIn: ["CREATED" as const, "EXPIRED" as const] } });

export async function currentPlanFor(userId: string): Promise<CurrentPlan> {
  try {
    return await getCached({
      namespace: "lifestyle", scope: { userId }, query: "billing-plan", tags: [resourceCacheTags.lifestyleBilling(userId)], ttlSeconds: cacheTtlSeconds.billingPlan,
      compute: async () => {
        const [catalog, rows] = await Promise.all([getPlanCatalog(), openOf(prisma, userId)]);
        const free = freePlanOf(catalog);
        const key = entitledPlanKey(rows.map(facts), free.key, new Date());
        const plan = catalog.find((item) => item.key === key) ?? free;
        return { key: plan.key, name: plan.name, isFree: plan.isFree };
      },
    });
  } catch {
    console.error("[billing] Could not read a person's plan; the free plan applies.");
    return { key: "free", name: "Free", isFree: true };
  }
}

// ---------------------------------------------------------------- the person's page

const PAYMENTS_PER_PAGE = 10;

export type BillingPlanView = Pick<CatalogPlan, "key" | "name" | "tagline" | "highlights" | "isFree" | "featured" | "trialDays" | "retired"> & {
  monthlyPaise: number | null; yearlyPaise: number | null;
  limits: ReturnType<typeof entitlementsFor>;
};

/** Everything the Plans & billing page shows: the plans on offer, the person's own, and their payments. */
export async function getMyBilling(userId: string, page = 1) {
  const now = new Date();
  const skip = (Math.max(1, page) - 1) * PAYMENTS_PER_PAGE;
  const [catalog, rows, trials, payments, total, entitlements] = await Promise.all([
    getPlanCatalog(), openOf(prisma, userId), prisma.subscription.count({ where: trialTaken(userId) }),
    prisma.billingPayment.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, skip, take: PAYMENTS_PER_PAGE, select: { id: true, createdAt: true, planName: true, interval: true, amountPaise: true, status: true, method: true, failureReason: true } }),
    prisma.billingPayment.count({ where: { userId } }),
    getEntitlements(),
  ]);
  const gateway = billingGateway();
  const current = currentOf(rows, now);
  const scheduled = scheduledOf(rows);
  const free = freePlanOf(catalog);
  const onKey = current && entitles(current, now) ? current.plan.key : free.key;
  const shown = catalog.filter((plan) => offeredPlans(catalog).includes(plan) || plan.key === onKey);
  const view = (plan: CatalogPlan): BillingPlanView => ({
    key: plan.key, name: plan.name, tagline: plan.tagline, highlights: plan.highlights, isFree: plan.isFree, featured: plan.featured, trialDays: plan.trialDays, retired: plan.retired || !plan.available,
    monthlyPaise: plan.prices.MONTHLY?.amountPaise ?? null, yearlyPaise: plan.prices.YEARLY?.amountPaise ?? null, limits: entitlementsFor(entitlements, plan.key),
  });
  return {
    gateway: gateway ? { name: gateway.name, checkoutKey: gateway.checkoutKey } : null,
    plans: shown.map(view),
    onPlan: onKey,
    hadTrial: trials > 0,
    subscription: current ? {
      planName: current.plan.name, interval: current.price.interval, amountPaise: current.price.amountPaise, status: current.status, label: statusLabel(current, now),
      entitles: entitles(current, now), trialEndsAt: current.trialEndsAt?.toISOString() ?? null, periodEnd: periodEnd(current)?.toISOString() ?? null,
      cancelAtPeriodEnd: current.cancelAtPeriodEnd, keptPrice: current.price.id !== catalog.find((plan) => plan.key === current.plan.key)?.prices[current.price.interval]?.id,
    } : null,
    scheduled: scheduled ? { planKey: scheduled.plan.key, planName: scheduled.plan.name, interval: scheduled.price.interval, amountPaise: scheduled.price.amountPaise, startsAt: scheduled.startsAt?.toISOString() ?? null } : null,
    payments: {
      rows: payments.map((payment) => ({ ...payment, createdAt: payment.createdAt.toISOString() })),
      pagination: { page: Math.max(1, page), limit: PAYMENTS_PER_PAGE, total },
    },
  };
}
export type MyBilling = Awaited<ReturnType<typeof getMyBilling>>;

// ---------------------------------------------------------------- checkout

const unavailable = () => new BillingError(503, "PAYMENTS_UNAVAILABLE", "Paid plans aren't open yet. You're on the free plan, and nothing was charged.");

/** The gateway's plan for this price, made the first time anyone subscribes at it (or when the gateway changed). */
async function gatewayPlanFor(gateway: PaymentGateway, price: { id: string; interval: BillingInterval; amountPaise: number }, plan: { key: string; name: string }) {
  const stored = await prisma.billingPrice.findUnique({ where: { id: price.id }, select: { gatewayPlanId: true } });
  const usable = stored?.gatewayPlanId && (gateway.name === "test") === stored.gatewayPlanId.startsWith("test_");
  if (usable) return stored.gatewayPlanId!;
  const gatewayPlanId = await gateway.createPlan({ planKey: plan.key, planName: plan.name, interval: price.interval, amountPaise: price.amountPaise });
  // Two first subscribers at once both make one; the first saved is kept and the other is simply never used.
  const saved = await prisma.billingPrice.updateMany({ where: { id: price.id, OR: [{ gatewayPlanId: null }, { gatewayPlanId: stored?.gatewayPlanId ?? null }] }, data: { gatewayPlanId } });
  if (saved.count === 1) return gatewayPlanId;
  return (await prisma.billingPrice.findUniqueOrThrow({ where: { id: price.id }, select: { gatewayPlanId: true } })).gatewayPlanId!;
}

export type Checkout = {
  subscriptionId: string; gateway: PaymentGateway["name"]; checkoutKey: string | null; gatewaySubscriptionId: string;
  planName: string; interval: BillingInterval; amountPaise: number; kind: "subscribe" | "switch"; startsAt: string | null; trialDays: number;
};

/**
 * Starts checkout for `planKey` at `interval`. Changes nothing the person already has: the old subscription is
 * replaced or cancelled only when checkout is confirmed. An unfinished checkout of theirs is expired.
 */
export async function startCheckout(userId: string, input: { planKey: string; interval: BillingInterval }, now = new Date()): Promise<Checkout> {
  const gateway = billingGateway();
  if (!gateway) throw unavailable();
  const decided = await serializableTransaction(async (tx) => {
    const row = await tx.billingPlan.findUnique({ where: { key: input.planKey }, select: catalogSelect });
    if (!row) throw new BillingError(404, "PLAN_NOT_FOUND", "That plan doesn't exist.");
    const plan = toCatalogPlan(row);
    const [rows, trials] = await Promise.all([openOf(tx, userId), tx.subscription.count({ where: trialTaken(userId) })]);
    const current = currentOf(rows, now);
    const price = plan.prices[input.interval];
    const choice = planChoice({
      current: current ? facts(current) : null, interval: input.interval, hadTrial: trials > 0, now,
      target: { key: plan.key, isFree: plan.isFree, available: plan.available, retired: plan.retired, trialDays: plan.trialDays, amountPaise: price?.amountPaise ?? null },
    });
    if (choice.kind === "current") throw new BillingError(409, "ALREADY_ON_PLAN", `You're already on ${plan.name}${plan.isFree ? "" : `, ${intervalOf(input.interval).label.toLowerCase()}`}.`);
    if (choice.kind === "unavailable") throw new BillingError(409, "PLAN_UNAVAILABLE", choice.reason);
    if (choice.kind === "cancel") throw new BillingError(400, "USE_CANCEL", "To go back to the free plan, cancel your subscription.");
    const superseded = await tx.subscription.findMany({ where: { userId, status: "CREATED" }, select: { id: true, gateway: true, gatewaySubscriptionId: true }, take: 10 });
    await tx.subscription.updateMany({ where: { id: { in: superseded.map((item) => item.id) } }, data: { status: "EXPIRED", endedAt: now } });
    const startsAt = choice.kind === "switch" ? choice.startsAt : choice.trialDays > 0 ? addDays(now, choice.trialDays) : null;
    const created = await tx.subscription.create({
      data: {
        userId, planId: plan.id, priceId: price!.id, gateway: gateway.name, status: "CREATED", scheduled: choice.kind === "switch", replacesId: current?.id ?? null,
        startsAt, trialEndsAt: choice.kind === "subscribe" && choice.trialDays > 0 ? startsAt : null, checkoutExpiresAt: new Date(now.getTime() + CHECKOUT_MINUTES * 60_000),
      },
      select: { id: true },
    });
    return { id: created.id, plan, price: { id: price!.id, interval: input.interval, amountPaise: price!.amountPaise }, choice, startsAt, superseded };
  });
  // An older checkout of theirs, perhaps open in another tab, can no longer be approved.
  await Promise.all(decided.superseded.filter((item) => item.gatewaySubscriptionId).map((item) =>
    gatewayNamed(item.gateway)?.cancelSubscription(item.gatewaySubscriptionId!, false).catch(() => console.error("[billing] An older checkout could not be cancelled at the gateway; it expires on its own."))));

  let gatewaySubscriptionId: string;
  try {
    const gatewayPlanId = await gatewayPlanFor(gateway, decided.price, decided.plan);
    gatewaySubscriptionId = (await gateway.createSubscription({
      gatewayPlanId, totalCount: intervalOf(input.interval).cycles, startAt: decided.startsAt, expireBy: new Date(now.getTime() + CHECKOUT_MINUTES * 60_000), notes: { subscription: decided.id },
    })).gatewayId;
    await prisma.subscription.update({ where: { id: decided.id }, data: { gatewaySubscriptionId } });
  } catch {
    console.error("[billing] The gateway could not start a checkout.");
    await prisma.subscription.updateMany({ where: { id: decided.id, status: "CREATED" }, data: { status: "EXPIRED", endedAt: new Date() } });
    throw new BillingError(502, "CHECKOUT_FAILED", "We couldn't start checkout. Nothing was charged. Please try again.");
  }
  return {
    subscriptionId: decided.id, gateway: gateway.name, checkoutKey: gateway.checkoutKey, gatewaySubscriptionId, planName: decided.plan.name, interval: input.interval,
    amountPaise: decided.price.amountPaise, kind: decided.choice.kind === "switch" ? "switch" : "subscribe", startsAt: decided.startsAt?.toISOString() ?? null,
    trialDays: decided.choice.kind === "subscribe" ? decided.choice.trialDays : 0,
  };
}

/** Checkout said the person approved: check its signature, then put the subscription in place. */
export async function confirmCheckout(userId: string, input: { subscriptionId: string; paymentId: string; signature: string }) {
  const row = await prisma.subscription.findFirst({ where: { id: input.subscriptionId, userId }, select: { status: true, gateway: true, gatewaySubscriptionId: true } });
  if (!row) throw new BillingError(404, "CHECKOUT_NOT_FOUND", "That checkout doesn't exist.");
  const gateway = gatewayNamed(row.gateway);
  if (row.gateway !== "razorpay" || !gateway || !row.gatewaySubscriptionId) throw new BillingError(400, "CHECKOUT_NOT_VERIFIED", "We couldn't verify that payment.");
  if (row.status !== "CREATED") return getMyBilling(userId);
  if (!gateway.verifyCheckout({ gatewaySubscriptionId: row.gatewaySubscriptionId, paymentId: input.paymentId, signature: input.signature })) {
    throw new BillingError(400, "CHECKOUT_NOT_VERIFIED", "We couldn't verify that payment. If you were charged, it will show here within a few minutes.");
  }
  await putInPlace(userId, input.subscriptionId, new Date());
  return getMyBilling(userId);
}

/**
 * Makes an approved checkout the person's subscription. A plan change cancels the current subscription at the
 * end of its period (at the gateway first, so nobody is charged twice) and replaces any change scheduled before;
 * a new subscription ends one whose payments failed.
 */
async function putInPlace(userId: string, subscriptionId: string, now: Date) {
  const [row, rows] = await Promise.all([
    prisma.subscription.findFirst({ where: { id: subscriptionId, userId, status: "CREATED" }, select: { ...userSubscriptionSelect, plan: { select: { key: true, name: true, isFree: true, trialDays: true } } } }),
    openOf(prisma, userId),
  ]);
  if (!row) return;
  const current = currentOf(rows, now);
  const earlier = rows.find((item) => item.scheduled && item.status === "AUTHENTICATED" && item.id !== row.id) ?? null;
  const endNow = row.scheduled ? null : current;

  // At the gateway first: if this fails, nothing here changed and the new mandate is withdrawn.
  try {
    if (row.scheduled && current && !current.cancelAtPeriodEnd && current.gatewaySubscriptionId) await gatewayNamed(current.gateway)?.cancelSubscription(current.gatewaySubscriptionId, true);
    if (earlier?.gatewaySubscriptionId) await gatewayNamed(earlier.gateway)?.cancelSubscription(earlier.gatewaySubscriptionId, false);
    if (endNow?.gatewaySubscriptionId) await gatewayNamed(endNow.gateway)?.cancelSubscription(endNow.gatewaySubscriptionId, false);
  } catch {
    console.error("[billing] The gateway could not cancel the subscription a change replaces; the change was withdrawn.");
    if (row.gatewaySubscriptionId) await gatewayNamed(row.gateway)?.cancelSubscription(row.gatewaySubscriptionId, false).catch(() => console.error("[billing] A withdrawn change could not be cancelled at the gateway."));
    // Never in place, like a checkout nobody finished: it does not use up the trial.
    await prisma.subscription.updateMany({ where: { id: row.id, status: "CREATED" }, data: { status: "EXPIRED", endedAt: now } });
    throw new BillingError(502, "CHANGE_FAILED", "We couldn't change your plan, so nothing changed and you won't be charged for it. Please try again.");
  }

  await serializableTransaction(async (tx) => {
    if (earlier) await tx.subscription.updateMany({ where: { id: earlier.id, status: { in: [...OPEN_STATUSES] } }, data: { status: "CANCELLED", cancelledAt: now, endedAt: now } });
    if (endNow) await tx.subscription.updateMany({ where: { id: endNow.id, status: { in: [...OPEN_STATUSES] } }, data: { status: "CANCELLED", cancelledAt: now, endedAt: now } });
    if (row.scheduled) {
      if (current) await tx.subscription.updateMany({ where: { id: current.id, status: { in: [...OPEN_STATUSES] } }, data: { cancelAtPeriodEnd: true, cancelledAt: now } });
      await tx.subscription.update({ where: { id: row.id }, data: { status: "AUTHENTICATED", checkoutExpiresAt: null } });
    } else if (row.trialEndsAt) {
      await tx.subscription.update({ where: { id: row.id }, data: { status: "AUTHENTICATED", checkoutExpiresAt: null } });
    } else {
      await tx.subscription.update({ where: { id: row.id }, data: { status: "ACTIVE", checkoutExpiresAt: null, currentPeriodStart: now, currentPeriodEnd: addInterval(now, row.price.interval) } });
    }
  });
  await changed(userId);
}

/**
 * The development stand-in for checkout: "paid" approves it as Razorpay's checkout would (and records the first
 * payment unless a trial or a change delays it); "failed" records a failed payment and leaves checkout open.
 */
export async function completeTestCheckout(userId: string, input: { subscriptionId: string; outcome: "paid" | "failed" }) {
  const row = await prisma.subscription.findFirst({ where: { id: input.subscriptionId, userId, gateway: "test", status: "CREATED" }, select: { id: true, scheduled: true, trialEndsAt: true, plan: { select: { name: true } }, price: { select: { interval: true, amountPaise: true } } } });
  if (!row) throw new BillingError(404, "CHECKOUT_NOT_FOUND", "That checkout doesn't exist.");
  const now = new Date();
  const payment = (status: "CAPTURED" | "FAILED") => ({
    userId, subscriptionId: row.id, gateway: "test", gatewayPaymentId: `test_pay_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}`, amountPaise: row.price.amountPaise, status,
    method: "UPI", failureReason: status === "FAILED" ? "Declined by the bank" : null, planName: row.plan.name, interval: row.price.interval,
  });
  if (input.outcome === "failed") {
    await prisma.billingPayment.create({ data: payment("FAILED") });
    return getMyBilling(userId);
  }
  await putInPlace(userId, row.id, now);
  if (!row.scheduled && !row.trialEndsAt) await prisma.billingPayment.create({ data: payment("CAPTURED") });
  return getMyBilling(userId);
}

// ---------------------------------------------------------------- cancelling

/**
 * Back to the free plan: a paid period runs to its end, a trial or a subscription whose payments failed ends now.
 * A scheduled change is withdrawn too. The gateway is told first.
 */
export async function cancelMySubscription(userId: string, now = new Date()) {
  const rows = await openOf(prisma, userId);
  const current = currentOf(rows, now);
  const scheduled = scheduledOf(rows);
  if (!current) throw new BillingError(409, "NO_SUBSCRIPTION", "You're on the free plan, so there's nothing to cancel.");
  if (current.cancelAtPeriodEnd && !scheduled) throw new BillingError(409, "ALREADY_CANCELLED", "Your subscription is already set to end.");
  const endsNow = current.status !== "ACTIVE";
  try {
    if (scheduled?.gatewaySubscriptionId) await gatewayNamed(scheduled.gateway)?.cancelSubscription(scheduled.gatewaySubscriptionId, false);
    if (!current.cancelAtPeriodEnd && current.gatewaySubscriptionId) await gatewayNamed(current.gateway)?.cancelSubscription(current.gatewaySubscriptionId, !endsNow);
  } catch {
    console.error("[billing] The gateway could not cancel a subscription.");
    throw new BillingError(502, "CANCEL_FAILED", "We couldn't cancel your subscription just now, so nothing changed. Please try again.");
  }
  await serializableTransaction(async (tx) => {
    if (scheduled) await tx.subscription.updateMany({ where: { id: scheduled.id, status: { in: [...OPEN_STATUSES] } }, data: { status: "CANCELLED", cancelledAt: now, endedAt: now } });
    await tx.subscription.updateMany({ where: { id: current.id, status: { in: [...OPEN_STATUSES] } }, data: endsNow ? { status: "CANCELLED", cancelledAt: now, endedAt: now } : { cancelAtPeriodEnd: true, cancelledAt: now } });
  });
  await changed(userId);
  return getMyBilling(userId);
}

/** An admin's cancellation at the end of the paid period. Returns what changed for the audit row; the caller writes it. */
export async function cancelAtPeriodEndFor(subscriptionId: string, now = new Date()) {
  const row = await prisma.subscription.findUnique({ where: { id: subscriptionId }, select: { userId: true, status: true, cancelAtPeriodEnd: true, gateway: true, gatewaySubscriptionId: true, currentPeriodEnd: true, trialEndsAt: true } });
  if (!row) return null;
  if (row.status !== "ACTIVE" && row.status !== "AUTHENTICATED" && row.status !== "PENDING") throw new BillingError(409, "NOT_OPEN", "This subscription has already ended.");
  if (row.cancelAtPeriodEnd) throw new BillingError(409, "ALREADY_CANCELLED", "This subscription is already set to end.");
  const endsNow = row.status !== "ACTIVE";
  if (row.gatewaySubscriptionId) await gatewayNamed(row.gateway)?.cancelSubscription(row.gatewaySubscriptionId, !endsNow);
  return { userId: row.userId, endsNow, endsAt: endsNow ? now : row.currentPeriodEnd };
}

/** Applies an admin's cancellation inside the admin's transaction, after the gateway accepted it. */
export async function markCancelled(tx: Prisma.TransactionClient, subscriptionId: string, endsNow: boolean, now = new Date()) {
  await tx.subscription.updateMany({ where: { id: subscriptionId, status: { in: [...OPEN_STATUSES] } }, data: endsNow ? { status: "CANCELLED", cancelledAt: now, endedAt: now } : { cancelAtPeriodEnd: true, cancelledAt: now } });
}

/**
 * Before an account is deleted: every subscription is cancelled at the gateway now, so nobody is charged after
 * they have gone. Refuses (and the deletion with it) when the gateway cannot be told.
 */
export async function cancelForAccountDeletion(userId: string) {
  const rows = await prisma.subscription.findMany({ where: { userId, status: { in: [...OPEN_STATUSES] }, gatewaySubscriptionId: { not: null } }, select: { gateway: true, gatewaySubscriptionId: true, status: true }, take: 10 });
  for (const row of rows) {
    const gateway = gatewayNamed(row.gateway);
    if (!gateway) throw new BillingError(503, "SUBSCRIPTION_CANCEL_FAILED", "Your subscription could not be stopped, so your account was not deleted. Please try again or contact support.");
    try { await gateway.cancelSubscription(row.gatewaySubscriptionId!, false); }
    catch {
      // A checkout never approved has no mandate to stop, so it cannot charge.
      if (row.status === "CREATED") continue;
      throw new BillingError(503, "SUBSCRIPTION_CANCEL_FAILED", "Your subscription could not be stopped, so your account was not deleted. Please try again or contact support.");
    }
  }
}

// ---------------------------------------------------------------- the gateway's news

/** One webhook, applied once. Returns false for a delivery already handled. */
export async function applyGatewayEvent(event: GatewayEvent, now = new Date()) {
  let userId: string | null = null;
  let stray: { gateway: string; gatewayId: string } | null = null;
  const applied = await serializableTransaction(async (tx) => {
    const id = event.id.slice(0, 80);
    if (await tx.billingWebhookEvent.findUnique({ where: { id }, select: { id: true } })) return false;
    await tx.billingWebhookEvent.create({ data: { id, type: event.type.slice(0, 60) } });
    const sub = event.subscription
      ? await tx.subscription.findUnique({ where: { gatewaySubscriptionId: event.subscription.gatewayId }, select: { id: true, userId: true, status: true, scheduled: true, replacesId: true, gateway: true, plan: { select: { name: true } }, price: { select: { interval: true } } } })
      : null;
    if (sub) {
      userId = sub.userId;
      const patch = subscriptionPatch(sub, event, now);
      if (patch) {
        await tx.subscription.update({ where: { id: sub.id }, data: { ...patch, ...(patch.status !== "CREATED" ? { checkoutExpiresAt: null } : {}) } });
        // A scheduled change has started: the plan it replaces is over.
        if (sub.scheduled && patch.status === "ACTIVE" && sub.replacesId) {
          await tx.subscription.updateMany({ where: { id: sub.replacesId, status: { in: [...OPEN_STATUSES] } }, data: { status: "COMPLETED", endedAt: now } });
        }
      } else if (!isOpen(sub.status) && event.subscription?.status && isOpen(event.subscription.status) && event.subscription.status !== "CREATED") {
        // We closed it (a replaced checkout, a cancelled change) but the gateway has it live: stop it there.
        stray = { gateway: sub.gateway, gatewayId: event.subscription.gatewayId };
      }
    }
    if (event.payment) {
      const existing = await tx.billingPayment.findUnique({ where: { gatewayPaymentId: event.payment.gatewayId }, select: { id: true, status: true, userId: true } });
      if (existing) {
        userId ??= existing.userId;
        if (existing.status !== "REFUNDED" && existing.status !== event.payment.status) await tx.billingPayment.update({ where: { id: existing.id }, data: { status: event.payment.status, failureReason: event.payment.failure } });
      } else if (sub) {
        await tx.billingPayment.create({
          data: {
            userId: sub.userId, subscriptionId: sub.id, gateway: "razorpay", gatewayPaymentId: event.payment.gatewayId, amountPaise: event.payment.amountPaise, status: event.payment.status,
            method: event.payment.method, failureReason: event.payment.failure, planName: sub.plan.name, interval: sub.price.interval,
          },
        });
      }
    }
    return true;
  });
  const found = stray as { gateway: string; gatewayId: string } | null;
  if (found) {
    console.error("[billing] The gateway had a subscription live that was closed here; cancelling it there. Any payment it took is listed for a refund.");
    await gatewayNamed(found.gateway)?.cancelSubscription(found.gatewayId, false).catch(() => console.error("[billing] A stray subscription could not be cancelled at the gateway."));
  }
  if (userId) await changed(userId);
  return applied;
}

// ---------------------------------------------------------------- upkeep (the scheduled job)

const RECONCILE_BATCH = 20;

/**
 * Expires checkouts nobody finished, and asks the gateway about subscriptions whose period ended more than an
 * hour ago without news (a webhook that never arrived), at most 20 a run.
 */
export async function runBillingUpkeep(now = new Date()) {
  const expired = await prisma.subscription.updateMany({ where: { status: "CREATED", checkoutExpiresAt: { lt: now } }, data: { status: "EXPIRED", endedAt: now } });
  const stale = await prisma.subscription.findMany({
    where: { status: { in: ["ACTIVE", "PENDING"] }, gateway: "razorpay", currentPeriodEnd: { lt: new Date(now.getTime() - 3_600_000) }, gatewaySubscriptionId: { not: null } },
    select: { id: true, gatewaySubscriptionId: true }, orderBy: { currentPeriodEnd: "asc" }, take: RECONCILE_BATCH,
  });
  const gateway = gatewayNamed("razorpay");
  let caughtUp = 0, failed = 0;
  if (gateway) {
    for (const row of stale) {
      try {
        const subscription = await gateway.fetchSubscription(row.gatewaySubscriptionId!);
        if (!subscription) continue;
        const key = `sync:${row.id}:${subscription.status}:${subscription.currentEnd?.getTime() ?? 0}`;
        if (await applyGatewayEvent({ id: key, type: "subscription.synced", subscription, payment: null }, now)) caughtUp++;
      } catch {
        failed++;
      }
    }
  }
  return { processed: expired.count + caughtUp, failed };
}
