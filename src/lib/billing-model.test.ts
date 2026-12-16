import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addInterval, entitledPlanKey, entitles, mrrPaise, planChoice, planFieldsSchema, planKeySchema, planProblem, readRazorpayEvent, statusLabel, subscriptionPatch, yearlySaving,
  type PlanFields, type SubscriptionFacts,
} from "@/lib/billing-model";

const NOW = new Date("2026-12-16T06:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const row = (facts: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({ status: "ACTIVE", scheduled: false, startsAt: null, trialEndsAt: null, currentPeriodEnd: day(20), cancelAtPeriodEnd: false, ...facts });
const fields = (change: Partial<PlanFields> = {}): PlanFields => ({ name: "Pro Max", tagline: "", highlights: [], monthlyInr: 999, yearlyInr: 9_990, trialDays: 0, featured: false, available: true, ...change });

describe("plan fields", () => {
  it("accepts short lower-case keys and refuses the rest", () => {
    assert.equal(planKeySchema.parse(" ProMax "), "promax");
    assert.equal(planKeySchema.safeParse("pro-max-family").success, false);
    assert.equal(planKeySchema.safeParse("9lives").success, false);
    assert.equal(planKeySchema.safeParse("p").success, false);
  });

  it("refuses unknown fields and fractions of a rupee", () => {
    assert.equal(planFieldsSchema.safeParse({ ...fields(), isFree: true }).success, false);
    assert.equal(planFieldsSchema.safeParse(fields({ monthlyInr: 99.5 })).success, false);
  });

  it("holds the free plan at no price, no trial and always offered", () => {
    assert.equal(planProblem(fields({ monthlyInr: 0, yearlyInr: 0 }), true), null);
    assert.match(planProblem(fields({ monthlyInr: 0, yearlyInr: 0, trialDays: 7 }), true)!, /no trial/);
    assert.match(planProblem(fields({ monthlyInr: 0, yearlyInr: 0, available: false }), true)!, /always offered/);
    assert.match(planProblem(fields(), true)!, /no price/);
  });

  it("needs a paid plan to have a price, and a yearly price under twelve months", () => {
    assert.match(planProblem(fields({ monthlyInr: 0, yearlyInr: 0 }), false)!, /monthly price, a yearly price/);
    assert.match(planProblem(fields({ monthlyInr: 100, yearlyInr: 1_201 }), false)!, /never be chosen/);
    assert.equal(planProblem(fields({ monthlyInr: 0, yearlyInr: 4_999 }), false), null);
  });

  it("works out the yearly saving", () => {
    assert.equal(Math.round(yearlySaving(29_900, 299_000) * 100), 17);
    assert.equal(yearlySaving(0, 299_000), 0);
  });
});

describe("billing periods", () => {
  it("moves by calendar month, held to the month's last day", () => {
    assert.equal(addInterval(new Date("2027-01-31T10:00:00Z"), "MONTHLY").toISOString(), "2027-02-28T10:00:00.000Z");
    assert.equal(addInterval(new Date("2028-01-31T10:00:00Z"), "MONTHLY").toISOString(), "2028-02-29T10:00:00.000Z");
    assert.equal(addInterval(new Date("2026-12-16T06:00:00Z"), "YEARLY").toISOString(), "2027-12-16T06:00:00.000Z");
  });
});

describe("what a subscription entitles", () => {
  it("gives the plan while paid, and for a few days while a renewal is retried", () => {
    assert.equal(entitles(row(), NOW), true);
    assert.equal(entitles(row({ status: "PENDING", currentPeriodEnd: day(-2) }), NOW), true);
    assert.equal(entitles(row({ status: "PENDING", currentPeriodEnd: day(-4) }), NOW), false);
    assert.equal(entitles(row({ status: "HALTED" }), NOW), false);
  });

  it("keeps a cancelled plan to the end of what was paid, not a day longer", () => {
    assert.equal(entitles(row({ cancelAtPeriodEnd: true, currentPeriodEnd: day(1) }), NOW), true);
    assert.equal(entitles(row({ cancelAtPeriodEnd: true, currentPeriodEnd: day(-1) }), NOW), false);
  });

  it("gives a trial until it ends, and nothing to an approved change that has not started", () => {
    assert.equal(entitles(row({ status: "AUTHENTICATED", trialEndsAt: day(3), currentPeriodEnd: null }), NOW), true);
    assert.equal(entitles(row({ status: "AUTHENTICATED", trialEndsAt: day(-1), currentPeriodEnd: null }), NOW), false);
    assert.equal(entitles(row({ status: "AUTHENTICATED", scheduled: true, startsAt: day(20), currentPeriodEnd: null }), NOW), false);
    assert.equal(entitles(row({ status: "CREATED", currentPeriodEnd: null }), NOW), false);
  });

  it("falls back to the free plan", () => {
    assert.equal(entitledPlanKey([{ ...row({ status: "CANCELLED" }), planKey: "pro" }], "free", NOW), "free");
    assert.equal(entitledPlanKey([{ ...row({ status: "AUTHENTICATED", scheduled: true, startsAt: day(20) }), planKey: "pro" }, { ...row(), planKey: "plus" }], "free", NOW), "plus");
  });

  it("names the state in words", () => {
    assert.equal(statusLabel(row({ cancelAtPeriodEnd: true }), NOW), "Ends at period end");
    assert.equal(statusLabel(row({ status: "AUTHENTICATED", trialEndsAt: day(3) }), NOW), "Trial");
    assert.equal(statusLabel(row({ status: "AUTHENTICATED", scheduled: true, startsAt: day(3) }), NOW), "Starts when the current plan ends");
  });
});

describe("choosing a plan", () => {
  const target = { key: "pro", isFree: false, available: true, retired: false, trialDays: 14, amountPaise: 69_900 };
  const free = { key: "free", isFree: true, available: true, retired: false, trialDays: 0, amountPaise: 0 };
  const current = (facts: Partial<SubscriptionFacts> = {}, planKey = "plus") => ({ ...row(facts), planKey, interval: "MONTHLY" as const });

  it("starts a first subscription with the plan's trial, and only the first", () => {
    assert.deepEqual(planChoice({ current: null, target, interval: "MONTHLY", hadTrial: false, now: NOW }), { kind: "subscribe", trialDays: 14 });
    assert.deepEqual(planChoice({ current: null, target, interval: "MONTHLY", hadTrial: true, now: NOW }), { kind: "subscribe", trialDays: 0 });
  });

  it("moves between paid plans when the paid period ends", () => {
    assert.deepEqual(planChoice({ current: current(), target, interval: "MONTHLY", hadTrial: true, now: NOW }), { kind: "switch", startsAt: day(20) });
    assert.deepEqual(planChoice({ current: current({}, "pro"), target, interval: "YEARLY", hadTrial: true, now: NOW }), { kind: "switch", startsAt: day(20) });
    assert.deepEqual(planChoice({ current: current({}, "pro"), target, interval: "MONTHLY", hadTrial: true, now: NOW }), { kind: "current" });
  });

  it("replaces a subscription whose payments failed now, without a trial", () => {
    assert.deepEqual(planChoice({ current: current({ status: "HALTED" }), target, interval: "MONTHLY", hadTrial: false, now: NOW }), { kind: "subscribe", trialDays: 0 });
  });

  it("goes back to the free plan when the period ends, or at once from a trial", () => {
    assert.deepEqual(planChoice({ current: current(), target: free, interval: "MONTHLY", hadTrial: true, now: NOW }), { kind: "cancel", endsAt: day(20) });
    assert.deepEqual(planChoice({ current: current({ status: "AUTHENTICATED", trialEndsAt: day(5), currentPeriodEnd: null }), target: free, interval: "MONTHLY", hadTrial: true, now: NOW }), { kind: "cancel", endsAt: NOW });
    assert.deepEqual(planChoice({ current: null, target: free, interval: "MONTHLY", hadTrial: false, now: NOW }), { kind: "current" });
  });

  it("refuses a plan that is not offered, or not at that interval", () => {
    assert.equal(planChoice({ current: null, target: { ...target, retired: true }, interval: "MONTHLY", hadTrial: false, now: NOW }).kind, "unavailable");
    assert.equal(planChoice({ current: null, target: { ...target, available: false }, interval: "MONTHLY", hadTrial: false, now: NOW }).kind, "unavailable");
    assert.equal(planChoice({ current: null, target: { ...target, amountPaise: 0 }, interval: "YEARLY", hadTrial: false, now: NOW }).kind, "unavailable");
  });
});

describe("MRR", () => {
  it("counts paying subscriptions as a month's share, and not trials or ended ones", () => {
    const rows = [
      { ...row(), amountPaise: 29_900, interval: "MONTHLY" as const },
      { ...row(), amountPaise: 699_000, interval: "YEARLY" as const },
      { ...row({ status: "AUTHENTICATED", trialEndsAt: day(3) }), amountPaise: 69_900, interval: "MONTHLY" as const },
      { ...row({ status: "CANCELLED" }), amountPaise: 69_900, interval: "MONTHLY" as const },
    ];
    assert.equal(mrrPaise(rows, NOW), 29_900 + 58_250);
  });
});

describe("gateway events", () => {
  const charged = {
    entity: "event", event: "subscription.charged",
    payload: {
      subscription: { entity: { id: "sub_1", status: "active", current_start: 1_797_000_000, current_end: 1_799_600_000, ended_at: null } },
      payment: { entity: { id: "pay_1", amount: 29_900, status: "captured", method: "upi", vpa: "someone@bank", email: "a@b.c", contact: "+91 90000 00000" } },
    },
  };

  it("keeps ids, states, times, the amount and the method's name, and nothing personal", () => {
    const event = readRazorpayEvent("evt_1", charged)!;
    assert.equal(event.subscription?.status, "ACTIVE");
    assert.equal(event.subscription?.currentEnd?.toISOString(), new Date(1_799_600_000_000).toISOString());
    assert.deepEqual(event.payment, { gatewayId: "pay_1", amountPaise: 29_900, status: "CAPTURED", method: "UPI", failure: null });
    assert.doesNotMatch(JSON.stringify(event), /someone@bank|a@b\.c|90000/);
  });

  it("words a failure itself rather than keeping the gateway's text", () => {
    const failed = readRazorpayEvent("evt_2", { event: "payment.failed", payload: { payment: { entity: { id: "pay_2", amount: 29_900, status: "failed", method: "card", error_reason: "insufficient_funds", error_description: "Card of A. Person declined" } } } })!;
    assert.equal(failed.payment?.failure, "Not enough balance");
    assert.equal(readRazorpayEvent("evt_3", { event: "payment.failed", payload: { payment: { entity: { id: "pay_3", amount: 1, status: "failed", error_reason: "something_new" } } } })!.payment?.failure, "Payment failed");
  });

  it("ignores what it does not act on", () => {
    assert.equal(readRazorpayEvent("evt_4", { event: "order.paid", payload: {} }), null);
    assert.equal(readRazorpayEvent("evt_5", "not json"), null);
  });

  it("never reopens a finished subscription", () => {
    const event = readRazorpayEvent("evt_1", charged)!;
    assert.equal(subscriptionPatch({ status: "CANCELLED" }, event, NOW), null);
    assert.deepEqual(subscriptionPatch({ status: "CREATED" }, event, NOW), { status: "ACTIVE", scheduled: false, currentPeriodStart: new Date(1_797_000_000_000), currentPeriodEnd: new Date(1_799_600_000_000) });
    const cancelled = readRazorpayEvent("evt_6", { event: "subscription.cancelled", payload: { subscription: { entity: { id: "sub_1", status: "cancelled", ended_at: null } } } })!;
    assert.equal(subscriptionPatch({ status: "ACTIVE" }, cancelled, NOW)?.endedAt?.toISOString(), NOW.toISOString());
  });
});
