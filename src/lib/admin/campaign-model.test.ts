import assert from "node:assert/strict";
import test from "node:test";
import { campaignContentSchema, campaignProblem, decisionProblem, isoToIst, istToIso, maskAddress, needsApproval, reachOf, type CampaignInput } from "@/lib/admin/campaign-model";
import { NOTIFICATION_TYPES, readSwitches, sends, SWITCH_DEFAULTS } from "@/lib/notification-types";

const now = new Date("2026-12-14T06:00:00Z");
const input: CampaignInput = { name: "Month planning", inApp: true, email: false, title: "Plan your month", body: "It is here.", ctaLabel: null, link: "/", audience: "everyone", audienceKey: null, scheduledFor: null, reason: "Launch of month planning" };

test("an announcement needs a channel, a message that fits the bell, and a time that is still ahead", () => {
  assert.equal(campaignProblem(input, now), null);
  assert.match(campaignProblem({ ...input, inApp: false }, now)!, /channel/);
  assert.match(campaignProblem({ ...input, body: "x".repeat(501) }, now)!, /500/);
  assert.equal(campaignProblem({ ...input, inApp: false, email: true, body: "x".repeat(900) }, now), null);
  assert.match(campaignProblem({ ...input, scheduledFor: "2026-12-14T05:00:00Z" }, now)!, /passed/);
  assert.match(campaignProblem({ ...input, scheduledFor: "2027-06-01T05:00:00Z" }, now)!, /90 days/);
});

test("a beta audience names its programme, and no other audience does", () => {
  assert.match(campaignProblem({ ...input, audience: "beta" }, now)!, /beta/);
  assert.match(campaignProblem({ ...input, audienceKey: "month-planning" }, now)!, /beta/);
  assert.equal(campaignProblem({ ...input, audience: "beta", audienceKey: "month-planning" }, now), null);
});

test("the button leads only to a screen of the app", () => {
  for (const link of ["https://evil.example", "//evil.example", "javascript:alert(1)", "/admin"]) assert.equal(campaignContentSchema.safeParse({ ...input, link }).success, false, link);
  assert.equal(campaignContentSchema.safeParse({ ...input, title: "Two\nlines" }).success, false);
});

test("more than 10,000 people needs a second admin; exactly 10,000 does not", () => {
  assert.equal(needsApproval(10_000), false);
  assert.equal(needsApproval(10_001), true);
});

test("someone reached on two channels is one person", () => {
  const size = { people: 100, inApp: 90, email: 20, either: 92 };
  assert.equal(reachOf(size, { inApp: true, email: true }), 92);
  assert.equal(reachOf(size, { inApp: true, email: false }), 90);
  assert.equal(reachOf(size, { inApp: false, email: true }), 20);
  assert.equal(reachOf(size, { inApp: false, email: false }), 0);
});

test("a typed time is Indian time, both ways", () => {
  assert.equal(istToIso("2026-12-20T18:30"), "2026-12-20T13:00:00.000Z");
  assert.equal(isoToIst("2026-12-20T13:00:00.000Z"), "2026-12-20T18:30");
  assert.equal(istToIso("tomorrow"), null);
});

test("an address is masked down to its first letter and its domain", () => {
  assert.equal(maskAddress("asha@example.com"), "a•••@example.com");
  assert.equal(maskAddress("@example.com"), "•••");
});

test("nothing is paused until someone pauses it, and what everyone depends on has no switch", () => {
  assert.ok(Object.values(readSwitches(null)).every(Boolean));
  assert.equal(sends(readSwitches({ "taskReminder.email": false, "unknown.email": false }), "taskReminder", "email"), false);
  assert.equal(sends(readSwitches({ "taskReminder.email": false }), "taskReminder", "inApp"), true);
  assert.ok(!Object.keys(SWITCH_DEFAULTS).some((key) => key.startsWith("emailVerification")));
  assert.ok(NOTIFICATION_TYPES.filter((type) => type.fixed).every((type) => type.kind === null));
});

test("nobody approves their own announcement, and a decision fits where it stands", () => {
  const waiting = { status: "PENDING_APPROVAL" as const, createdById: "a" };
  assert.equal(decisionProblem("approve", waiting, "b"), null);
  assert.equal(decisionProblem("approve", waiting, "a")?.own, true);
  assert.match(decisionProblem("approve", { ...waiting, status: "SCHEDULED" }, "b")!.message, /not waiting/);
  assert.equal(decisionProblem("cancel", waiting, "a"), null);
  assert.match(decisionProblem("cancel", { ...waiting, status: "SENT" }, "a")!.message, /already been sent/);
  assert.match(decisionProblem("retry", { ...waiting, status: "CANCELLED" }, "a")!.message, /sent can be retried/);
});
