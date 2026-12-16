import { sampleSeries, seeded } from "@/lib/admin/mock/sample";

/* MOCK: replace with real source — there is no payment gateway, plan or subscription table yet.
 * Needs: plans and subscriptions (e.g. Razorpay Subscriptions via its server SDK, webhooks into a
 * Subscription table), invoices and refunds. Card and UPI details are never stored here. */

export const SAMPLE_PLANS = [
  { key: "free", name: "Free", priceInr: 0, interval: "month", features: ["Tasks, goals, habits", "Michael: 20 messages a day", "1 life area"] },
  { key: "plus", name: "Plus", priceInr: 299, interval: "month", features: ["Everything in Free", "Michael: 200 messages a day", "Focus mode and insights"] },
  { key: "pro", name: "Pro", priceInr: 699, interval: "month", features: ["Everything in Plus", "Unlimited Michael", "What-if simulator, knowledge hub"] },
  { key: "pro-annual", name: "Pro (annual)", priceInr: 6_990, interval: "year", features: ["Pro, billed yearly", "Two months free"] },
] as const;

export function sampleRevenue(seed: string, points: number) {
  const random = seeded(`revenue:${seed}`);
  const mrr = Math.round(2_640_000 + random() * 380_000);
  const subscribers = Math.round(6_900 + random() * 900);
  // The paying plans add up to the paying count exactly.
  const plus = Math.round(subscribers * 0.62), pro = Math.round(subscribers * 0.31);
  return {
    sample: true as const,
    mrrInr: mrr,
    mrrChange: 0.041 + random() * 0.03,
    arrInr: mrr * 12,
    arpuInr: Math.round(mrr / subscribers),
    subscribers,
    trialConversion: 0.18 + random() * 0.05,
    churnRate: 0.021 + random() * 0.01,
    refundsInr: Math.round(18_000 + random() * 9_000),
    failedPayments: Math.round(40 + random() * 30),
    mrrSeries: sampleSeries(`mrr:${seed}`, points, mrr * 0.92, 0.004, 0.015),
    planMix: [
      { label: "Free", value: Math.round(subscribers * 3.6) },
      { label: "Plus", value: plus },
      { label: "Pro", value: pro },
      { label: "Pro (annual)", value: subscribers - plus - pro },
    ],
  };
}

/* MOCK: replace with real source — "started a trial" and "paid" need a subscription table and payment webhooks. */
export function sampleUpgradeFunnel(seed: string) {
  const random = seeded(`upgrade:${seed}`);
  const viewed = Math.round(3_200 + random() * 900);
  const trial = Math.round(viewed * (0.28 + random() * 0.05));
  const paid = Math.round(trial * (0.19 + random() * 0.04));
  return {
    sample: true as const,
    rate: paid / viewed,
    steps: [{ label: "Saw the plans", value: viewed }, { label: "Started a trial", value: trial }, { label: "Paid for a plan", value: paid }, { label: "Renewed once", value: Math.round(paid * 0.86) }],
  };
}
