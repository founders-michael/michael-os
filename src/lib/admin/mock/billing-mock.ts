import { samplePerson } from "@/lib/admin/mock/people-mock";
import { SAMPLE_PLANS, sampleRevenue } from "@/lib/admin/mock/revenue-mock";
import { sampleSeries, seeded } from "@/lib/admin/mock/sample";
import type { BillingPlanKey, BillingSource, Coupon, Payment, PaymentStatus, Refund, Subscriber, SubscriptionStatus } from "@/lib/admin/revenue-model";

/* MOCK: replace with real source — LifestyleOS has no payment gateway, so nobody can pay yet.
 * Needs: a Razorpay account used only through its server SDK (Plans, Subscriptions, Invoices, Refunds), a signed
 * webhook endpoint, and our own Plan, Subscription, Payment, Refund and Coupon tables that the webhooks fill. Card,
 * UPI and bank details stay with the gateway: our tables hold its ids and the method's name, never the details. */

const NOW = Date.UTC(2026, 11, 14, 4, 30);
const DAY = 86_400_000;
const at = (daysFromNow: number, minutes = 0) => new Date(NOW + daysFromNow * DAY + minutes * 60_000).toISOString();
const price = (key: string) => SAMPLE_PLANS.find((plan) => plan.key === key)!.priceInr;
const PLUS_ANNUAL = 2_990;
const STATES = ["Karnataka", "Maharashtra", "Delhi", "Tamil Nadu", "Karnataka", "Telangana", "West Bengal", "Gujarat"];
const METHODS = ["UPI", "UPI", "UPI", "Card", "UPI", "Net banking", "Card", "Wallet"];
const FAILURES = ["Not enough balance", "Bank declined", "UPI request expired", "Card expired"];
/** A failure the method can have: a UPI payment never fails on an expired card. */
const FAILURES_OF: Record<string, string[]> = { UPI: [FAILURES[0]!, FAILURES[2]!], Card: [FAILURES[1]!, FAILURES[3]!] };

function amountOf(plan: Exclude<BillingPlanKey, "free">, cycle: "monthly" | "annual") {
  return plan === "plus" ? (cycle === "annual" ? PLUS_ANNUAL : price("plus")) : cycle === "annual" ? price("pro-annual") : price("pro");
}

function subscribers(): Subscriber[] {
  const random = seeded("billing:subscribers");
  return Array.from({ length: 64 }, (_, index) => {
    const plan = random() > 0.36 ? "plus" as const : "pro" as const;
    const cycle = random() > 0.78 ? "annual" as const : "monthly" as const;
    const roll = random();
    const status: SubscriptionStatus = roll > 0.93 ? "past_due" : roll > 0.87 ? "cancelling" : roll > 0.76 ? "trialing" : "active";
    const since = status === "trialing" ? -Math.round(random() * 13) : -Math.round(20 + random() * 400);
    return { id: `sub_sample_${index + 1}`, ...samplePerson(index), plan, cycle, status, since: at(since), renewsAt: at(Math.round(1 + random() * (cycle === "annual" ? 300 : 29))), amountInr: amountOf(plan, cycle) };
  });
}

function payments(): Payment[] {
  const random = seeded("billing:payments");
  const people = subscribers().filter((row) => row.status !== "trialing");
  return Array.from({ length: 90 }, (_, index) => {
    const who = Math.floor(random() * people.length);
    const person = people[who]!;
    const method = METHODS[Math.floor(random() * METHODS.length)]!;
    const reasons = FAILURES_OF[method] ?? [FAILURES[1]!];
    const roll = random();
    const status: PaymentStatus = roll > 0.93 ? "pending" : roll > 0.84 ? "failed" : roll > 0.8 ? "refunded" : "paid";
    const state = STATES[who % STATES.length]!;
    return {
      id: `pay_sample_${index + 1}`, invoice: `LOS-2026-${String(4_200 - index).padStart(5, "0")}`, subscriber: person.name, email: person.email, plan: `${person.plan === "plus" ? "Plus" : "Pro"}, ${person.cycle}`, amountInr: person.amountInr,
      method, status, failure: status === "failed" ? reasons[Math.floor(random() * reasons.length)]! : null, at: at(-Math.floor(index / 4), -Math.round(random() * 600)), state, intraState: state === "Karnataka",
    };
  });
}

const coupons = (): Coupon[] => [
  { code: "DIWALI26", kind: "percent", value: 25, redeemed: 412, limit: 500, expiresAt: at(17), paused: false },
  { code: "WELCOME100", kind: "flat", value: 100, redeemed: 1_286, limit: null, expiresAt: null, paused: false },
  { code: "STUDENT40", kind: "percent", value: 40, redeemed: 203, limit: 1_000, expiresAt: at(108), paused: false },
  { code: "MONSOON15", kind: "percent", value: 15, redeemed: 318, limit: 400, expiresAt: at(-75), paused: true },
];

const refunds = (): Refund[] => {
  const paid = payments().filter((row) => row.status === "paid");
  const reasons = ["Charged twice", "Meant to buy the monthly plan", "Could not cancel in time", "Upgraded by mistake", "Not using it"];
  return reasons.map((reason, index) => ({ id: `rfnd_sample_${index + 1}`, invoice: paid[index * 3]!.invoice, subscriber: paid[index * 3]!.subscriber, amountInr: paid[index * 3]!.amountInr, reason, requestedBy: index % 2 ? "Support" : "The subscriber", requestedAt: at(-index - 1, -90), status: index < 3 ? "pending" : index === 3 ? "approved" : "rejected" }));
};

export const sampleBilling: BillingSource = {
  sample: true,
  overview(rangeKey) {
    const base = sampleRevenue(rangeKey, 12);
    const random = seeded(`billing:${rangeKey}`);
    const months = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "Asia/Kolkata" }).format(new Date(Date.UTC(2026, index, 15))));
    const trend = sampleSeries(`billing:mrr:${rangeKey}`, 12, 1, 0, 0).map((_, index) => base.mrrInr * (0.52 + (index / 11) * 0.48));
    const opening = Math.round(base.mrrInr / (1 + base.mrrChange));
    const lost = Math.round(opening * base.churnRate), downgraded = Math.round(opening * 0.006), upgraded = Math.round(opening * (0.014 + random() * 0.004));
    const failed = base.failedPayments;
    return {
      mrrInr: base.mrrInr, mrrChange: base.mrrChange, arrInr: base.arrInr, arpuInr: base.arpuInr, subscribers: base.subscribers, churnRate: base.churnRate, trials: Math.round(base.subscribers * 0.06), trialConversion: base.trialConversion, failedPayments: failed, refundsInr: base.refundsInr,
      mrrByPlan: trend.map((value, index) => ({ label: months[index]!, plus: Math.round(value * 0.46), pro: Math.round(value * 0.41), annual: Math.round(value * 0.13) })),
      planMix: base.planMix.filter((item) => item.label !== "Free"),
      movement: { opening, added: base.mrrInr - opening + lost + downgraded - upgraded, upgraded, downgraded, lost, closing: base.mrrInr },
      methods: [{ label: "UPI", value: 64 }, { label: "Card", value: 21 }, { label: "Net banking", value: 9 }, { label: "Wallet", value: 6 }],
      failures: FAILURES.map((reason, index) => { const count = Math.round(failed * [0.41, 0.27, 0.21, 0.11][index]!); return { reason, count, recovered: Math.round(count * [0.58, 0.34, 0.71, 0.22][index]!) }; }),
    };
  },
  plans: () => {
    // The default range's counts, so the plans agree with the overview a person lands on.
    const mix = Object.fromEntries(sampleRevenue("30d", 12).planMix.map((item) => [item.label, item.value]));
    return [

    { key: "free", name: "Free", description: "For getting started.", monthlyInr: 0, annualInr: 0, trialDays: 0, available: true, subscribers: mix.Free!, includes: [...SAMPLE_PLANS[0].features] },
    { key: "plus", name: "Plus", description: "For a full week with Michael.", monthlyInr: price("plus"), annualInr: PLUS_ANNUAL, trialDays: 14, available: true, subscribers: mix.Plus!, includes: [...SAMPLE_PLANS[1].features] },
    { key: "pro", name: "Pro", description: "For planning a life, not a list.", monthlyInr: price("pro"), annualInr: price("pro-annual"), trialDays: 14, available: true, subscribers: mix.Pro! + mix["Pro (annual)"]!, includes: [...SAMPLE_PLANS[2].features] },
    ];
  },
  subscribers, payments, coupons, refunds,
};
