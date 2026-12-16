/**
 * Plans and subscriptions against a running server, through the test checkout (no money moves):
 *
 * - authorization: no session, and a signed-in account without LifestyleOS, are refused every personal route;
 *   the webhook refuses an unsigned call;
 * - isolation: one person cannot approve, confirm or cancel another's checkout, nor see their payments;
 * - the flow: a first subscription gets the plan's trial, cancelling a trial ends it now, a second subscription
 *   gets no trial and is paid at once, cancelling a paid one keeps it to the end of the period;
 * - admin: a Finance admin adds a plan, changes its price (a new price row, the old one kept), is refused a stale
 *   edit and a wrong phrase, deletes the plan nobody chose, and cancels someone's subscription at period end.
 *
 *     npm run test:billing      # dev server running, no Razorpay keys (the test checkout)
 *     SMOKE_BASE_URL=http://localhost:3100 npm run test:billing
 *
 * Accounts are @example.test; they, their payments and the smoke's plan are removed at the end. Audit rows stay.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import dotenv from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client";
import { smokeSignUp } from "./smoke-auth";

dotenv.config({ path: ".env.local", quiet: true });
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured locally.");
const base = (process.env.SMOKE_BASE_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString: process.env.DATABASE_URL }) });

const stamp = Date.now();
const emails = { a: `billing-a-${stamp}@example.test`, b: `billing-b-${stamp}@example.test`, none: `billing-none-${stamp}@example.test`, finance: `billing-finance-${stamp}@example.test` };
const planKey = `smk${String(stamp).slice(-6)}`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the smoke reads each route's JSON loosely and asserts on it
type Answer = { status: number; body: Record<string, any> };
async function call(method: string, path: string, cookie?: string, body?: unknown): Promise<Answer> {
  const response = await fetch(`${base}${path}`, {
    method, headers: { origin: base, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? (method === "GET" ? undefined : "{}") : JSON.stringify(body),
  });
  if (response.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, (Number(response.headers.get("retry-after")) || 5) * 1000));
    return call(method, path, cookie, body);
  }
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

async function account(email: string, name: string) {
  const response = await smokeSignUp(base, prisma, { name, email, password: randomBytes(18).toString("base64url") }, { aiConsent: false });
  assert.equal(response.status, 200, `sign-in of ${name}`);
  return response.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; ");
}

const step = (text: string) => console.log(`✓ ${text}`);

try {
  // ------------------------------------------------------------ authorization
  for (const [method, path] of [["GET", "/api/billing"], ["POST", "/api/billing/checkout"], ["POST", "/api/billing/checkout/confirm"], ["POST", "/api/billing/cancel"]] as const) {
    assert.equal((await call(method, path)).status, 401, `no session: ${method} ${path}`);
  }
  const testRoute = await call("POST", "/api/billing/checkout/test");
  assert.ok(testRoute.status === 401 || testRoute.status === 404, `no session: the test checkout answers ${testRoute.status}`);
  step("no session is refused every personal billing route");

  const none = await account(emails.none, "Isha Menon");
  const noneUser = await prisma.user.findUniqueOrThrow({ where: { email: emails.none }, select: { id: true } });
  await prisma.userProductPermission.deleteMany({ where: { userId: noneUser.id, permission: "LIFESTYLE_OS_ACCESS" } });
  assert.equal((await call("GET", "/api/billing", none)).status, 401, "without LifestyleOS");
  assert.equal((await call("POST", "/api/billing/checkout", none, { plan: "plus", interval: "MONTHLY" })).status, 401, "without LifestyleOS: checkout");
  step("an account without LifestyleOS is refused");

  const unsigned = await call("POST", "/api/billing/webhook", undefined, { event: "subscription.activated", payload: {} });
  assert.ok([400, 401, 503].includes(unsigned.status), `the webhook answers an unsigned call with ${unsigned.status}`);
  step(`the webhook refuses an unsigned call (${unsigned.status})`);

  // ------------------------------------------------------------ the flow
  const a = await account(emails.a, "Arjun Rao");
  const b = await account(emails.b, "Meera Pillai");
  const first = await call("GET", "/api/billing", a);
  assert.equal(first.status, 200);
  assert.equal(first.body.gateway?.name, "test", "this smoke needs the test checkout: a development server without Razorpay keys");
  assert.equal(first.body.subscription, null);
  const plus = first.body.plans.find((plan: { key: string }) => plan.key === "plus");
  const pro = first.body.plans.find((plan: { key: string }) => plan.key === "pro");
  assert.ok(plus && pro, "Plus and Pro are offered");
  const freeKey = first.body.onPlan as string;
  step(`a new account is on ${freeKey}`);

  // A checkout left unfinished does not use up the trial: the next one still has it.
  const abandoned = await call("POST", "/api/billing/checkout", a, { plan: "pro", interval: "MONTHLY" });
  assert.equal(abandoned.status, 201, JSON.stringify(abandoned.body));
  const checkout = await call("POST", "/api/billing/checkout", a, { plan: "plus", interval: "MONTHLY" });
  assert.equal(checkout.status, 201, JSON.stringify(checkout.body));
  assert.equal(checkout.body.kind, "subscribe");
  assert.equal(checkout.body.trialDays, plus.trialDays, "a first subscription gets the plan's trial, even after an unfinished checkout");
  assert.equal((await prisma.subscription.findFirstOrThrow({ where: { id: abandoned.body.subscriptionId }, select: { status: true } })).status, "EXPIRED", "starting again expires the unfinished checkout");
  const subscriptionId = checkout.body.subscriptionId as string;

  assert.equal((await call("POST", "/api/billing/checkout/test", b, { subscriptionId, outcome: "paid" })).status, 404, "B cannot approve A's checkout");
  assert.equal((await call("POST", "/api/billing/checkout/confirm", b, { subscriptionId, paymentId: "pay_ABCDEFGHIJKLMN", signature: "0".repeat(64) })).status, 404, "B cannot confirm A's checkout");
  assert.equal((await call("POST", "/api/billing/cancel", b)).body.code, "NO_SUBSCRIPTION", "B has nothing to cancel");
  step("another person cannot approve, confirm or cancel it");

  const failed = await call("POST", "/api/billing/checkout/test", a, { subscriptionId, outcome: "failed" });
  assert.equal(failed.status, 200);
  assert.equal(failed.body.onPlan, freeKey, "a failed payment changes nothing");
  assert.equal(failed.body.payments.rows[0]?.status, "FAILED");
  const paid = await call("POST", "/api/billing/checkout/test", a, { subscriptionId, outcome: "paid" });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.onPlan, "plus");
  assert.equal(paid.body.subscription.status, plus.trialDays > 0 ? "AUTHENTICATED" : "ACTIVE");
  step(`after a failed try, approving puts A on Plus${plus.trialDays ? ` with a ${plus.trialDays}-day trial` : ""}`);

  const seenByB = await call("GET", "/api/billing", b);
  assert.equal(seenByB.body.onPlan, freeKey);
  assert.equal(seenByB.body.subscription, null);
  assert.equal(seenByB.body.payments.pagination.total, 0, "B sees none of A's payments");
  step("B's page shows nothing of A's");

  assert.equal((await call("POST", "/api/billing/checkout", a, { plan: "plus", interval: "MONTHLY" })).body.code, "ALREADY_ON_PLAN");
  const cancelledTrial = await call("POST", "/api/billing/cancel", a);
  assert.equal(cancelledTrial.status, 200);
  if (plus.trialDays > 0) {
    assert.equal(cancelledTrial.body.onPlan, freeKey, "cancelling a trial ends it now");
    assert.equal(cancelledTrial.body.hadTrial, true);
    step("cancelling the trial ends it now");

    const second = await call("POST", "/api/billing/checkout", a, { plan: "pro", interval: "YEARLY" });
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal(second.body.trialDays, 0, "only a first subscription gets a trial");
    const active = await call("POST", "/api/billing/checkout/test", a, { subscriptionId: second.body.subscriptionId, outcome: "paid" });
    assert.equal(active.body.onPlan, "pro");
    assert.equal(active.body.subscription.status, "ACTIVE");
    assert.equal(active.body.payments.rows[0]?.status, "CAPTURED");
    assert.equal(active.body.payments.rows[0]?.amountPaise, pro.yearlyPaise);
    step("a second subscription has no trial and is paid at once");

    const ending = await call("POST", "/api/billing/cancel", a);
    assert.equal(ending.body.onPlan, "pro", "a paid period runs to its end");
    assert.equal(ending.body.subscription.cancelAtPeriodEnd, true);
    step("cancelling a paid subscription keeps it to the end of the period");
  }

  // ------------------------------------------------------------ admin
  const finance = await account(emails.finance, "Neha Kulkarni");
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: emails.finance }, select: { id: true, sessions: { select: { id: true } } } });
  const role = await prisma.adminRole.findUniqueOrThrow({ where: { key: "FINANCE_ADMIN" }, select: { id: true } });
  await prisma.adminAssignment.create({ data: { userId: admin.id, roleId: role.id, reason: "Billing smoke" } });
  await prisma.adminMfaFactor.create({ data: { userId: admin.id, secretCiphertext: "smoke-not-a-secret", confirmedAt: new Date() } });
  await prisma.adminMfaSession.createMany({ data: admin.sessions.map((session) => ({ sessionId: session.id, userId: admin.id, verifiedAt: new Date(), expiresAt: new Date(Date.now() + 600_000) })) });

  const reason = "Billing smoke checks the plan editor";
  const fields = { name: `Smoke ${planKey}`, tagline: "", highlights: ["Everything in Pro"], monthlyInr: 999, yearlyInr: 9990, trialDays: 0, featured: false, available: false };
  assert.equal((await call("POST", "/api/admin/billing/plans", a, { ...fields, key: planKey, limitsFrom: null, reason })).status, 403, "a subscriber is not an admin");
  const created = await call("POST", "/api/admin/billing/plans", finance, { ...fields, key: planKey, limitsFrom: null, reason });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const planId = (await prisma.billingPlan.findUniqueOrThrow({ where: { key: planKey }, select: { id: true } })).id;
  assert.equal((await call("POST", "/api/admin/billing/plans", finance, { ...fields, key: planKey, limitsFrom: null, reason })).status, 409, "a key is used once");
  step("a Finance admin adds a plan; its key cannot be reused");

  const listed = (await call("GET", "/api/admin/billing/plans", finance)).body.plans as Array<{ id: string; updatedAt: string }>;
  const stale = listed.find((plan) => plan.id === planId)!.updatedAt;
  const repriced = await call("PATCH", `/api/admin/billing/plans/${planId}`, finance, { ...fields, monthlyInr: 1099, reason, expectedUpdatedAt: stale });
  assert.equal(repriced.status, 200, JSON.stringify(repriced.body));
  const prices = await prisma.billingPrice.findMany({ where: { planId, interval: "MONTHLY" }, select: { amountPaise: true, current: true } });
  assert.deepEqual(prices.map((price) => [price.amountPaise, price.current]).sort(), [[109900, true], [99900, false]], "a new price row; the old one is kept for anyone on it");
  assert.equal((await call("PATCH", `/api/admin/billing/plans/${planId}`, finance, { ...fields, monthlyInr: 1199, reason, expectedUpdatedAt: stale })).status, 409, "an edit made against an old copy is refused");
  step("a price change adds a price; a stale edit is refused");

  assert.equal((await call("DELETE", `/api/admin/billing/plans/${planId}`, finance, { reason, confirmation: "DELETE SOMETHING" })).status, 400, "the wrong phrase");
  const deleted = await call("DELETE", `/api/admin/billing/plans/${planId}`, finance, { reason, confirmation: `DELETE ${planKey.toUpperCase()}` });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(await prisma.billingPlan.count({ where: { key: planKey } }), 0, "a plan nobody chose is deleted");
  step("a plan nobody chose is deleted with the typed phrase");

  const bCheckout = await call("POST", "/api/billing/checkout", b, { plan: "pro", interval: "MONTHLY" });
  await call("POST", "/api/billing/checkout/test", b, { subscriptionId: bCheckout.body.subscriptionId, outcome: "paid" });
  const bRow = await prisma.subscription.findFirstOrThrow({ where: { user: { email: emails.b }, status: { in: ["ACTIVE", "AUTHENTICATED"] } }, select: { id: true, status: true } });
  const adminCancel = await call("POST", `/api/admin/billing/subscriptions/${bRow.id}/cancel`, finance, { reason });
  assert.equal(adminCancel.status, 200, JSON.stringify(adminCancel.body));
  const after = await prisma.subscription.findUniqueOrThrow({ where: { id: bRow.id }, select: { status: true, cancelAtPeriodEnd: true } });
  assert.ok(bRow.status === "AUTHENTICATED" ? after.status === "CANCELLED" : after.cancelAtPeriodEnd, "an admin cancel ends a trial now, a paid period at its end");
  const audited = await prisma.adminAuditLog.findMany({ where: { actorId: admin.id, action: { startsWith: "billing." }, result: "SUCCESS" }, select: { action: true }, take: 50 });
  for (const action of ["billing.plan.create", "billing.plan.price", "billing.plan.delete", "billing.subscription.cancel"]) assert.ok(audited.some((row) => row.action === action), `${action} is audited`);
  step("an admin cancels a subscription; every admin change is in the audit log");

  console.log("Billing smoke passed.");
} finally {
  const users = await prisma.user.findMany({ where: { email: { in: Object.values(emails) } }, select: { id: true } });
  const ids = users.map((user) => user.id);
  await prisma.billingPayment.deleteMany({ where: { userId: { in: ids } } });
  await prisma.subscription.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.verification.deleteMany({ where: { OR: Object.values(emails).map((email) => ({ identifier: { contains: email } })) } });
  await prisma.billingPlan.deleteMany({ where: { key: planKey } });
  await prisma.$disconnect();
}
