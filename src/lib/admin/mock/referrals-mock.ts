import { samplePerson } from "@/lib/admin/mock/people-mock";
import { sampleSeries, seeded } from "@/lib/admin/mock/sample";
import type { ReferralSource } from "@/lib/admin/revenue-model";

/* MOCK: replace with real source — there is no referral programme yet.
 * Needs: a referral code per account, a Referral row when someone joins with one (who, when, which campaign), a
 * Reward row created by the first-payment webhook and held until the refund window closes, a payout route (store
 * credit, or RazorpayX once KYC is done), and fraud signals from sign-in device and payment fingerprints. */

const NOW = Date.UTC(2026, 11, 14, 4, 30);
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY).toISOString();
const REWARD = 150;

const people = () => {
  const random = seeded("referrals:people");
  return Array.from({ length: 24 }, (_, index) => {
    const joined = Math.max(1, Math.round((24 - index) * (0.9 + random() * 0.8)));
    const paid = Math.round(joined * (0.2 + random() * 0.3));
    return { id: `ref_sample_${index + 1}`, name: samplePerson(index * 3 + 5).name, joined, paid, earnedInr: paid * REWARD, flagged: index === 2 || index === 7 || index === 15 };
  });
};

export const sampleReferrals: ReferralSource = {
  sample: true,
  overview(rangeKey, labels) {
    const random = seeded(`referrals:${rangeKey}`);
    const joined = sampleSeries(`referrals:joined:${rangeKey}`, labels.length, 46, 0.012, 0.22);
    const growth = labels.map((label, index) => ({ label, joined: joined[index]!, paid: Math.round(joined[index]! * (0.2 + random() * 0.08)) }));
    const referred = growth.reduce((sum, row) => sum + row.joined, 0), paid = growth.reduce((sum, row) => sum + row.paid, 0);
    return { referred, paid, rate: referred ? paid / referred : 0, revenueInr: paid * 420, outstandingInr: 41_250, change: 0.08 + random() * 0.06, growth };
  },
  campaigns: () => [
    { id: "camp_1", name: "Bring a friend", offer: "₹150 for you, 20% off for them", state: "live", from: at(-120), to: null, joined: 1_842, paid: 437 },
    { id: "camp_2", name: "New Year reset", offer: "₹250 for you, 30% off for them", state: "scheduled", from: at(17), to: at(48), joined: 0, paid: 0 },
    { id: "camp_3", name: "Diwali double", offer: "₹300 for you, 25% off for them", state: "ended", from: at(-52), to: at(-31), joined: 768, paid: 214 },
  ],
  referrers: () => people().sort((a, b) => b.paid - a.paid),
  rewards: () => people().filter((row) => row.paid > 0).slice(0, 16).map((row, index) => ({ id: `rwd_sample_${index + 1}`, referrer: row.name, referrerId: row.id, amountInr: Math.max(1, Math.round(row.paid / 2)) * REWARD, joinedPeople: Math.max(1, Math.round(row.paid / 2)), since: at(-index - 14), flagged: row.flagged, status: row.flagged ? "held" : "pending" })),
  signals: () => [
    { key: "device", title: "Same device", description: "The friend signed up on the referrer's phone or browser.", hits: 14 },
    { key: "payment", title: "Same payment source", description: "One payment fingerprint behind several accounts. The gateway reports the match, never the details.", hits: 6 },
    { key: "burst", title: "Many sign-ups in an hour", description: "Ten or more people joined with one code within sixty minutes.", hits: 3 },
    { key: "refund", title: "Paid, then refunded", description: "The friend asked for the money back inside the hold period.", hits: 9 },
  ],
  flagged: () => people().filter((row) => row.flagged).map((row, index) => ({ id: row.id, name: row.name, signals: [["Same device", "Many sign-ups in an hour"], ["Same payment source"], ["Same device", "Paid, then refunded"]][index % 3]!, joined: row.joined, heldInr: Math.max(1, row.paid) * REWARD, status: "review" as const })),
  payouts: () => [
    { id: "pout_4", batch: "December, first half", people: 118, amountInr: 38_700, method: "Store credit", status: "processing", at: at(0) },
    { id: "pout_3", batch: "November, second half", people: 141, amountInr: 46_350, method: "Store credit", status: "paid", at: at(-14) },
    { id: "pout_2", batch: "November, first half", people: 127, amountInr: 41_100, method: "Store credit", status: "paid", at: at(-29) },
    { id: "pout_1", batch: "October, second half", people: 96, amountInr: 30_600, method: "Store credit", status: "paid", at: at(-45) },
  ],
  rules: () => ({ referrerInr: REWARD, friendDiscountPercent: 20, holdDays: 14, monthlyCapInr: 1_500, minimumPayoutInr: 150, enabled: true }),
};
