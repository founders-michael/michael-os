import "server-only";

import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { DomainError } from "@/lib/domain-error";
import { invalidateCacheTags } from "@/lib/server-cache";
import { adminInvalidationTags, lifestyleInvalidationTags } from "@/lib/resource-cache";
import { readCatalog, type CatalogPlan } from "@/lib/billing-catalog";
import { billingGateway, razorpayConfigured, testGatewayAllowed, webhookConfigured } from "@/lib/billing-gateway";
import { cancelAtPeriodEndFor, markCancelled } from "@/lib/billing-service";
import { INTERVALS, monthlyEquivalentPaise, planFieldsSchema, planKeySchema, planNameTaken, planProblem, statusLabel, type BillingInterval, type PlanFields } from "@/lib/billing-model";
import { entitlementsFor, readEntitlements } from "@/lib/plan-limits-model";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import { latestConfig, publishConfig } from "@/lib/admin/config-service";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { DateRange } from "@/lib/admin/date-range";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * Subscriptions & Billing in the console: plans (add, edit, price, order, retire, restore), subscribers and
 * payments. Every write runs in `adminTransaction` with its audit row. Reads select counts, amounts, states and
 * the account's name and email (as the Users screen does), never anything a person wrote.
 */

const MAX_PLANS = 40;
const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const paise = (rupees: number) => rupees * 100;
const LIVE = ["AUTHENTICATED", "ACTIVE", "PENDING"] as const;

export const createPlanSchema = planFieldsSchema.extend({ key: planKeySchema, limitsFrom: planKeySchema.nullable(), reason: reasonSchema }).strict();
export const updatePlanSchema = planFieldsSchema.extend({ reason: reasonSchema, expectedUpdatedAt: z.string().datetime() }).strict();
export const reorderPlansSchema = z.object({ order: z.array(z.string().min(1).max(40)).min(1).max(MAX_PLANS), reason: reasonSchema }).strict();
export const retirePlanSchema = z.object({ reason: reasonSchema, confirmation: z.string().max(80) }).strict();
export const restorePlanSchema = z.object({ reason: reasonSchema }).strict();
export const cancelSubscriptionSchema = z.object({ reason: reasonSchema }).strict();

// ---------------------------------------------------------------- reading

export type AdminPlan = CatalogPlan & { updatedAt: string; subscribers: number; trials: number; onOlderPrice: number; everSubscribed: number; mrrPaise: number };

/** Every plan with who is on it now, who ever was (a plan nobody ever chose can be deleted) and its MRR. */
export async function listAdminPlans(): Promise<AdminPlan[]> {
  const now = new Date();
  const [plans, stamps, live, ever, trials] = await Promise.all([
    readCatalog(),
    prisma.billingPlan.findMany({ select: { id: true, updatedAt: true }, take: MAX_PLANS }),
    prisma.subscription.groupBy({ by: ["planId", "priceId"], where: { status: { in: ["ACTIVE", "PENDING"] }, scheduled: false }, _count: { _all: true } }),
    prisma.subscription.groupBy({ by: ["planId"], where: { status: { notIn: ["CREATED", "EXPIRED"] } }, _count: { _all: true } }),
    prisma.subscription.groupBy({ by: ["planId"], where: { status: "AUTHENTICATED", scheduled: false, trialEndsAt: { gt: now } }, _count: { _all: true } }),
  ]);
  const prices = await prisma.billingPrice.findMany({ where: { id: { in: live.map((row) => row.priceId) } }, select: { id: true, interval: true, amountPaise: true, current: true } });
  const priceOf = new Map(prices.map((price) => [price.id, price]));
  const updated = new Map(stamps.map((row) => [row.id, row.updatedAt.toISOString()]));
  return plans.map((plan) => {
    const rows = live.filter((row) => row.planId === plan.id);
    return {
      ...plan, updatedAt: updated.get(plan.id) ?? now.toISOString(),
      subscribers: rows.reduce((sum, row) => sum + row._count._all, 0),
      onOlderPrice: rows.filter((row) => priceOf.get(row.priceId)?.current === false).reduce((sum, row) => sum + row._count._all, 0),
      mrrPaise: rows.reduce((sum, row) => { const price = priceOf.get(row.priceId); return price ? sum + row._count._all * monthlyEquivalentPaise(price.amountPaise, price.interval) : sum; }, 0),
      trials: trials.find((row) => row.planId === plan.id)?._count._all ?? 0,
      everSubscribed: ever.find((row) => row.planId === plan.id)?._count._all ?? 0,
    };
  });
}

/** Which gateway this server would use, for the console's notice. Names environment variables, never their values. */
export function gatewayStatus() {
  const gateway = billingGateway();
  return { name: gateway?.name ?? null, razorpay: razorpayConfigured(), webhook: webhookConfigured(), testAllowed: testGatewayAllowed() };
}

const accounts = async () => (await prisma.userProductPermission.count({ where: { permission: "LIFESTYLE_OS_ACCESS" } }));

/** The overview's figures from our own subscription and payment records. GST included throughout. */
export async function billingOverview(range: DateRange) {
  const now = new Date();
  const inRange = { gte: range.from, lt: range.to };
  const [plans, total, started, cancelled, changes, captured, failed, refunded, methods, failures] = await Promise.all([
    listAdminPlans(), accounts(),
    prisma.subscription.count({ where: { createdAt: inRange, scheduled: false, replacesId: null, status: { notIn: ["CREATED", "EXPIRED"] } } }),
    prisma.subscription.count({ where: { cancelledAt: inRange, scheduled: false } }),
    prisma.subscription.count({ where: { createdAt: inRange, scheduled: true, status: { notIn: ["CREATED", "EXPIRED"] } } }),
    prisma.billingPayment.aggregate({ where: { status: "CAPTURED", createdAt: inRange }, _sum: { amountPaise: true }, _count: { _all: true } }),
    prisma.billingPayment.count({ where: { status: "FAILED", createdAt: inRange } }),
    prisma.billingPayment.aggregate({ where: { status: "REFUNDED", createdAt: inRange }, _sum: { amountPaise: true } }),
    prisma.billingPayment.groupBy({ by: ["method"], where: { status: "CAPTURED", createdAt: inRange }, _count: { _all: true } }),
    prisma.billingPayment.groupBy({ by: ["failureReason"], where: { status: "FAILED", createdAt: inRange }, _count: { _all: true } }),
  ]);
  const paying = plans.reduce((sum, plan) => sum + plan.subscribers, 0);
  const trials = plans.reduce((sum, plan) => sum + plan.trials, 0);
  const mrr = plans.reduce((sum, plan) => sum + plan.mrrPaise, 0);
  const free = plans.find((plan) => plan.isFree);
  return {
    asOf: now.toISOString(),
    mrrPaise: mrr, arrPaise: mrr * 12, paying, trials, arpuPaise: paying ? Math.round(mrr / paying) : null,
    collectedPaise: captured._sum.amountPaise ?? 0, payments: captured._count._all, failedPayments: failed, refundedPaise: refunded._sum.amountPaise ?? 0,
    started, cancelled, changes,
    churn: paying + cancelled > 0 ? cancelled / (paying + cancelled) : null,
    mrrByPlan: plans.filter((plan) => !plan.isFree && (plan.mrrPaise > 0 || !plan.retired)).map((plan) => ({ label: plan.name, value: plan.mrrPaise / 100 })),
    planMix: [
      ...(free ? [{ label: free.name, value: Math.max(0, total - paying - trials) }] : []),
      ...plans.filter((plan) => !plan.isFree && plan.subscribers + plan.trials > 0).map((plan) => ({ label: plan.name, value: plan.subscribers + plan.trials })),
    ],
    methods: methods.map((row) => ({ label: row.method ?? "Other", value: row._count._all })).sort((a, b) => b.value - a.value),
    failures: failures.map((row) => ({ reason: row.failureReason ?? "Payment failed", count: row._count._all })).sort((a, b) => b.count - a.count),
  };
}

export const SUBSCRIBER_FILTERS = {
  active: { label: "Active", where: { status: "ACTIVE", cancelAtPeriodEnd: false, scheduled: false } },
  trial: { label: "Trial", where: { status: "AUTHENTICATED", scheduled: false, trialEndsAt: { not: null } } },
  cancelling: { label: "Ends at period end", where: { status: { in: [...LIVE] }, cancelAtPeriodEnd: true } },
  failing: { label: "Payment failing", where: { status: { in: ["PENDING", "HALTED"] } } },
  scheduled: { label: "Starts later", where: { status: "AUTHENTICATED", scheduled: true } },
  ended: { label: "Ended", where: { status: { in: ["CANCELLED", "COMPLETED"] } } },
} as const satisfies Record<string, { label: string; where: Prisma.SubscriptionWhereInput }>;
export type SubscriberFilter = keyof typeof SUBSCRIBER_FILTERS;

const PAGE = 15;
const searchUser = (q: string | undefined): Prisma.UserWhereInput | undefined => (q ? { OR: [{ email: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }] } : undefined);

/** Subscriptions, newest first. Abandoned checkouts are left out. */
export async function listSubscriptions(input: { q?: string; status?: string; plan?: string; page: number }) {
  const filter = input.status && input.status in SUBSCRIBER_FILTERS ? SUBSCRIBER_FILTERS[input.status as SubscriberFilter].where : { status: { notIn: ["CREATED", "EXPIRED"] as Array<"CREATED" | "EXPIRED"> } };
  const where: Prisma.SubscriptionWhereInput = { ...filter, ...(input.plan ? { plan: { key: input.plan } } : {}), ...(input.q ? { user: searchUser(input.q) } : {}) };
  const [rows, total] = await Promise.all([
    prisma.subscription.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (input.page - 1) * PAGE, take: PAGE,
      select: {
        id: true, status: true, scheduled: true, startsAt: true, trialEndsAt: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, createdAt: true, gateway: true,
        user: { select: { id: true, name: true, email: true } }, plan: { select: { key: true, name: true } }, price: { select: { interval: true, amountPaise: true, current: true } },
      },
    }),
    prisma.subscription.count({ where }),
  ]);
  const now = new Date();
  return {
    rows: rows.map((row) => ({
      id: row.id, userId: row.user.id, name: row.user.name, email: row.user.email, plan: row.plan.name, planKey: row.plan.key, interval: row.price.interval, amountPaise: row.price.amountPaise, olderPrice: !row.price.current,
      status: row.status, label: statusLabel(row, now), since: row.createdAt.toISOString(), gateway: row.gateway,
      renewsAt: (row.status === "AUTHENTICATED" ? (row.scheduled ? row.startsAt : row.trialEndsAt) : row.currentPeriodEnd)?.toISOString() ?? null,
      cancellable: (row.status === "ACTIVE" || row.status === "AUTHENTICATED" || row.status === "PENDING") && !row.cancelAtPeriodEnd,
    })),
    pagination: { page: input.page, limit: PAGE, total },
  };
}
export type AdminSubscriptionRow = Awaited<ReturnType<typeof listSubscriptions>>["rows"][number];

export const PAYMENT_FILTERS = { CAPTURED: "Paid", FAILED: "Failed", REFUNDED: "Refunded" } as const;

/** Payments, newest first. A deleted account's payments stay (tax records) without a name. */
export async function listPayments(input: { q?: string; status?: string; method?: string; page: number }) {
  const where: Prisma.BillingPaymentWhereInput = {
    ...(input.status && input.status in PAYMENT_FILTERS ? { status: input.status as keyof typeof PAYMENT_FILTERS } : {}),
    ...(input.method ? { method: input.method } : {}),
    ...(input.q ? { OR: [{ user: searchUser(input.q) }, { gatewayPaymentId: input.q }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.billingPayment.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (input.page - 1) * PAGE, take: PAGE,
      select: { id: true, gatewayPaymentId: true, gateway: true, amountPaise: true, status: true, method: true, failureReason: true, planName: true, interval: true, createdAt: true, user: { select: { name: true, email: true } } },
    }),
    prisma.billingPayment.count({ where }),
  ]);
  return {
    rows: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), name: row.user?.name ?? null, email: row.user?.email ?? null, user: undefined })),
    pagination: { page: input.page, limit: PAGE, total },
  };
}
export type AdminPaymentRow = Awaited<ReturnType<typeof listPayments>>["rows"][number];

// ---------------------------------------------------------------- writing

const pricesOf = (fields: Pick<PlanFields, "monthlyInr" | "yearlyInr">): Record<BillingInterval, number> => ({ MONTHLY: paise(fields.monthlyInr), YEARLY: paise(fields.yearlyInr) });

async function assertNameFree(tx: Prisma.TransactionClient, name: string, exceptId: string | null) {
  const others = await tx.billingPlan.findMany({ where: exceptId ? { id: { not: exceptId } } : {}, select: { name: true }, take: MAX_PLANS });
  if (planNameTaken(name, others)) throw adminRefusal.conflict("Another plan has that name.");
}

const done = async (extra: string[] = []) => invalidateCacheTags([...adminInvalidationTags.plansChanged(), ...extra]);

/**
 * Adds a plan with its prices, last in the order. Its limits start as a copy of `limitsFrom` (published as a
 * new version of the plan limits, so they show in that history), or none.
 */
export async function createPlan(actor: AdminSessionActor, input: z.infer<typeof createPlanSchema>, meta: RequestMeta) {
  const problem = planProblem(input, false);
  if (problem) throw adminRefusal.invalid(problem);
  const result = await adminTransaction(async (tx) => {
    const [count, taken, last] = await Promise.all([
      tx.billingPlan.count(), tx.billingPlan.findUnique({ where: { key: input.key }, select: { id: true } }), tx.billingPlan.findFirst({ orderBy: { sortOrder: "desc" }, select: { sortOrder: true } }),
    ]);
    if (count >= MAX_PLANS) throw adminRefusal.conflict(`There can be at most ${MAX_PLANS} plans. Delete one nobody chose first.`);
    if (taken) throw adminRefusal.conflict("A plan already has that key. Keys are never reused.");
    await assertNameFree(tx, input.name, null);
    const prices = pricesOf(input);
    const plan = await tx.billingPlan.create({
      data: {
        key: input.key, name: input.name, tagline: input.tagline, highlights: input.highlights, trialDays: input.trialDays, featured: input.featured, available: input.available,
        sortOrder: (last?.sortOrder ?? 0) + 1, createdById: actor.userId,
        prices: { create: INTERVALS.filter((interval) => prices[interval.key] > 0).map((interval) => ({ interval: interval.key, amountPaise: prices[interval.key] })) },
      },
      select: { id: true, key: true, name: true },
    });
    if (input.featured) await tx.billingPlan.updateMany({ where: { id: { not: plan.id } }, data: { featured: false } });
    const limits = await latestConfig(tx, "ENTITLEMENTS", readEntitlements);
    const copied = input.limitsFrom ? limits.values[input.limitsFrom] : undefined;
    if (copied || limits.values[input.key]) {
      // A key never reused still clears any stale entry; a copy publishes the source plan's limits for it.
      await publishConfig(tx, {
        scope: "ENTITLEMENTS", current: limits, next: { ...limits.values, [input.key]: copied ?? entitlementsFor({}, input.key) }, actor, meta, reason: input.reason,
        action: "billing.plan.limits", category: "billing",
      });
    }
    await writeAudit(tx, {
      actor: actorOf(actor), action: "billing.plan.create", category: "billing", result: "SUCCESS", targetType: "plan", targetId: plan.key, reason: input.reason,
      details: { name: plan.name, monthlyInr: input.monthlyInr, yearlyInr: input.yearlyInr, trialDays: input.trialDays, available: input.available, limitsFrom: input.limitsFrom }, meta,
    });
    return plan;
  });
  await done();
  return result;
}

/**
 * Changes a plan. A new price is a new price row: the old one is kept for the people who subscribed at it, who
 * keep paying it (and the gateway's plan for it is untouched). Refuses an edit made from a stale copy.
 */
export async function updatePlan(actor: AdminSessionActor, planId: string, input: z.infer<typeof updatePlanSchema>, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => {
    const plan = await tx.billingPlan.findUnique({ where: { id: planId }, select: { id: true, key: true, name: true, isFree: true, retiredAt: true, updatedAt: true, tagline: true, highlights: true, trialDays: true, featured: true, available: true, prices: { where: { current: true }, select: { id: true, interval: true, amountPaise: true } } } });
    if (!plan) throw adminRefusal.notFound("That plan");
    if (plan.updatedAt.toISOString() !== input.expectedUpdatedAt) throw adminRefusal.conflict("Someone else changed this plan while you were editing. Reload to see their changes, then try again.");
    const problem = planProblem(input, plan.isFree);
    if (problem) throw adminRefusal.invalid(problem);
    if (plan.retiredAt && input.available) throw adminRefusal.invalid("Restore the plan before offering it again.");
    await assertNameFree(tx, input.name, plan.id);
    const next = pricesOf(input);
    const priceChanges: string[] = [];
    for (const interval of INTERVALS) {
      const current = plan.prices.find((price) => price.interval === interval.key);
      const was = current?.amountPaise ?? 0;
      if (was === next[interval.key]) continue;
      priceChanges.push(`${interval.label}: ₹${was / 100} → ₹${next[interval.key] / 100}`);
      if (current) await tx.billingPrice.update({ where: { id: current.id }, data: { current: false, replacedAt: new Date() } });
      if (next[interval.key] > 0) await tx.billingPrice.create({ data: { planId: plan.id, interval: interval.key, amountPaise: next[interval.key] } });
    }
    const changed = [
      ...(plan.name !== input.name ? [`name: ${plan.name} → ${input.name}`] : []),
      ...(plan.tagline !== input.tagline ? ["tagline"] : []),
      ...(plan.highlights.join("\n") !== input.highlights.join("\n") ? ["highlights"] : []),
      ...(plan.trialDays !== input.trialDays ? [`trial: ${plan.trialDays} → ${input.trialDays} days`] : []),
      ...(plan.featured !== input.featured ? [`recommended: ${input.featured ? "yes" : "no"}`] : []),
      ...(plan.available !== input.available ? [`offered: ${input.available ? "yes" : "no"}`] : []),
      ...priceChanges,
    ];
    if (changed.length === 0) throw adminRefusal.conflict("Nothing changed, so nothing was saved.");
    await tx.billingPlan.update({ where: { id: plan.id }, data: { name: input.name, tagline: input.tagline, highlights: input.highlights, trialDays: input.trialDays, featured: input.featured, available: input.available } });
    if (input.featured) await tx.billingPlan.updateMany({ where: { id: { not: plan.id } }, data: { featured: false } });
    await writeAudit(tx, {
      actor: actorOf(actor), action: priceChanges.length ? "billing.plan.price" : "billing.plan.update", category: "billing", result: "SUCCESS", targetType: "plan", targetId: plan.key, reason: input.reason,
      details: { changed: changed.slice(0, 20) }, meta,
    });
    return { key: plan.key, changed };
  });
  await done();
  return result;
}

/** Puts the plans in the order given. Every plan must be named once. */
export async function reorderPlans(actor: AdminSessionActor, input: z.infer<typeof reorderPlansSchema>, meta: RequestMeta) {
  await adminTransaction(async (tx) => {
    const ids = (await tx.billingPlan.findMany({ select: { id: true }, take: MAX_PLANS })).map((row) => row.id);
    if (input.order.length !== ids.length || new Set(input.order).size !== ids.length || !input.order.every((id) => ids.includes(id))) {
      throw adminRefusal.conflict("The plans changed while you were ordering them. Reload and try again.");
    }
    await tx.$executeRaw`UPDATE "BillingPlan" AS p SET "sortOrder" = o.ord::int, "updatedAt" = now() FROM unnest(${input.order}::text[]) WITH ORDINALITY AS o(id, ord) WHERE p."id" = o.id`;
    await writeAudit(tx, { actor: actorOf(actor), action: "billing.plan.reorder", category: "billing", result: "SUCCESS", targetType: "plan", targetId: null, reason: input.reason, details: { plans: input.order.length }, meta });
  });
  await done();
}

/**
 * Takes a plan off the list. One that anyone ever subscribed to is retired: hidden from people choosing a plan,
 * kept for those on it until they change or cancel. One nobody chose is deleted, with its limits. The free plan
 * stays. Needs the typed phrase the dialog showed.
 */
export async function retirePlan(actor: AdminSessionActor, planId: string, input: z.infer<typeof retirePlanSchema>, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => {
    const plan = await tx.billingPlan.findUnique({ where: { id: planId }, select: { id: true, key: true, name: true, isFree: true, retiredAt: true } });
    if (!plan) throw adminRefusal.notFound("That plan");
    if (plan.isFree) throw adminRefusal.conflict("The free plan is where everyone without a subscription is, so it cannot be retired.");
    const ever = await tx.subscription.count({ where: { planId: plan.id, status: { notIn: ["CREATED", "EXPIRED"] } } });
    const deleting = ever === 0;
    const phrase = deleting ? confirmPhrases.deletePlan(plan.key) : confirmPhrases.retirePlan(plan.key);
    if (!phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
    if (!deleting && plan.retiredAt) throw adminRefusal.conflict("This plan is already retired.");
    if (deleting) {
      // Abandoned checkouts point at it too; they never charged anyone.
      await tx.subscription.deleteMany({ where: { planId: plan.id, status: { in: ["CREATED", "EXPIRED"] } } });
      await tx.billingPlan.delete({ where: { id: plan.id } });
      const limits = await latestConfig(tx, "ENTITLEMENTS", readEntitlements);
      if (limits.values[plan.key]) {
        const rest = Object.fromEntries(Object.entries(limits.values).filter(([key]) => key !== plan.key));
        await publishConfig(tx, { scope: "ENTITLEMENTS", current: limits, next: rest, actor, meta, reason: input.reason, action: "billing.plan.limits", category: "billing" });
      }
    } else {
      await tx.billingPlan.update({ where: { id: plan.id }, data: { retiredAt: new Date(), available: false, featured: false } });
    }
    const onIt = deleting ? 0 : await tx.subscription.count({ where: { planId: plan.id, status: { in: [...LIVE] } } });
    await writeAudit(tx, {
      actor: actorOf(actor), action: deleting ? "billing.plan.delete" : "billing.plan.retire", category: "billing", result: "SUCCESS", targetType: "plan", targetId: plan.key, reason: input.reason,
      details: { name: plan.name, keptSubscribers: onIt }, meta,
    });
    return { deleted: deleting, keptSubscribers: onIt };
  });
  await done();
  return result;
}

/** Brings a retired plan back. It is not offered until an admin switches that on. */
export async function restorePlan(actor: AdminSessionActor, planId: string, input: z.infer<typeof restorePlanSchema>, meta: RequestMeta) {
  await adminTransaction(async (tx) => {
    const plan = await tx.billingPlan.findUnique({ where: { id: planId }, select: { id: true, key: true, retiredAt: true } });
    if (!plan) throw adminRefusal.notFound("That plan");
    if (!plan.retiredAt) throw adminRefusal.conflict("This plan is not retired.");
    await tx.billingPlan.update({ where: { id: plan.id }, data: { retiredAt: null } });
    await writeAudit(tx, { actor: actorOf(actor), action: "billing.plan.restore", category: "billing", result: "SUCCESS", targetType: "plan", targetId: plan.key, reason: input.reason, meta });
  });
  await done();
}

/** Cancels someone's subscription at the end of what they paid for (a trial ends now). The gateway is told first. */
export async function cancelSubscriptionAsAdmin(actor: AdminSessionActor, subscriptionId: string, input: z.infer<typeof cancelSubscriptionSchema>, meta: RequestMeta) {
  let outcome;
  try {
    outcome = await cancelAtPeriodEndFor(subscriptionId);
  } catch (error) {
    if (error instanceof DomainError) throw new AdminError(error.status, error.code, error.message);
    console.error("[admin] The gateway could not cancel a subscription.");
    throw new AdminError(502, "GATEWAY_FAILED", "The payment gateway did not accept the cancellation, so nothing changed. Try again.");
  }
  if (!outcome) throw adminRefusal.notFound("That subscription");
  await adminTransaction(async (tx) => {
    await markCancelled(tx, subscriptionId, outcome.endsNow);
    await writeAudit(tx, {
      actor: actorOf(actor), action: "billing.subscription.cancel", category: "billing", result: "SUCCESS", targetType: "subscription", targetId: subscriptionId, reason: input.reason,
      details: { endsNow: outcome.endsNow, endsAt: outcome.endsAt?.toISOString() ?? null }, meta,
    });
  });
  await invalidateCacheTags(lifestyleInvalidationTags.billingMutation(outcome.userId));
  return { endsAt: outcome.endsAt?.toISOString() ?? null, endsNow: outcome.endsNow };
}

