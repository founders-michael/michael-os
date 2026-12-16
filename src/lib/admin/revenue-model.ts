/**
 * The shape of billing and referrals, and the money rules that do not depend on a gateway. Pure. A real
 * implementation replaces `mock/billing-mock.ts` and `mock/referrals-mock.ts` by satisfying these interfaces; the
 * screens do not change. No card number, UPI id or bank account appears in any type here, so none can be shown.
 */

export const GST_RATE = 0.18;

/** A price people see includes GST. Inside the seller's state it is half central, half state; elsewhere integrated. Paise, so the parts add up. */
export function gstSplit(totalInr: number, intraState: boolean) {
  const totalPaise = Math.round(totalInr * 100);
  const taxable = Math.round(totalPaise / (1 + GST_RATE));
  const gst = totalPaise - taxable;
  const cgst = intraState ? Math.floor(gst / 2) : 0;
  return { total: totalPaise / 100, taxable: taxable / 100, gst: gst / 100, cgst: cgst / 100, sgst: intraState ? (gst - cgst) / 100 : 0, igst: intraState ? 0 : gst / 100 };
}

/** What a yearly price saves against twelve monthly ones. */
export const annualSaving = (monthlyInr: number, annualInr: number) => (monthlyInr > 0 && annualInr > 0 ? Math.max(0, 1 - annualInr / (monthlyInr * 12)) : 0);

export type BillingPlanKey = "free" | "plus" | "pro";
export type BillingPlan = { key: BillingPlanKey; name: string; description: string; monthlyInr: number; annualInr: number; trialDays: number; available: boolean; subscribers: number; includes: string[] };

export const SUBSCRIPTION_STATUSES = { active: "Active", trialing: "Trial", past_due: "Payment due", cancelling: "Ends at period end" } as const;
export type SubscriptionStatus = keyof typeof SUBSCRIPTION_STATUSES;
export type Subscriber = { id: string; name: string; email: string; plan: Exclude<BillingPlanKey, "free">; cycle: "monthly" | "annual"; status: SubscriptionStatus; since: string; renewsAt: string; amountInr: number };

export const PAYMENT_STATUSES = { paid: "Paid", failed: "Failed", refunded: "Refunded", pending: "Pending" } as const;
export type PaymentStatus = keyof typeof PAYMENT_STATUSES;
export type Payment = { id: string; invoice: string; subscriber: string; email: string; plan: string; amountInr: number; method: string; status: PaymentStatus; failure: string | null; at: string; state: string; intraState: boolean };

export type Coupon = { code: string; kind: "percent" | "flat"; value: number; redeemed: number; limit: number | null; expiresAt: string | null; paused: boolean };
export type CouponDraft = Pick<Coupon, "code" | "kind" | "value" | "limit" | "expiresAt">;

/** Why a coupon cannot be created, or null. */
export function couponProblem(draft: CouponDraft, existing: readonly string[], now: Date): string | null {
  if (!/^[A-Z0-9]{4,16}$/.test(draft.code)) return "Use 4 to 16 capital letters and numbers.";
  if (existing.includes(draft.code)) return "That code exists already.";
  if (!Number.isInteger(draft.value) || draft.value < 1) return "Give a whole number.";
  if (draft.kind === "percent" && draft.value > 100) return "A percentage cannot be over 100.";
  if (draft.kind === "flat" && draft.value > 10_000) return "Keep a flat discount to ₹10,000 or less.";
  if (draft.limit !== null && (!Number.isInteger(draft.limit) || draft.limit < 1)) return "Leave the limit empty, or give a whole number.";
  if (draft.expiresAt !== null && !(new Date(draft.expiresAt) > now)) return "Choose an end date in the future.";
  return null;
}

export const REFUND_STATUSES = { pending: "Waiting", approved: "Approved", rejected: "Rejected", escalated: "Escalated" } as const;
export type RefundStatus = keyof typeof REFUND_STATUSES;
export type Refund = { id: string; invoice: string; subscriber: string; amountInr: number; reason: string; requestedBy: string; requestedAt: string; status: RefundStatus };

export type BillingOverview = {
  mrrInr: number; mrrChange: number; arrInr: number; arpuInr: number; subscribers: number; churnRate: number; trials: number; trialConversion: number; failedPayments: number; refundsInr: number;
  mrrByPlan: Array<{ label: string; plus: number; pro: number; annual: number }>; planMix: Array<{ label: string; value: number }>;
  movement: { opening: number; added: number; upgraded: number; downgraded: number; lost: number; closing: number };
  methods: Array<{ label: string; value: number }>; failures: Array<{ reason: string; count: number; recovered: number }>;
};

export interface BillingSource {
  /** True while the numbers are made up. The screens show the Sample data badge on it. */
  sample: boolean;
  overview(rangeKey: string): BillingOverview;
  plans(): BillingPlan[];
  subscribers(): Subscriber[];
  payments(): Payment[];
  coupons(): Coupon[];
  refunds(): Refund[];
}

// ---------------------------------------------------------------- referrals

export type ReferralCampaign = { id: string; name: string; offer: string; state: "live" | "scheduled" | "ended"; from: string; to: string | null; joined: number; paid: number };
export type Referrer = { id: string; name: string; joined: number; paid: number; earnedInr: number; flagged: boolean };
export type RewardStatus = "pending" | "approved" | "held";
export type Reward = { id: string; referrer: string; referrerId: string; amountInr: number; joinedPeople: number; since: string; flagged: boolean; status: RewardStatus };
export type FraudSignal = { key: string; title: string; description: string; hits: number };
export type FlaggedReferrer = { id: string; name: string; signals: string[]; joined: number; heldInr: number; status: "review" | "cleared" | "blocked" };
export type Payout = { id: string; batch: string; people: number; amountInr: number; method: string; status: "paid" | "processing" | "failed"; at: string };
export type ReferralRules = { referrerInr: number; friendDiscountPercent: number; holdDays: number; monthlyCapInr: number; minimumPayoutInr: number; enabled: boolean };

/** Bulk approval never touches a flagged account: someone has to look at those one by one. */
export function approvableRewards(rewards: readonly Reward[], flagged: ReadonlySet<string> = new Set()) {
  const approve = rewards.filter((reward) => reward.status === "pending" && !reward.flagged && !flagged.has(reward.referrerId));
  return { approve, skipped: rewards.length - approve.length, totalInr: approve.reduce((sum, reward) => sum + reward.amountInr, 0) };
}

export function referralRulesProblem(rules: ReferralRules): string | null {
  if (!(rules.referrerInr >= 0 && rules.referrerInr <= 5_000)) return "Keep the reward between ₹0 and ₹5,000.";
  if (!(rules.friendDiscountPercent >= 0 && rules.friendDiscountPercent <= 100)) return "The friend's discount is 0 to 100%.";
  if (!(rules.holdDays >= 7 && rules.holdDays <= 90)) return "Hold rewards for 7 to 90 days, so a refunded payment is never rewarded.";
  if (rules.monthlyCapInr < rules.referrerInr) return "The monthly cap must cover at least one reward.";
  if (!(rules.minimumPayoutInr >= 0 && rules.minimumPayoutInr <= 10_000)) return "Keep the smallest payout to ₹10,000 or less.";
  return null;
}

export interface ReferralSource {
  sample: boolean;
  overview(rangeKey: string, labels: readonly string[]): { referred: number; paid: number; rate: number; revenueInr: number; outstandingInr: number; change: number; growth: Array<{ label: string; joined: number; paid: number }> };
  campaigns(): ReferralCampaign[];
  referrers(): Referrer[];
  rewards(): Reward[];
  signals(): FraudSignal[];
  flagged(): FlaggedReferrer[];
  payouts(): Payout[];
  rules(): ReferralRules;
}
