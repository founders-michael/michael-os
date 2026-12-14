/**
 * Announcements and the product-news setting, against a running server and the dev database (CLAUDE.md §6).
 *
 * Authorization: the setting refuses an anonymous caller and a user without LifestyleOS; every admin endpoint is
 * covered by `npm run test:admin-authorization`. Isolation: A's choice never changes B's. Behaviour: an announcement
 * reaches exactly its audience; two overlapping runs write one notification per person; somebody who turned news off,
 * was suspended or never asked for email is left out; a cancelled one, one waiting for approval and one that is not
 * due yet send nothing; the database refuses a link out of the app.
 *
 *     npm run test:announcements
 *     SMOKE_BASE_URL=http://localhost:3100 npm run test:announcements
 *
 * Each announcement goes to a beta programme holding only this run's @example.test accounts, so nobody else can get
 * one. The job it calls also does its ordinary work, so a real reminder that is due may go out with it.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import dotenv from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { smokeSignUp } from "./smoke-auth";

dotenv.config({ path: ".env.local", quiet: true });
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured locally.");
const secret = process.env.CRON_SECRET;
if (!secret) throw new Error("CRON_SECRET is not configured locally.");
const base = (process.env.SMOKE_BASE_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString: process.env.DATABASE_URL }) });
const run = randomUUID().slice(0, 8);
const betaKey = `announce-smoke-${run}`;
const names = ["a", "b", "c", "d"] as const;
type Name = (typeof names)[number];
const emailOf = (name: Name) => `announce-${name}-${run}@example.test`;

const call = (path: string, method: string, cookie: string | null, body?: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, {
  method, redirect: "manual", headers: { origin: base, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
async function account(name: Name) {
  const response = await smokeSignUp(base, prisma, { name: `Announce ${name.toUpperCase()}`, email: emailOf(name), password: randomBytes(18).toString("base64url") }, { aiConsent: false });
  assert.equal(response.status, 200, `sign-in of ${name}`);
  return { cookie: response.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; "), id: (await prisma.user.findUniqueOrThrow({ where: { email: emailOf(name) }, select: { id: true } })).id };
}
const runJob = async () => {
  const response = await call("/api/internal/reminders/run", "POST", null, undefined, { authorization: `Bearer ${secret}` });
  assert.equal(response.status, 200, "the scheduler call failed");
};
const NEWS = "/api/account/notifications/news";
const announced = (userId: string, campaignId: string) => prisma.notification.count({ where: { userId, kind: "ANNOUNCEMENT", dedupeKey: `campaign:${campaignId}` } });

try {
  assert.equal((await call(NEWS, "GET", null)).status, 401);
  assert.equal((await call(NEWS, "PUT", null, { inApp: true, email: true })).status, 401);

  const people = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await account(name)] as const))) as Record<Name, Awaited<ReturnType<typeof account>>>;
  const { a, b, c, d } = people;

  await prisma.userProductPermission.deleteMany({ where: { userId: d.id, permission: "LIFESTYLE_OS_ACCESS" } });
  assert.equal((await call(NEWS, "GET", d.cookie)).status, 401, "news setting readable without LifestyleOS");
  assert.equal((await call(NEWS, "PUT", d.cookie, { inApp: true, email: true })).status, 401, "news setting writable without LifestyleOS");

  const read = async (cookie: string) => (await (await call(NEWS, "GET", cookie)).json() as { news: unknown }).news;
  assert.deepEqual(await read(a.cookie), { inApp: true, email: false }, "news by email must start off");
  for (const bad of [{ inApp: true }, { inApp: 1, email: 0 }, { inApp: true, email: true, userId: b.id }]) assert.equal((await call(NEWS, "PUT", a.cookie, bad)).status, 400);
  assert.equal((await call(NEWS, "PUT", a.cookie, { inApp: true, email: true })).status, 200);
  assert.deepEqual(await read(b.cookie), { inApp: true, email: false }, "A's choice changed B's");
  assert.equal((await call(NEWS, "PUT", b.cookie, { inApp: false, email: false })).status, 200);
  assert.deepEqual(await read(a.cookie), { inApp: true, email: true }, "B's choice changed A's");
  const reminders = await (await call("/api/account/notifications", "GET", a.cookie)).json() as { preferences: { email: Record<string, boolean> } };
  assert.deepEqual(reminders.preferences.email, { tasks: true, goals: true, habits: true }, "the news setting changed reminder settings");

  await prisma.userSuspension.create({ data: { userId: c.id, reason: "Announcement smoke", suspendedById: "smoke" } });
  await prisma.featureFlag.create({ data: { key: betaKey, kind: "BETA", name: "Announcement smoke", description: "Removed at the end of the run", enabled: false, allowUserIds: names.map((name) => people[name].id) } });
  const campaign = (data: Partial<Prisma.CampaignUncheckedCreateInput> = {}) => prisma.campaign.create({ data: {
    name: `Smoke ${run}`, inApp: true, email: true, title: "Smoke announcement", body: "Sent by the smoke test.", link: "/tasks", audience: "beta", audienceKey: betaKey,
    status: "SCHEDULED", reason: "Announcement smoke test", recipientEstimate: 2, scheduledFor: new Date(Date.now() - 60_000), createdById: "smoke", ...data,
  }, select: { id: true } });

  await assert.rejects(campaign({ link: "https://evil.example" }), "the database accepted a link out of the app");
  await assert.rejects(campaign({ link: "//evil.example" }), "the database accepted a protocol-relative link");
  await assert.rejects(campaign({ inApp: false, email: false }), "the database accepted an announcement with no channel");

  const due = await campaign();
  const [later, waiting, cancelled] = [await campaign({ scheduledFor: new Date(Date.now() + 3_600_000) }), await campaign({ status: "PENDING_APPROVAL" }), await campaign({ status: "CANCELLED" })];
  await Promise.all([runJob(), runJob()]);
  await runJob();

  assert.equal(await announced(a.id, due.id), 1, "A did not get exactly one notification");
  assert.equal(await announced(b.id, due.id), 0, "somebody who turned news off got one");
  assert.equal(await announced(c.id, due.id), 0, "a suspended account got one");
  assert.equal(await announced(d.id, due.id), 0, "an account without LifestyleOS got one");
  const sent = await prisma.campaign.findUniqueOrThrow({ where: { id: due.id }, select: { status: true, finishedAt: true, deliveries: { select: { userId: true, channel: true, status: true, failure: true } } } });
  assert.equal(sent.status, "SENT");
  assert.ok(sent.finishedAt);
  assert.deepEqual(sent.deliveries.map((row) => `${row.userId === a.id ? "a" : "?"}:${row.channel}:${row.status}`).sort(), ["a:EMAIL:FAILED", "a:IN_APP:SENT"], "deliveries differ from who accepted what");
  assert.match(sent.deliveries.find((row) => row.channel === "EMAIL")!.failure!, /cannot receive mail/);
  for (const [why, item] of [["not due", later], ["waiting for approval", waiting], ["cancelled", cancelled]] as const) {
    assert.equal(await prisma.campaignDelivery.count({ where: { campaignId: item.id } }), 0, `an announcement that is ${why} was sent`);
  }
  const bell = await (await call("/api/notifications", "GET", a.cookie)).json() as { notifications: Array<{ kind: string; title: string; link: string | null }> };
  assert.ok(bell.notifications.some((item) => item.kind === "ANNOUNCEMENT" && item.title === "Smoke announcement" && item.link === "/tasks"), "the bell does not show it");

  console.log("Announcements smoke passed: the news setting (anonymous, no LifestyleOS, invalid bodies, isolation), one notification per person under overlapping runs, opt-outs, suspension, approval, schedule and cancellation respected, and links out of the app refused.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "The announcements smoke failed.");
  process.exitCode = 1;
} finally {
  await prisma.campaign.deleteMany({ where: { audienceKey: betaKey } });
  await prisma.featureFlag.deleteMany({ where: { key: betaKey } });
  await prisma.user.deleteMany({ where: { email: { in: names.map(emailOf) } } });
  await prisma.$disconnect();
}
