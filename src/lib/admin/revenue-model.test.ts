import assert from "node:assert/strict";
import test from "node:test";
import { annualSaving, approvableRewards, couponProblem, gstSplit, referralRulesProblem, type Reward } from "@/lib/admin/revenue-model";
import { sampleBilling } from "@/lib/admin/mock/billing-mock";
import { sampleReferrals } from "@/lib/admin/mock/referrals-mock";

test("GST is inside the price, and its parts always add up to it", () => {
  assert.deepEqual(gstSplit(118, true), { total: 118, taxable: 100, gst: 18, cgst: 9, sgst: 9, igst: 0 });
  assert.deepEqual(gstSplit(118, false), { total: 118, taxable: 100, gst: 18, cgst: 0, sgst: 0, igst: 18 });
  for (const price of [299, 699, 2_990, 6_990, 1]) for (const intra of [true, false]) {
    const split = gstSplit(price, intra);
    assert.equal(Math.round((split.taxable + split.cgst + split.sgst + split.igst) * 100), price * 100, `${price}`);
  }
});

test("a yearly price is compared with twelve monthly ones", () => {
  assert.equal(Math.round(annualSaving(699, 6_990) * 100), 17);
  assert.equal(annualSaving(0, 0), 0);
  assert.equal(annualSaving(100, 1_500), 0);
});

test("coupons are checked before they exist", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  const draft = { code: "NEWYEAR27", kind: "percent" as const, value: 20, limit: null, expiresAt: null };
  assert.equal(couponProblem(draft, [], now), null);
  assert.match(couponProblem({ ...draft, code: "new year" }, [], now)!, /capital letters/);
  assert.match(couponProblem(draft, ["NEWYEAR27"], now)!, /exists/);
  assert.match(couponProblem({ ...draft, value: 120 }, [], now)!, /over 100/);
  assert.match(couponProblem({ ...draft, expiresAt: "2026-12-01T00:00:00Z" }, [], now)!, /future/);
});

test("bulk approval skips flagged accounts and anything not waiting", () => {
  const reward = (id: string, over: Partial<Reward>): Reward => ({ id, referrer: id, referrerId: id, amountInr: 150, joinedPeople: 1, since: "2026-12-01", flagged: false, status: "pending", ...over });
  const rows = [reward("a", {}), reward("b", { flagged: true }), reward("c", { status: "approved" }), reward("d", {})];
  const result = approvableRewards(rows, new Set(["d"]));
  assert.deepEqual(result.approve.map((row) => row.id), ["a"]);
  assert.equal(result.skipped, 3);
  assert.equal(result.totalInr, 150);
});

test("referral rules keep a reward inside the cap and out of the refund window", () => {
  const rules = sampleReferrals.rules();
  assert.equal(referralRulesProblem(rules), null);
  assert.match(referralRulesProblem({ ...rules, holdDays: 3 })!, /refunded/);
  assert.match(referralRulesProblem({ ...rules, monthlyCapInr: 10 })!, /cap/);
});

test("the sample source is marked, steady between loads, and adds up", () => {
  assert.equal(sampleBilling.sample, true);
  assert.equal(sampleReferrals.sample, true);
  assert.deepEqual(sampleBilling.payments(), sampleBilling.payments());
  const { movement } = sampleBilling.overview("30d");
  assert.equal(movement.opening + movement.added + movement.upgraded - movement.downgraded - movement.lost, movement.closing);
  assert.ok(sampleBilling.subscribers().every((row) => row.email.endsWith("@example.test")));
  // Nothing that looks like a card number or a UPI id, anywhere.
  const text = JSON.stringify([sampleBilling.payments(), sampleBilling.subscribers(), sampleBilling.refunds()]);
  assert.equal(/\b\d{12,19}\b/.test(text), false, "a long number");
  assert.equal(/@(ok|ybl|upi|paytm)|vpa|cardNumber/i.test(text), false, "a payment handle");
});
