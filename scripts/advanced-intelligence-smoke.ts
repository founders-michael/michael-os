/**
 * PR 3 (LifestyleOS advanced intelligence) against a running dev server, the intelligence engine and the dev
 * database.
 *
 * Every new endpoint is checked for authorization (anonymous, no LifestyleOS entitlement) and cross-user
 * isolation (user B never reads or changes user A's records), plus the behaviour that needs the database:
 * forecasts on real goals, scenario approvals (user-scoped, tamper-proof, used once), knowledge links and
 * idempotent saves, the focus lifecycle with stale and deleted-task sessions, evidence-based proposals applied
 * only on Apply, check-in and alert delivery through the reminder job with dedupe, opt-out and quiet hours, and
 * account deletion of every new table. Deletes only the @example.test accounts it created, in its finally
 * (CLAUDE.md §6).
 */
import dotenv from "dotenv";
import { randomUUID } from "node:crypto";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client";
import { smokeSignUp } from "./smoke-auth";
import { requestHash } from "../src/lib/idempotency-model";

dotenv.config({ path: ".env.local" });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not configured locally.");
const secret = process.env.CRON_SECRET;
if (!secret) throw new Error("CRON_SECRET is not configured locally.");
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString }) });
const base = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const suffix = randomUUID().slice(0, 8);
const emails = { a: `adv-a-${suffix}@example.test`, b: `adv-b-${suffix}@example.test`, c: `adv-c-${suffix}@example.test`, d: `adv-d-${suffix}@example.test` };
const password = `AdvSmoke-${randomUUID()}-Aa9!`;
const ZONE = "Asia/Kolkata";
const DAY = 86_400_000;

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const cookieFrom = (response: Response) => response.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; ");
type Json = Record<string, unknown>;
async function call(path: string, method: string, cookie: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, {
    method, redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), origin: base, ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json: Json = {};
  try { json = text ? JSON.parse(text) as Json : {}; } catch { json = {}; }
  return { status: response.status, json, headers: response.headers };
}
const runJob = async () => {
  const response = await call("/api/internal/reminders/run", "POST", null, undefined, { authorization: `Bearer ${secret}` });
  assert(response.status === 200, `The reminder job answered ${response.status}.`);
  return response.json;
};

const localDate = (offset = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offset * DAY));
const localClock = (shiftMinutes = 0) => new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + shiftMinutes * 60_000));
const isoWeekday = (date: string) => { const day = new Date(`${date}T00:00:00Z`).getUTCDay(); return day === 0 ? 7 : day; };
const shift = (date: string, days: number) => { const value = new Date(`${date}T00:00:00Z`); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10); };
const thisMonday = () => shift(localDate(), 1 - isoWeekday(localDate()));

async function account(email: string) {
  const response = await smokeSignUp(base, prisma, { name: "Advanced Smoke", email, password });
  assert(response.ok, `Sign-up failed (${response.status}).`);
  const cookie = cookieFrom(response);
  const id = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const profile = { preferredName: "Adv", timeZone: ZONE, locationLabel: null, wakeUpTime: "06:30", bedtime: "22:30", workStartTime: "09:30", workEndTime: "18:00", workDays: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"], priorities: ["Health"], focusSessionMinutes: 50, breakDurationMinutes: 10, planningStyle: "BALANCED", onboardingStep: 5 };
  assert((await call("/api/profile", "PATCH", cookie, profile)).status === 200, "Profile save failed.");
  assert((await call("/api/profile/complete", "POST", cookie)).status < 300, "Completing onboarding failed.");
  return { cookie, id };
}
type Account = Awaited<ReturnType<typeof account>>;
type Accounts = { a: Account; b: Account; c: Account };

const endpoints: Array<[string, string, unknown?]> = [
  ["/api/goals/x/forecast", "GET"],
  ["/api/scenarios/interpret", "POST", { text: "What if I study 3 hours a week?" }],
  ["/api/scenarios/simulate", "POST", { scenarios: [{ label: "X", commitments: [{ title: "X", minutesPerWeek: 60, weeks: 1, startWeek: "2026-12-07" }] }] }],
  ["/api/scenarios/commit", "POST", { token: "x".repeat(32) }],
  ["/api/knowledge", "GET"], ["/api/knowledge", "POST", { title: "X", body: "X" }],
  ["/api/knowledge/x", "GET"], ["/api/knowledge/x", "PATCH", { title: "X" }], ["/api/knowledge/x", "DELETE"],
  ["/api/focus", "GET"], ["/api/focus", "POST", { plannedMinutes: 25 }], ["/api/focus/x", "POST", { action: "pause" }],
  ["/api/focus/history", "GET"], ["/api/focus/next", "GET"],
  ["/api/check-ins?period=daily", "GET"], ["/api/check-ins/settings", "GET"],
  ["/api/check-ins/settings", "PUT", { mode: "DAILY", dailyTime: "20:30", weekday: 7, weeklyTime: "18:00", pausedUntil: null, inApp: true }],
  ["/api/alerts", "GET"], ["/api/alerts/settings", "GET"], ["/api/alerts/settings", "PUT", { enabled: true, time: "18:00", muted: [], inApp: true }],
  ["/api/learning", "GET"],
];

async function checkAuthorization(c: Account) {
  for (const [path, method, body] of endpoints) {
    assert((await call(path, method, null, body)).status === 401, `${method} ${path} allowed an anonymous caller.`);
    const denied = (await call(path, method, c.cookie, body)).status;
    assert(denied === 401 || denied === 403, `${method} ${path} allowed a caller without LifestyleOS (${denied}).`);
  }
}

async function forecasts({ a, b }: Accounts) {
  const goal = (await call("/api/goals", "POST", a.cookie, { title: "Run a half marathon", targetDate: shift(localDate(), 120) })).json.goal as Json;
  assert(goal?.id, "A could not create a goal.");
  const own = await call(`/api/goals/${goal.id}/forecast`, "GET", a.cookie);
  assert(own.status === 200 && (own.json.forecast as Json)?.status === "insufficient_data", `A fresh goal was forecast as ${JSON.stringify(own.json)}: it has no history to measure.`);
  assert(own.headers.get("cache-control")?.includes("no-store") && own.headers.get("vary")?.includes("Cookie"), "The forecast lost the private response headers.");
  assert((await call(`/api/goals/${goal.id}/forecast?weeklyPace=2`, "GET", a.cookie)).status === 200, "An assumed pace was refused.");
  assert((await call(`/api/goals/${goal.id}/forecast?weeklyPace=-1`, "GET", a.cookie)).status === 400, "A negative pace was accepted.");
  assert((await call(`/api/goals/${goal.id}/forecast`, "GET", b.cookie)).status === 404, "B read A's goal forecast.");
}

async function scenarios({ a, b }: Accounts) {
  const projects = () => prisma.lifeProject.count({ where: { userId: a.id } });
  const before = await projects();
  const interpreted = await call("/api/scenarios/interpret", "POST", a.cookie, { text: "What if I practise guitar 3 hours a week for two months?" });
  assert(interpreted.status === 200, `Interpreting a what-if answered ${interpreted.status}.`);
  // Which path answered: the model (with AI consent and allowed terms) or the engine's rules.
  console.log(`    interpretation by ${String(interpreted.json.source)}${interpreted.json.fallback ? ` (fallback: ${String(interpreted.json.fallback)})` : ""}`);
  const body = { scenarios: [{ label: "Guitar", commitments: [{ title: "Guitar practice", minutesPerWeek: 120, weeks: 4, startWeek: thisMonday() }] }] };
  const simulated = await call("/api/scenarios/simulate", "POST", a.cookie, body);
  assert(simulated.status === 200, `Simulating answered ${simulated.status}: ${JSON.stringify(simulated.json)}.`);
  assert(await projects() === before, "Interpreting or simulating wrote a project.");
  // 40 h a week for 52 weeks is past what a project's estimate holds: refused before it is shown as savable.
  const tooBig = { scenarios: [{ label: "Too big", commitments: [{ title: "Too big", minutesPerWeek: 2_400, weeks: 52, startWeek: thisMonday() }] }] };
  assert((await call("/api/scenarios/simulate", "POST", a.cookie, tooBig)).status === 400, "A what-if past a project's estimate limit was simulated.");
  const token = String(((simulated.json.results as Json[])[0].approval as Json).token);
  assert(token.length > 16, "The simulation carried no approval.");
  assert((await call("/api/scenarios/commit", "POST", b.cookie, { token })).status === 409, "B committed A's approval.");
  const middle = Math.floor(token.length / 2);
  const tampered = `${token.slice(0, middle)}${token[middle] === "A" ? "B" : "A"}${token.slice(middle + 1)}`;
  assert((await call("/api/scenarios/commit", "POST", a.cookie, { token: tampered })).status === 409, "A tampered approval was accepted.");
  const committed = await call("/api/scenarios/commit", "POST", a.cookie, { token });
  assert(committed.status === 201 && ((committed.json.committed as Json).projects as Json[]).length === 1, `Committing answered ${committed.status}.`);
  const retried = await call("/api/scenarios/commit", "POST", a.cookie, { token });
  assert(retried.status === 201 && retried.headers.get("idempotent-replayed") === "true", "A repeated commit was not answered from the first one.");
  assert(await projects() === before + 1, "The approval was used twice.");
  assert(await prisma.lifeProject.count({ where: { userId: b.id } }) === 0, "B gained a project from A's scenario.");
}

async function knowledge({ a, b }: Accounts) {
  const goal = (await call("/api/goals", "POST", a.cookie, { title: "Learn Rust" })).json.goal as Json;
  const key = `smoke-${randomUUID()}`;
  const entry = { kind: "LESSON", title: "Borrow checker lessons", body: "Clone less; pass references.", tags: ["rust", "Lessons"], links: { goalIds: [goal.id] } };
  const first = await call("/api/knowledge", "POST", a.cookie, entry, { "Idempotency-Key": key });
  assert(first.status === 201, `Saving a note answered ${first.status}: ${JSON.stringify(first.json)}.`);
  const saved = first.json.entry as Json & { links: { goals: Json[] }; tags: string[] };
  assert(saved.links.goals[0]?.id === goal.id && saved.tags.join(",") === "rust,lessons", "The note lost its link or its tags were not normalised.");
  const replay = await call("/api/knowledge", "POST", a.cookie, entry, { "Idempotency-Key": key });
  assert(replay.status === 201 && replay.headers.get("idempotent-replayed") === "true" && (replay.json.entry as Json).id === saved.id, "A retried save was not replayed.");
  assert((await call("/api/knowledge", "POST", a.cookie, { ...entry, title: "Different" }, { "Idempotency-Key": key })).status === 422, "A key reused for a different note was accepted.");
  // A reservation whose outcome was never recorded says so once past the pending window, rather than "still being
  // saved" until it is pruned; one recorded without its body replays its status alone. Neither runs the write again.
  const unfinishedNote = { ...entry, title: "Unfinished" };
  const unfinishedKey = `smoke-${randomUUID()}`;
  await prisma.idempotencyRecord.create({ data: { userId: a.id, key: unfinishedKey, operation: "POST /api/knowledge", requestHash: requestHash(unfinishedNote), createdAt: new Date(Date.now() - 10 * 60_000) } });
  const unfinished = await call("/api/knowledge", "POST", a.cookie, unfinishedNote, { "Idempotency-Key": unfinishedKey });
  assert(unfinished.status === 409 && unfinished.json.code === "IDEMPOTENCY_UNFINISHED", `An unfinished reservation answered ${unfinished.status} ${String(unfinished.json.code)}.`);
  const bodilessKey = `smoke-${randomUUID()}`;
  await prisma.idempotencyRecord.create({ data: { userId: a.id, key: bodilessKey, operation: "POST /api/knowledge", requestHash: requestHash(unfinishedNote), responseStatus: 201 } });
  const bodiless = await call("/api/knowledge", "POST", a.cookie, unfinishedNote, { "Idempotency-Key": bodilessKey });
  assert(bodiless.status === 201 && bodiless.headers.get("idempotent-replayed") === "true" && Object.keys(bodiless.json).length === 0, "A response stored without its body was not replayed as its status.");
  assert(await prisma.knowledgeEntry.count({ where: { userId: a.id } }) === 1, "The retry saved a second note.");
  const found = await call("/api/knowledge?q=borrow&tag=rust", "GET", a.cookie);
  assert((found.json.entries as Json[]).length === 1, "Search did not find A's note.");
  assert(((await call("/api/knowledge", "GET", b.cookie)).json.entries as Json[]).length === 0, "B listed A's notes.");
  for (const [method, payload] of [["GET"], ["PATCH", { title: "Mine" }], ["DELETE"]] as const) {
    assert((await call(`/api/knowledge/${saved.id}`, method, b.cookie, payload)).status === 404, `B could ${method} A's note.`);
  }
  assert((await call("/api/knowledge", "POST", b.cookie, { title: "Borrowed", body: "x", links: { goalIds: [goal.id] } })).status === 400, "B linked a note to A's goal.");
  assert((await call(`/api/knowledge/${saved.id}`, "PATCH", a.cookie, { sourceUrl: "javascript:alert(1)" })).status === 400, "A non-web source link was accepted.");
  assert((await call(`/api/knowledge/${saved.id}`, "PATCH", a.cookie, { sensitivity: "SENSITIVE" })).status === 200, "Marking a note private failed.");
}

async function focus({ a, b }: Accounts) {
  const task = (await call("/api/tasks", "POST", a.cookie, { title: "Write the design doc" })).json.task as Json;
  assert((await call("/api/focus", "POST", b.cookie, { taskId: task.id, plannedMinutes: 25 })).status === 404, "B focused on A's task.");
  const started = await call("/api/focus", "POST", a.cookie, { taskId: task.id, plannedMinutes: 25, breakMinutes: 5 });
  assert(started.status === 201, `Starting focus answered ${started.status}: ${JSON.stringify(started.json)}.`);
  const session = started.json.session as Json;
  assert((await call("/api/focus", "POST", a.cookie, { plannedMinutes: 25 })).status === 409, "A second session started while one was running.");
  assert((await call(`/api/focus/${session.id}`, "POST", b.cookie, { action: "pause" })).status === 404, "B paused A's session.");
  assert(((await call("/api/focus", "GET", b.cookie)).json.current) === null, "B saw A's running session.");
  for (const action of ["pause", "resume", "distraction"]) assert((await call(`/api/focus/${session.id}`, "POST", a.cookie, { action })).status === 200, `${action} failed.`);
  assert((await call(`/api/focus/${session.id}`, "POST", a.cookie, { action: "resume" })).status === 409, "A running session was resumed.");
  const finished = await call(`/api/focus/${session.id}`, "POST", a.cookie, { action: "finish", outcome: "TASK_DONE" });
  assert(finished.status === 200 && finished.json.askToCompleteTask === true, "Finishing with the task done did not ask about the task.");
  assert((await prisma.task.findUniqueOrThrow({ where: { id: String(task.id) } })).status !== "COMPLETED", "Finishing focus completed the task by itself.");
  assert((await call(`/api/focus/${session.id}`, "POST", a.cookie, { action: "pause" })).status === 409, "A finished session was paused.");

  // A session left running far past its time is closed as interrupted, never counted as focus.
  const stale = (await call("/api/focus", "POST", a.cookie, { plannedMinutes: 25 })).json.session as Json;
  await prisma.focusSession.update({ where: { id: String(stale.id) }, data: { startedAt: new Date(Date.now() - 6 * 3_600_000) } });
  const current = (await call("/api/focus", "GET", a.cookie)).json.current as Json;
  assert(current?.stale === true, "A six-hour-old session was not shown as stale.");
  assert((await call("/api/focus", "POST", a.cookie, { plannedMinutes: 25 })).status === 201, "A new session could not replace a stale one.");
  const closed = await prisma.focusSession.findUniqueOrThrow({ where: { id: String(stale.id) } });
  assert(closed.status === "INTERRUPTED" && closed.focusedSeconds === null, `The stale session became ${closed.status} with ${closed.focusedSeconds} seconds.`);

  // Deleting a task keeps its focus history, unlinked.
  const open = (await call("/api/focus", "GET", a.cookie)).json.current as Json;
  assert((await call(`/api/focus/${open.id}`, "POST", a.cookie, { action: "abandon" })).status === 200, "Abandoning failed.");
  assert((await call(`/api/tasks/${task.id}`, "DELETE", a.cookie)).status < 300, "Deleting a task with focus history failed.");
  assert((await prisma.focusSession.findUniqueOrThrow({ where: { id: String(session.id) } })).taskId === null, "The deleted task's session kept its link.");
  const history = await call("/api/focus/history?page=1&limit=10", "GET", a.cookie);
  assert(history.status === 200 && (history.json.sessions as Json[]).length === 3, `History held ${(history.json.sessions as Json[] | undefined)?.length} sessions, expected 3.`);
  assert(((await call("/api/focus/history", "GET", b.cookie)).json.sessions as Json[]).length === 0, "B saw A's focus history.");
}

async function learning({ a, b }: Accounts) {
  // Evidence written as the records it is read from: completed focus sessions about 25 minutes long ...
  await prisma.focusSession.createMany({
    data: Array.from({ length: 6 }, (_, index) => {
      const startedAt = new Date(Date.now() - (index + 1) * DAY);
      return { userId: a.id, plannedMinutes: 25, status: "COMPLETED" as const, startedAt, endedAt: new Date(startedAt.getTime() + 26 * 60_000), focusedSeconds: (24 + (index % 3)) * 60, outcome: "PROGRESS" as const };
    }),
  });
  // ... and a daily habit done every day for nine weeks except on Saturdays.
  const habit = (await call("/api/habits", "POST", a.cookie, { title: "Morning walk", frequency: "DAILY" })).json.habit as Json;
  assert(habit?.id, "A could not create a habit.");
  await prisma.habit.update({ where: { id: String(habit.id) }, data: { createdAt: new Date(Date.now() - 70 * DAY) } });
  const days = Array.from({ length: 63 }, (_, index) => shift(localDate(), -(index + 1))).filter((date) => isoWeekday(date) !== 6);
  await prisma.habitCheckIn.createMany({ data: days.map((date) => ({ habitId: String(habit.id), localDate: new Date(`${date}T00:00:00.000Z`) })), skipDuplicates: true });

  const outcomesBefore = await prisma.outcomeEvent.count({ where: { userId: a.id } });
  const mine = await call("/api/learning", "GET", a.cookie);
  assert(mine.status === 200, `Learning answered ${mine.status}.`);
  const observations = mine.json.observations as Json[];
  assert(observations.length === 5 && observations.every((item) => item.kind === "measured"), "Observations were not all measured.");
  const proposals = mine.json.proposals as Array<Json & { change: Json; evidence: Json }>;
  assert(Array.isArray(proposals), "Proposals were unavailable: is the intelligence engine running the new rules?");
  const focusProposal = proposals.find((item) => item.kind === "FOCUS_LENGTH");
  const habitProposal = proposals.find((item) => item.kind === "HABIT_WEEKDAY");
  assert(focusProposal?.change.value === 25 && ["medium", "high"].includes(String(focusProposal.confidence)), `Expected a 25-minute focus proposal: ${JSON.stringify(proposals)}.`);
  assert(habitProposal?.key === `habit_weekday:${habit.id}:6` && JSON.stringify(habitProposal.change.value) === "[1,2,3,4,5,7]", `Expected Saturdays to be proposed for removal: ${JSON.stringify(habitProposal)}.`);
  assert(habitProposal.evidence.doneOnDay === 0, "The habit evidence counted Saturdays it was not done.");
  assert(await prisma.outcomeEvent.count({ where: { userId: a.id } }) === outcomesBefore, "Reading proposals wrote an outcome.");
  assert((await prisma.userProfile.findUniqueOrThrow({ where: { userId: a.id } })).focusSessionMinutes === 50, "A proposal changed the profile before Apply.");

  const theirs = (await call("/api/learning", "GET", b.cookie)).json;
  assert((theirs.proposals as Json[]).length === 0, "B received proposals built from A's records.");
  assert(((theirs.observations as Json[]).find((item) => item.key === "focus") as Json).value === "None yet", "B's observations counted A's focus sessions.");
  assert((await call("/api/feedback/proposals", "POST", b.cookie, { key: habitProposal.key, decision: "accept" })).status === 404, "B applied A's habit proposal.");
  assert((await call("/api/feedback/proposals", "POST", a.cookie, { key: "focus_length", decision: "accept", value: 5 })).status === 400, "A client-supplied value was accepted.");

  const applied = await call("/api/feedback/proposals", "POST", a.cookie, { key: habitProposal.key, decision: "accept" });
  assert(applied.status === 200, `Applying the habit proposal answered ${applied.status}.`);
  const changed = await prisma.habit.findUniqueOrThrow({ where: { id: String(habit.id) } });
  assert(changed.frequency === "SELECTED_DAYS" && changed.weekdays.join(",") === "1,2,3,4,5,7", "Apply did not save exactly the previewed days.");
  assert(await prisma.outcomeEvent.count({ where: { userId: a.id, kind: "PROPOSAL_ACCEPTED", subject: habitProposal.key } }) === 1, "The acceptance was not recorded.");
  assert((await call("/api/feedback/proposals", "POST", a.cookie, { key: "focus_length", decision: "dismiss" })).status === 200, "Dismissing failed.");
  const after = (await call("/api/learning", "GET", a.cookie)).json;
  assert(!(after.proposals as Json[]).some((item) => item.kind === "FOCUS_LENGTH" || item.kind === "HABIT_WEEKDAY"), "A decided proposal was shown again.");
  assert((after.history as Json[]).length === 2, "The decisions were not listed.");
  assert((await prisma.userProfile.findUniqueOrThrow({ where: { userId: a.id } })).focusSessionMinutes === 50, "Dismissing changed the profile.");
}

async function checkIns({ a, b }: Accounts) {
  const settings = await call("/api/check-ins/settings", "GET", a.cookie);
  assert((settings.json.settings as Json).mode === "OFF" && settings.json.next === null, "Check-ins were not off by default.");
  const daily = { mode: "DAILY", dailyTime: "20:30", weekday: 7, weeklyTime: "18:00", pausedUntil: null, inApp: true };
  assert((await call("/api/check-ins/settings", "PUT", a.cookie, daily)).json.next !== null, "Turning check-ins on scheduled nothing.");
  assert((await call("/api/check-ins/settings", "PUT", a.cookie, { ...daily, pausedUntil: localDate(-1) })).status === 400, "A pause ending in the past was accepted.");
  assert((await call("/api/check-ins/settings", "PUT", a.cookie, { ...daily, pausedUntil: shift(localDate(), 120) })).status === 400, "A pause longer than 90 days was accepted.");
  assert((await call("/api/check-ins/settings", "PUT", a.cookie, { ...daily, userId: b.id })).status === 400, "Settings accepted an extra field.");

  const task = (await call("/api/tasks", "POST", a.cookie, { title: "Pay the electricity bill", dueDate: localDate() })).json.task as Json;
  assert((await call(`/api/tasks/${task.id}`, "PATCH", a.cookie, { status: "COMPLETED" })).status === 200, "Completing a task failed.");
  const mine = await call(`/api/check-ins?period=daily&date=${localDate()}`, "GET", a.cookie);
  assert(mine.status === 200 && (mine.json.checkIn as Json).facts && JSON.stringify(mine.json.checkIn).includes("1"), `A's check-in answered ${mine.status}.`);
  assert((await call(`/api/check-ins?period=daily&date=${localDate(1)}`, "GET", a.cookie)).status === 400, "A check-in about tomorrow was given.");
  const theirs = await call(`/api/check-ins?period=weekly&date=${localDate()}`, "GET", b.cookie);
  assert(theirs.status === 200 && !JSON.stringify(theirs.json).includes("electricity"), "B's check-in showed A's task.");

  // Delivery: one notification per check-in, never twice, and none for a user who turned the bell off.
  const dueAt = new Date(Date.now() - 60_000);
  await prisma.digestSchedule.update({ where: { userId: a.id }, data: { nextCheckInAt: dueAt } });
  assert((await call("/api/check-ins/settings", "PUT", b.cookie, { ...daily, inApp: false })).status === 200, "B's settings failed.");
  await prisma.digestSchedule.update({ where: { userId: b.id }, data: { nextCheckInAt: dueAt } });
  await runJob();
  const key = `check-in:daily:${new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(dueAt)}`;
  assert(await prisma.notification.count({ where: { userId: a.id, kind: "CHECK_IN", dedupeKey: key } }) === 1, "A's check-in was not delivered once.");
  await prisma.digestSchedule.update({ where: { userId: a.id }, data: { nextCheckInAt: dueAt } });
  await runJob();
  assert(await prisma.notification.count({ where: { userId: a.id, kind: "CHECK_IN" } }) === 1, "A rerun delivered the check-in twice.");
  assert(await prisma.notification.count({ where: { userId: b.id, kind: "CHECK_IN" } }) === 0, "B got a check-in with the bell switched off.");
  assert((await prisma.digestSchedule.findUniqueOrThrow({ where: { userId: a.id } })).nextCheckInAt! > new Date(), "The job did not schedule A's next check-in.");
  // A new clock: every stored send time is forgotten and recomputed on it, so the check-in still comes at 20:30 local.
  const NEW_ZONE = "America/New_York";
  const routine = { timeZone: NEW_ZONE, locationLabel: null, wakeUpTime: "06:30", bedtime: "22:30", workStartTime: "09:30", workEndTime: "18:00", workDays: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"], priorities: ["Health"], focusSessionMinutes: 50, breakDurationMinutes: 10, planningStyle: "BALANCED" };
  assert((await call("/api/profile/routine", "PATCH", a.cookie, routine)).status === 200, "Moving A to a new time zone failed.");
  const moved = await prisma.digestSchedule.findUniqueOrThrow({ where: { userId: a.id } });
  assert(moved.nextCheckInAt === null && moved.nextAlertsAt === null, "A time-zone change kept send times computed on the old clock.");
  await runJob();
  const recomputed = (await prisma.digestSchedule.findUniqueOrThrow({ where: { userId: a.id } })).nextCheckInAt;
  const clockIn = (at: Date, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  assert(recomputed && clockIn(recomputed, NEW_ZONE) === "20:30", `A's next check-in is ${recomputed ? clockIn(recomputed, NEW_ZONE) : "unset"} in the new zone, not 20:30.`);
  await call("/api/profile/routine", "PATCH", a.cookie, { ...routine, timeZone: ZONE });
  assert((await call("/api/check-ins/settings", "PUT", a.cookie, { ...daily, mode: "OFF" })).json.next === null && (await prisma.digestSchedule.findUniqueOrThrow({ where: { userId: a.id } })).nextCheckInAt === null, "Turning check-ins off left one scheduled.");
}

async function alerts({ a, b }: Accounts) {
  const settings = await call("/api/alerts/settings", "GET", a.cookie);
  assert((settings.json.settings as Json).enabled === true && (settings.json.settings as Json).time === "18:00", "Alerts were not on by default at 18:00.");
  // A high-priority task past its date and a task due tomorrow with no time planned.
  const overdue = (await call("/api/tasks", "POST", a.cookie, { title: "Renew passport", priority: "HIGH" })).json.task as Json;
  await prisma.task.update({ where: { id: String(overdue.id) }, data: { dueDate: new Date(`${localDate(-3)}T00:00:00.000Z`) } });
  assert((await call("/api/tasks", "POST", a.cookie, { title: "Send the quarterly report", dueDate: localDate(1) })).status === 201, "A task due tomorrow could not be saved.");

  const preview = await call("/api/alerts", "GET", a.cookie);
  const fired = preview.json.alerts as Array<Json & { why: Json[]; action: Json }>;
  const triggers = fired.map((alert) => alert.trigger);
  assert(triggers.includes("IMPORTANT_TASK_OVERDUE") && triggers.includes("NO_PLAN_TOMORROW"), `The preview fired ${triggers.join(", ")}.`);
  assert(fired.every((alert) => alert.why.length > 0 && String(alert.action.href).startsWith("/")), "An alert lacked its evidence or an in-app action.");
  assert(fired.every((alert) => alert.status === "would_send"), "A fresh alert was not marked to send.");
  assert(await prisma.notification.count({ where: { userId: a.id, kind: "PROACTIVE_ALERT" } }) === 0, "The preview wrote a notification.");
  const theirs = await call("/api/alerts", "GET", b.cookie);
  assert(!JSON.stringify(theirs.json).includes("passport"), "B's alerts showed A's task.");

  // Delivery outside sleep hours, once; a rerun sends nothing new.
  await prisma.userProfile.update({ where: { userId: a.id }, data: { bedtime: "03:00", wakeUpTime: "03:00" } });
  await prisma.digestSchedule.update({ where: { userId: a.id }, data: { nextAlertsAt: new Date(Date.now() - 60_000) } });
  await runJob();
  const sent = await prisma.notification.findMany({ where: { userId: a.id, kind: "PROACTIVE_ALERT" }, select: { dedupeKey: true, link: true } });
  assert(sent.length >= 2 && sent.length <= 3 && sent.every((row) => row.dedupeKey?.startsWith("alert:") && row.link?.startsWith("/")), `A received ${sent.length} alerts.`);
  await prisma.digestSchedule.update({ where: { userId: a.id }, data: { nextAlertsAt: new Date(Date.now() - 60_000) } });
  await runJob();
  assert(await prisma.notification.count({ where: { userId: a.id, kind: "PROACTIVE_ALERT" } }) === sent.length, "A rerun sent an alert twice.");
  assert(((await call("/api/alerts", "GET", a.cookie)).json.alerts as Json[]).filter((alert) => alert.status === "sent").length === sent.length, "The preview did not show what was sent.");

  // Muting, sleep hours, the bell switch and off.
  const all = ["SCHEDULE_CONFLICT", "NO_PLAN_TOMORROW", "MILESTONE_APPROACHING", "HABIT_AT_RISK", "IMPORTANT_TASK_OVERDUE", "WEEK_OVERLOADED", "GOAL_BEHIND_PACE"];
  assert((await call("/api/alerts/settings", "PUT", a.cookie, { enabled: true, time: "18:00", muted: all, inApp: true })).status === 200, "Muting failed.");
  assert(((await call("/api/alerts", "GET", a.cookie)).json.alerts as Json[]).every((alert) => alert.status === "muted" || alert.status === "sent"), "A muted trigger would still send.");
  assert((await call("/api/alerts/settings", "PUT", a.cookie, { enabled: true, time: "18:00", muted: ["NOT_A_TRIGGER"], inApp: true })).status === 400, "An unknown trigger was accepted.");

  const bTask = (await call("/api/tasks", "POST", b.cookie, { title: "B's overdue bill", priority: "HIGH" })).json.task as Json;
  await prisma.task.update({ where: { id: String(bTask.id) }, data: { dueDate: new Date(`${localDate(-2)}T00:00:00.000Z`) } });
  await prisma.userProfile.update({ where: { userId: b.id }, data: { bedtime: localClock(-60), wakeUpTime: localClock(60) } });
  await prisma.digestSchedule.update({ where: { userId: b.id }, data: { nextAlertsAt: new Date(Date.now() - 60_000) } });
  await runJob();
  assert(await prisma.notification.count({ where: { userId: b.id, kind: "PROACTIVE_ALERT" } }) === 0, "B was alerted during sleep hours.");
  await prisma.userProfile.update({ where: { userId: b.id }, data: { bedtime: "03:00", wakeUpTime: "03:00" } });
  assert((await call("/api/alerts/settings", "PUT", b.cookie, { enabled: true, time: "18:00", muted: [], inApp: false })).status === 200, "B's settings failed.");
  await prisma.digestSchedule.update({ where: { userId: b.id }, data: { nextAlertsAt: new Date(Date.now() - 60_000) } });
  await runJob();
  assert(await prisma.notification.count({ where: { userId: b.id, kind: "PROACTIVE_ALERT" } }) === 0, "B was alerted with the bell switched off.");
  await call("/api/alerts/settings", "PUT", b.cookie, { enabled: true, time: "18:00", muted: [], inApp: true });
  await prisma.digestSchedule.update({ where: { userId: b.id }, data: { nextAlertsAt: new Date(Date.now() - 60_000) } });
  await runJob();
  const bAlerts = await prisma.notification.findMany({ where: { userId: b.id, kind: "PROACTIVE_ALERT" }, select: { body: true } });
  assert(bAlerts.length === 1 && bAlerts[0].body?.includes("B's overdue bill") && !bAlerts.some((row) => row.body?.includes("passport")), "B's own alert was not delivered, or carried A's records.");
  const off = await call("/api/alerts/settings", "PUT", b.cookie, { enabled: false, time: "18:00", muted: [], inApp: true });
  assert(off.json.next === null && (await prisma.digestSchedule.findUniqueOrThrow({ where: { userId: b.id } })).nextAlertsAt === null, "Turning alerts off left one scheduled.");

  // One busy user never crowds another out of the batch: A has 500 entries tomorrow, all before B's one session.
  // With a cap shared by the batch, B's session fell off the end and B was told tomorrow was unplanned.
  const tomorrowAt = (clock: string) => new Date(`${localDate(1)}T${clock}:00+05:30`);
  await prisma.calendarEvent.createMany({ data: Array.from({ length: 500 }, (_, index) => ({
    userId: a.id, title: `Busy ${index}`, eventType: "COMMITMENT" as const, schedulingMode: "FIXED" as const, startAt: tomorrowAt("00:30"), endAt: tomorrowAt("00:45"), timeZone: ZONE,
  })) });
  const bTomorrow = (await call("/api/tasks", "POST", b.cookie, { title: "B's planned task", dueDate: localDate(1) })).json.task as Json;
  await prisma.calendarEvent.create({ data: { userId: b.id, taskId: String(bTomorrow.id), title: "B's planned task", eventType: "TASK_SESSION", schedulingMode: "FLEXIBLE", startAt: tomorrowAt("22:00"), endAt: tomorrowAt("22:30"), timeZone: ZONE } });
  assert((await call("/api/alerts/settings", "PUT", b.cookie, { enabled: true, time: "18:00", muted: all.filter((trigger) => trigger !== "NO_PLAN_TOMORROW"), inApp: true })).status === 200, "B's settings failed.");
  const due = new Date(Date.now() - 60_000);
  await prisma.digestSchedule.updateMany({ where: { userId: { in: [a.id, b.id] } }, data: { nextAlertsAt: due } });
  await runJob();
  assert(await prisma.notification.count({ where: { userId: b.id, kind: "PROACTIVE_ALERT" } }) === 1, "Another user's calendar crowded B's planned session out of the batch.");
}

async function accountDeletion() {
  const d = await account(emails.d);
  await call("/api/knowledge", "POST", d.cookie, { title: "To forget", body: "Gone with the account." });
  // A running session still linked to a live task: the task link is NO ACTION, so the cascade must remove both.
  const task = (await call("/api/tasks", "POST", d.cookie, { title: "Task under focus" })).json.task as Json;
  assert((await call("/api/focus", "POST", d.cookie, { taskId: task.id, plannedMinutes: 25 })).status === 201, "D could not focus on a task.");
  await call("/api/tasks", "POST", d.cookie, { title: "Retry-safe task" }, { "Idempotency-Key": `smoke-${randomUUID()}` });
  await call("/api/check-ins/settings", "PUT", d.cookie, { mode: "DAILY", dailyTime: "20:30", weekday: 7, weeklyTime: "18:00", pausedUntil: null, inApp: true });
  await prisma.notification.create({ data: { userId: d.id, kind: "PROACTIVE_ALERT", title: "x", dedupeKey: "alert:smoke:x:1" } });
  const counts = async () => [
    await prisma.knowledgeEntry.count({ where: { userId: d.id } }), await prisma.focusSession.count({ where: { userId: d.id } }),
    await prisma.idempotencyRecord.count({ where: { userId: d.id } }), await prisma.notification.count({ where: { userId: d.id } }),
    await prisma.digestSchedule.count({ where: { userId: d.id } }), await prisma.aiToolAuditEvent.count({ where: { userId: d.id } }),
  ];
  const before = await counts();
  assert(before.slice(0, 5).every((count) => count > 0), `Deletion setup incomplete: ${before.join(",")}.`);
  const deleted = await call("/api/auth/delete-user", "POST", d.cookie, { password });
  assert(deleted.status === 200, `Deleting the account answered ${deleted.status}.`);
  assert((await counts()).every((count) => count === 0), "Account deletion left PR 3 rows behind.");
}

const sections: Array<[string, (accounts: Accounts) => Promise<void>]> = [
  ["goal forecasting", forecasts], ["what-if simulator", scenarios], ["knowledge hub", knowledge], ["focus mode", focus],
  ["evidence-based learning", learning], ["accountability check-ins", checkIns], ["proactive alerts", alerts],
  ["account deletion", () => accountDeletion()],
];

async function main() {
  try {
    const a = await account(emails.a);
    const b = await account(emails.b);
    const c = await account(emails.c);
    await prisma.userProductPermission.deleteMany({ where: { userId: c.id, permission: "LIFESTYLE_OS_ACCESS" } });
    await checkAuthorization(c);
    console.log("  ✓ authorization on every new endpoint");
    const only = process.argv.includes("--section") ? process.argv[process.argv.indexOf("--section") + 1] : null;
    for (const [name, run] of sections.filter(([name]) => !only || name === only)) {
      await run({ a, b, c });
      console.log(`  ✓ ${name}`);
    }
    console.log("Advanced intelligence smoke checks passed: authorization on every endpoint, cross-user isolation over HTTP and at the database, and the database behaviour of each feature.");
  } finally {
    await prisma.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
    await prisma.$disconnect();
  }
}

void main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
