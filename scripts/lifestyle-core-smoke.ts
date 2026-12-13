/**
 * PR 2 (LifestyleOS core experience) against a running dev server and the dev database.
 *
 * Every endpoint is checked for authorization (anonymous, no LifestyleOS entitlement) and cross-user isolation
 * (user B never reads or changes user A's records, over HTTP and at the database), plus the behaviour that needs
 * the database: progress, history, unlinking on delete, idempotent conversion. Deletes only the @example.test
 * accounts it created, in its finally (CLAUDE.md §6).
 */
import dotenv from "dotenv";
import { randomUUID } from "node:crypto";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client";
import { smokeSignUp } from "./smoke-auth";

dotenv.config({ path: ".env.local" });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not configured locally.");
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString }) });
const base = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const suffix = randomUUID().slice(0, 8);
const emails = { a: `core-a-${suffix}@example.test`, b: `core-b-${suffix}@example.test`, c: `core-c-${suffix}@example.test` };
const password = `CoreSmoke-${randomUUID()}-Aa9!`;

export function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const cookieFrom = (response: Response) => response.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; ");
export type Json = Record<string, unknown>;
export async function call(path: string, method: string, cookie: string | null, body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method, redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), origin: base },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json: Json = {};
  try { json = text ? JSON.parse(text) as Json : {}; } catch { json = {}; }
  return { status: response.status, json, headers: response.headers };
}

async function account(email: string) {
  const response = await smokeSignUp(base, prisma, { name: "Core Smoke", email, password });
  assert(response.ok, `Sign-up failed (${response.status}).`);
  const cookie = cookieFrom(response);
  const id = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const profile = { preferredName: "Core", timeZone: "Asia/Kolkata", locationLabel: null, wakeUpTime: "06:30", bedtime: "22:30", workStartTime: "09:30", workEndTime: "18:00", workDays: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"], priorities: ["Health"], focusSessionMinutes: 50, breakDurationMinutes: 10, planningStyle: "BALANCED", onboardingStep: 5 };
  assert((await call("/api/profile", "PATCH", cookie, profile)).status === 200, "Profile save failed.");
  assert((await call("/api/profile/complete", "POST", cookie)).status < 300, "Completing onboarding failed.");
  return { cookie, id };
}

export type Accounts = Awaited<ReturnType<typeof setUp>>;
async function setUp() {
  const a = await account(emails.a);
  const b = await account(emails.b);
  const c = await account(emails.c);
  await prisma.userProductPermission.deleteMany({ where: { userId: c.id, permission: "LIFESTYLE_OS_ACCESS" } });
  return { a, b, c };
}

/** Every new endpoint refuses an anonymous caller and a caller without LifestyleOS, before reading anything. */
async function checkAuthorization(c: { cookie: string }, endpoints: Array<[string, string, unknown?]>) {
  for (const [path, method, body] of endpoints) {
    assert((await call(path, method, null, body)).status === 401, `${method} ${path} allowed an anonymous caller.`);
    const denied = (await call(path, method, c.cookie, body)).status;
    assert(denied === 401 || denied === 403, `${method} ${path} allowed a caller without LifestyleOS (${denied}).`);
  }
}

async function lifeProjects({ a, b }: Accounts) {
  // Areas: suggestions are added only when picked; names are per user.
  const area = (await call("/api/life-areas", "POST", a.cookie, { name: "Career" })).json.area as Json;
  assert(area?.id, "A could not create a life area.");
  const suggested = await call("/api/life-areas/suggestions", "POST", a.cookie, { names: ["Learning", "Career"] });
  assert(suggested.status === 201 && (suggested.json.areas as Json[]).map((item) => item.name).join(",") === "Career,Learning", "Suggestions did not add only the missing areas.");
  assert(suggested.headers.get("cache-control")?.includes("no-store") && suggested.headers.get("vary")?.includes("Cookie"), "Life areas lost the private response headers.");
  assert((await call("/api/life-areas", "POST", a.cookie, { name: "Career" })).status === 409, "A duplicate area name was accepted.");
  assert(((await call("/api/life-areas", "GET", b.cookie)).json.areas as Json[]).length === 0, "B saw A's life areas.");
  assert((await call(`/api/life-areas/${area.id}`, "PATCH", b.cookie, { name: "Mine now" })).status === 404, "B renamed A's area.");
  assert((await call(`/api/life-areas/${area.id}`, "DELETE", b.cookie)).status === 404, "B deleted A's area.");

  // Goals take only the owner's own area.
  const goal = (await call("/api/goals", "POST", a.cookie, { title: "Senior frontend role", lifeAreaId: area.id, targetDate: "2027-03-31" })).json.goal as Json;
  assert(goal?.lifeAreaId === area.id, "A's goal did not keep its life area.");
  assert((await call("/api/goals", "POST", b.cookie, { title: "Borrowed area", lifeAreaId: area.id })).status === 400, "B linked a goal to A's area.");

  // Projects: created with goal and area, never visible to or changeable by B.
  const created = await call("/api/projects", "POST", a.cookie, { name: "Prepare for interviews", goalId: goal.id, lifeAreaId: area.id, priority: "HIGH", startDate: "2026-12-01", targetDate: "2027-02-28", estimatedMinutes: 2400 });
  assert(created.status === 201, `Project create failed (${created.status}).`);
  const project = created.json.project as Json;
  assert((project.goal as Json)?.id === goal.id && (project.lifeArea as Json)?.id === area.id, "The project lost its goal or area.");
  assert((await call("/api/projects", "POST", a.cookie, { name: "Backwards", startDate: "2027-01-10", targetDate: "2027-01-01" })).status === 400, "A target before the start was accepted.");
  assert((await call("/api/projects", "POST", b.cookie, { name: "Theft", goalId: goal.id })).status === 400, "B linked a project to A's goal.");
  for (const [method, body] of [["GET"], ["PATCH", { name: "Taken" }], ["DELETE"]] as const) {
    assert((await call(`/api/projects/${project.id}`, method, b.cookie, body)).status === 404, `B could ${method} A's project.`);
  }
  assert(((await call("/api/projects", "GET", b.cookie)).json.projects as Json[]).length === 0, "B listed A's projects.");

  // Milestones live in the one milestone table, scoped through the owning project.
  const first = (await call(`/api/projects/${project.id}/milestones`, "POST", a.cookie, { title: "JavaScript revision", targetDate: "2026-12-01" })).json.milestone as Json;
  const second = (await call(`/api/projects/${project.id}/milestones`, "POST", a.cookie, { title: "React revision", targetDate: "2027-01-15" })).json.milestone as Json;
  assert(first?.id && second?.id, "Milestones were not created.");
  assert((await call(`/api/projects/${project.id}/milestones/${first.id}`, "PATCH", b.cookie, { status: "COMPLETED" })).status === 404, "B completed A's milestone.");
  assert((await call(`/api/projects/${project.id}/milestones`, "POST", b.cookie, { title: "Intrusion" })).status === 404, "B added a milestone to A's project.");
  const bProject = (await call("/api/projects", "POST", b.cookie, { name: "B's own" })).json.project as Json;
  assert((await call(`/api/projects/${bProject.id}/milestones/${first.id}`, "PATCH", b.cookie, { status: "COMPLETED" })).status === 404, "B reached A's milestone through B's own project.");
  assert((await call(`/api/projects/${project.id}/milestones/${second.id}`, "PATCH", a.cookie, { position: 0 })).status === 200, "Reordering a milestone failed.");

  // Tasks join only their owner's project, over HTTP and at the database.
  const done = (await call("/api/tasks", "POST", a.cookie, { title: "Study closures", projectId: project.id, estimatedDurationMinutes: 60 })).json.task as Json;
  const open = (await call("/api/tasks", "POST", a.cookie, { title: "Build an interview app", projectId: project.id, estimatedDurationMinutes: 120, dueDate: "2026-12-01" })).json.task as Json;
  assert(done?.projectId === project.id && open?.projectId === project.id, "Tasks did not join the project.");
  assert((await call(`/api/tasks/${done.id}`, "PATCH", a.cookie, { status: "COMPLETED" })).status === 200, "Completing a project task failed.");
  const bTask = (await call("/api/tasks", "POST", b.cookie, { title: "B's task" })).json.task as Json;
  assert((await call(`/api/tasks/${bTask.id}`, "PATCH", b.cookie, { projectId: project.id })).status === 400, "B moved a task into A's project.");
  let databaseRefused = false;
  try { await prisma.task.update({ where: { id: String(bTask.id) }, data: { projectId: String(project.id) } }); } catch { databaseRefused = true; }
  assert(databaseRefused, "The database let B's task join A's project.");

  const detail = (await call(`/api/projects/${project.id}`, "GET", a.cookie)).json.project as Json;
  const progress = detail.progress as Json;
  assert(progress.basis === "effort" && progress.percent === 33, `Progress was ${JSON.stringify(progress)}, expected 1 of 3 estimated hours.`);
  assert((detail.milestones as Json[])[0]?.id === second.id, "The reordered milestone is not first.");
  assert(((detail.flags as Json).overdueTasks as number) === 1 && ((detail.flags as Json).overdueMilestones as number) === 1, "Overdue indicators were not computed.");
  const history = (detail.history as Json[]).map((entry) => entry.label);
  assert(history.includes("Project created") && history.includes("Task completed: Study closures"), `History was ${JSON.stringify(history)}.`);

  const changed = await call(`/api/projects/${project.id}`, "PATCH", a.cookie, { status: "ON_HOLD", targetDate: "2027-03-15" });
  const labels = ((changed.json.project as Json).history as Json[]).map((entry) => entry.label);
  assert(labels.includes("Status changed from active to on hold") && labels.includes("Target date moved from 2027-02-28 to 2027-03-15"), "Status and date changes were not recorded.");

  // Deleting keeps what hangs off it: tasks leave the project, goals and projects leave the area, projects lose the goal.
  assert((await call(`/api/goals/${goal.id}`, "DELETE", a.cookie)).status < 300, "Deleting a goal with a project failed.");
  assert(((await call(`/api/projects/${project.id}`, "GET", a.cookie)).json.project as Json).goal === null, "The project still points at the deleted goal.");
  assert((await call(`/api/life-areas/${area.id}`, "DELETE", a.cookie)).status === 204, "Deleting an area in use failed.");
  assert((await call(`/api/projects/${project.id}`, "DELETE", a.cookie)).status === 204, "Deleting the project failed.");
  const kept = await prisma.task.findMany({ where: { id: { in: [String(done.id), String(open.id)] } }, select: { projectId: true } });
  assert(kept.length === 2 && kept.every((task) => task.projectId === null), "Deleting the project lost or kept-linked its tasks.");
  assert((await prisma.goalMilestone.count({ where: { projectId: String(project.id) } })) === 0, "The project's milestones outlived it.");
}

/** The smoke accounts' clock (Asia/Kolkata): the server judges "tomorrow" on it, so the expectations do too. */
function kolkataDate(offsetDays: number) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function newCapture(cookie: string, text: string) {
  const created = await call("/api/captures", "POST", cookie, { text });
  assert(created.status === 201, `Capture create failed (${created.status}).`);
  return created.json.capture as Json;
}

async function captureInbox({ a, b }: Accounts) {
  const tomorrow = kolkataDate(1);

  // Saved first, organised after: the create answers before any interpretation.
  const created = await call("/api/captures", "POST", a.cookie, { text: "Remind me to call the dentist tomorrow at 10am" });
  assert(created.status === 201 && (created.json.capture as Json).status === "NEW", "A capture was not saved as NEW.");
  assert(created.headers.get("cache-control")?.includes("no-store") && created.headers.get("vary")?.includes("Cookie"), "Captures lost the private response headers.");
  const reminder = created.json.capture as Json;
  assert((await call("/api/captures", "POST", a.cookie, { text: "   " })).status === 400, "An empty capture was accepted.");
  assert((await call("/api/captures", "POST", a.cookie, { text: "x", userId: b.id })).status === 400, "A capture accepted a client-supplied user.");

  // B reaches none of A's capture, through any route.
  const probes: Array<[string, string, unknown?]> = [
    [`/api/captures/${reminder.id}`, "GET"], [`/api/captures/${reminder.id}`, "PATCH", { kind: "TASK", values: { title: "Mine" } }],
    [`/api/captures/${reminder.id}/interpret`, "POST", {}], [`/api/captures/${reminder.id}/convert`, "POST", { kind: "TASK", values: { title: "Mine", priority: "MEDIUM" } }],
    [`/api/captures/${reminder.id}/status`, "POST", { action: "dismiss" }], [`/api/captures/${reminder.id}`, "DELETE"],
  ];
  for (const [path, method, body] of probes) assert((await call(path, method, b.cookie, body)).status === 404, `B could ${method} ${path}.`);
  const bList = (await call("/api/captures", "GET", b.cookie)).json;
  assert((bList.captures as Json[]).length === 0 && (bList.counts as Json).inbox === 0, "B listed or counted A's captures.");
  assert((await prisma.captureItem.findUniqueOrThrow({ where: { id: String(reminder.id) } })).status === "NEW", "B's probes changed A's capture.");

  // Without the user's AI consent no model reads the words: the deterministic rules answer, and say no model was involved.
  assert((await call("/api/account/ai-consent", "DELETE", a.cookie)).status < 300, "Withdrawing A's AI consent failed.");
  const interpreted = await call(`/api/captures/${reminder.id}/interpret`, "POST", a.cookie, {});
  assert(interpreted.status === 200, `Interpretation failed (${interpreted.status}).`);
  const read = interpreted.json.capture as Json;
  assert(read.status === "INTERPRETED" && read.kind === "REMINDER" && read.source === "rules" && read.fallback === null, `Interpretation was ${JSON.stringify({ status: read.status, kind: read.kind, source: read.source, fallback: read.fallback })}.`);
  assert((read.values as Json).date === tomorrow && (read.values as Json).time === "10:00", `The reminder was read as ${JSON.stringify(read.values)}, expected ${tomorrow} 10:00.`);
  assert(String((await prisma.captureItem.findUniqueOrThrow({ where: { id: String(reminder.id) } })).interpretedBy).startsWith("rules:capture-v"), "The interpreter was not recorded.");

  // Incomplete details are refused, never filled in.
  const incomplete = await call(`/api/captures/${reminder.id}/convert`, "POST", a.cookie, { kind: "REMINDER", values: { title: "Call the dentist", date: tomorrow } });
  assert(incomplete.status === 400 && incomplete.json.code === "CAPTURE_INCOMPLETE", "A reminder without a time was converted.");

  // Conversion creates one task with its reminder and first history row; converting again creates nothing.
  const body = { kind: "REMINDER", values: read.values, link: null };
  const first = await call(`/api/captures/${reminder.id}/convert`, "POST", a.cookie, body);
  assert(first.status === 201 && first.json.created === true && (first.json.capture as Json).status === "CONVERTED", `Conversion failed (${first.status}).`);
  const again = await call(`/api/captures/${reminder.id}/convert`, "POST", a.cookie, body);
  assert(again.status === 200 && again.json.created === false, "Converting twice did not return the first conversion.");
  const converted = await prisma.captureItem.findUniqueOrThrow({ where: { id: String(reminder.id) } });
  const task = await prisma.task.findUniqueOrThrow({ where: { id: String(converted.convertedTaskId) } });
  assert(task.userId === a.id && task.title === "Call the dentist" && task.remindAt !== null && task.dueDate?.toISOString().slice(0, 10) === tomorrow, "The reminder task is wrong.");
  assert((await prisma.task.count({ where: { userId: a.id, title: "Call the dentist" } })) === 1, "More than one task was created.");
  assert((await prisma.taskStatusHistory.count({ where: { taskId: task.id } })) === 1, "The converted task has no first status-history row.");

  // A concurrent double submit still creates exactly one record.
  const rent = await newCapture(a.cookie, "Pay rent by Friday, high priority, 30 minutes");
  const rentRead = (await call(`/api/captures/${rent.id}/interpret`, "POST", a.cookie, {})).json.capture as Json;
  assert(rentRead.kind === "TASK" && (rentRead.values as Json).priority === "HIGH" && (rentRead.values as Json).estimatedDurationMinutes === 30, "The rent task was misread.");
  const racing = await Promise.all([1, 2].map(() => call(`/api/captures/${rent.id}/convert`, "POST", a.cookie, { kind: "TASK", values: rentRead.values })));
  assert(racing.every(({ status }) => status === 200 || status === 201) && racing.filter(({ json }) => json.created === true).length === 1, `Racing conversions answered ${racing.map(({ status }) => status).join(", ")}.`);
  assert((await prisma.task.count({ where: { userId: a.id, title: "Pay rent" } })) === 1, "A double submit created two tasks.");

  // Links: a task joins only the owner's goal (as a TASK_SUPPORTS_GOAL relationship) or project.
  const goal = (await call("/api/goals", "POST", a.cookie, { title: "Get fit" })).json.goal as Json;
  const bGoal = (await call("/api/goals", "POST", b.cookie, { title: "B's goal" })).json.goal as Json;
  const bProject = (await call("/api/projects", "POST", b.cookie, { name: "B's project" })).json.project as Json;
  const physio = await newCapture(a.cookie, "Book a physio appointment");
  const taskValues = { title: "Book a physio appointment", priority: "MEDIUM" };
  assert((await call(`/api/captures/${physio.id}/convert`, "POST", a.cookie, { kind: "TASK", values: taskValues, link: { goalId: bGoal.id } })).status === 400, "A's capture linked to B's goal.");
  assert((await call(`/api/captures/${physio.id}/convert`, "POST", a.cookie, { kind: "TASK", values: taskValues, link: { projectId: bProject.id } })).status === 400, "A's capture joined B's project.");
  assert((await call(`/api/captures/${physio.id}`, "PATCH", a.cookie, { kind: "TASK", values: taskValues, link: { goalId: bGoal.id } })).status === 400, "A's preview linked to B's goal.");
  const linked = await call(`/api/captures/${physio.id}/convert`, "POST", a.cookie, { kind: "TASK", values: taskValues, link: { goalId: goal.id } });
  assert(linked.status === 201, `Converting with a goal failed (${linked.status}).`);
  const physioTask = (await prisma.captureItem.findUniqueOrThrow({ where: { id: String(physio.id) } })).convertedTaskId;
  assert((await prisma.entityRelationship.count({ where: { userId: a.id, kind: "TASK_SUPPORTS_GOAL", taskId: String(physioTask), goalId: String(goal.id) } })) === 1, "The goal link was not written as a relationship.");

  // A calendar overlap is refused (nothing created, the capture stays open); a free slot converts.
  const busy = await call("/api/calendar/events", "POST", a.cookie, { title: "Gym", eventType: "COMMITMENT", schedulingMode: "FIXED", startAt: `${tomorrow}T19:00:00+05:30`, endAt: `${tomorrow}T21:00:00+05:30`, timeZone: "Asia/Kolkata" });
  assert(busy.status === 201, `The blocking event was not created (${busy.status}).`);
  const dinner = await newCapture(a.cookie, "Dinner with Sam tomorrow 7:30pm to 8:30pm");
  const eventValues = { title: "Dinner with Sam", eventType: "COMMITMENT", date: tomorrow, startTime: "19:30", endTime: "20:30" };
  const clash = await call(`/api/captures/${dinner.id}/convert`, "POST", a.cookie, { kind: "CALENDAR_EVENT", values: eventValues });
  assert(clash.status === 409 && clash.json.code === "CALENDAR_CONFLICT", `An overlapping event answered ${clash.status}.`);
  assert((await prisma.captureItem.findUniqueOrThrow({ where: { id: String(dinner.id) } })).status !== "CONVERTED", "A refused conversion marked the capture converted.");
  assert((await prisma.calendarEvent.count({ where: { userId: a.id, title: "Dinner with Sam" } })) === 0, "A refused conversion created an event.");
  const free = await call(`/api/captures/${dinner.id}/convert`, "POST", a.cookie, { kind: "CALENDAR_EVENT", values: { ...eventValues, startTime: "21:00", endTime: "22:00" } });
  assert(free.status === 201, `A free slot did not convert (${free.status}).`);

  // Keep, dismiss, restore and delete move only the capture; deleting a converted capture keeps its record.
  const idea = await newCapture(a.cookie, "Idea: a podcast about maps");
  assert(((await call(`/api/captures/${idea.id}/status`, "POST", a.cookie, { action: "keep" })).json.capture as Json).status === "KEPT", "Keeping failed.");
  assert(((await call("/api/captures?view=kept", "GET", a.cookie)).json.captures as Json[]).some((item) => item.id === idea.id), "The kept note is not in Kept.");
  assert((await call(`/api/captures/${idea.id}/status`, "POST", a.cookie, { action: "keep" })).status === 409, "A kept note was kept twice.");
  assert(((await call(`/api/captures/${idea.id}/status`, "POST", a.cookie, { action: "dismiss" })).json.capture as Json).status === "DISMISSED", "Dismissing failed.");
  assert(((await call(`/api/captures/${idea.id}/status`, "POST", a.cookie, { action: "restore" })).json.capture as Json).status === "NEW", "Restoring an uninterpreted capture did not return it as NEW.");
  // A restore is bound by the inbox limit like a new capture: a full inbox refuses it, and the capture stays dismissed.
  assert((await call(`/api/captures/${idea.id}/status`, "POST", a.cookie, { action: "dismiss" })).status === 200, "Dismissing again failed.");
  const open = await prisma.captureItem.count({ where: { userId: a.id, status: { in: ["NEW", "INTERPRETED", "NEEDS_INPUT", "FAILED"] } } });
  await prisma.captureItem.createMany({ data: Array.from({ length: Math.max(0, 500 - open) }, (_, index) => ({ userId: a.id, text: `Inbox filler ${index}` })) });
  const full = await call(`/api/captures/${idea.id}/status`, "POST", a.cookie, { action: "restore" });
  assert(full.status === 409 && full.json.code === "INBOX_FULL", `Restoring into a full inbox answered ${full.status}.`);
  assert((await prisma.captureItem.findUniqueOrThrow({ where: { id: String(idea.id) } })).status === "DISMISSED", "A refused restore moved the capture.");
  await prisma.captureItem.deleteMany({ where: { userId: a.id, text: { startsWith: "Inbox filler " } } });
  assert(((await call(`/api/captures/${idea.id}/status`, "POST", a.cookie, { action: "restore" })).json.capture as Json).status === "NEW", "Restoring with room did not work.");
  assert((await call(`/api/captures/${reminder.id}/status`, "POST", a.cookie, { action: "dismiss" })).status === 409, "A converted capture was dismissed.");
  assert((await call(`/api/captures/${idea.id}`, "DELETE", a.cookie)).status === 204, "Deleting a capture failed.");
  assert((await prisma.captureItem.count({ where: { id: String(idea.id) } })) === 0, "The deleted capture is still stored.");
  assert((await call(`/api/captures/${reminder.id}`, "DELETE", a.cookie)).status === 204, "Deleting a converted capture failed.");
  assert((await prisma.task.count({ where: { id: task.id } })) === 1, "Deleting a capture deleted the task it became.");
  assert((await call(`/api/tasks/${physioTask}`, "DELETE", a.cookie)).status < 300, "Deleting the physio task failed.");
  const orphan = (await call(`/api/captures/${physio.id}`, "GET", a.cookie)).json.capture as Json;
  assert(orphan.status === "CONVERTED" && (orphan.converted as Json).available === false, "A capture whose record was deleted does not say so.");

  // The database holds the rules even against a direct write.
  let twoTargets = false;
  try { await prisma.captureItem.update({ where: { id: String(rent.id) }, data: { convertedGoalId: String(goal.id) } }); } catch { twoTargets = true; }
  assert(twoTargets, "The database let a capture point at two records.");
  let halfConverted = false;
  try { await prisma.captureItem.update({ where: { id: String(dinner.id) }, data: { status: "NEW" } }); } catch { halfConverted = true; }
  assert(halfConverted, "The database let a converted capture lose its converted state.");
  assert((await call("/api/account/ai-consent", "PUT", a.cookie)).status < 300, "Restoring A's AI consent failed.");
}

async function lifeOverview({ a, b }: Accounts) {
  // A's records, as the overview should count them.
  const area = (await call("/api/life-areas", "POST", a.cookie, { name: "Health & fitness" })).json.area as Json;
  const quiet = (await call("/api/life-areas", "POST", a.cookie, { name: "Finance" })).json.area as Json;
  assert(area?.id && quiet?.id, "A's areas were not created.");
  for (const progress of [20, 60]) {
    assert((await call("/api/goals", "POST", a.cookie, { title: `Fitness goal ${progress}`, lifeAreaId: area.id, progress })).status === 201, "A's goal was not created.");
  }
  assert((await call("/api/tasks", "POST", a.cookie, { title: "Old chore", dueDate: kolkataDate(-2) })).status === 201, "A's overdue task was not created.");
  const waiting = await newCapture(a.cookie, "Remind me to stretch");
  assert((await call(`/api/captures/${waiting.id}`, "PATCH", a.cookie, { kind: "REMINDER", values: { title: "Stretch" } })).status === 200, "A's capture preview was not saved.");

  const response = await call("/api/life/overview", "GET", a.cookie);
  assert(response.status === 200, `The overview failed (${response.status}).`);
  assert(response.headers.get("cache-control")?.includes("no-store") && response.headers.get("vary")?.includes("Cookie"), "The overview lost the private response headers.");
  const overview = response.json.overview as Json;
  const areas = overview.areas as Json[];
  const health = areas.find((item) => item.id === area.id);
  assert(health?.activeGoals === 2 && health.goalProgress === 40, `The area summary was ${JSON.stringify(health)}, expected 2 goals at 40% on average.`);
  assert(((overview.tasks as Json).overdue as number) >= 1, "The overdue task was not counted.");
  assert((overview.inbox as Json).needsInput === 1, `The inbox count was ${JSON.stringify(overview.inbox)}.`);
  const notices = (overview.notices as Json[]).map((notice) => notice.key);
  assert(notices.includes("tasks-overdue") && notices.includes("inbox-details") && notices.includes("areas-quiet"), `The notices were ${JSON.stringify(notices)}.`);
  assert(JSON.stringify(overview.layout) === JSON.stringify(["notices", "areas", "tasks", "goals", "projects", "habits", "inbox"]), "A new user's layout is not every widget.");

  // B's overview holds none of A's records.
  const theirs = (await call("/api/life/overview", "GET", b.cookie)).json.overview as Json;
  assert(!(theirs.areas as Json[]).some((item) => item.id === area.id || item.id === quiet.id), "B's overview showed A's areas.");
  assert((theirs.inbox as Json).open === 0 && (theirs.inbox as Json).needsInput === 0, "B's overview counted A's inbox.");
  assert(((theirs.goals as Json).recent as Json[]).every((goal) => !String(goal.title).startsWith("Fitness goal")), "B's overview showed A's goals.");

  // The layout is A's own: saved in order, refused when malformed, never B's.
  const saved = await call("/api/life/overview/widgets", "PUT", a.cookie, { widgets: ["inbox", "tasks"] });
  assert(saved.status === 200 && JSON.stringify(saved.json.widgets) === JSON.stringify(["inbox", "tasks"]), `Saving the layout answered ${saved.status}.`);
  for (const widgets of [[], ["tasks", "tasks"], ["weather"]]) {
    assert((await call("/api/life/overview/widgets", "PUT", a.cookie, { widgets })).status === 400, `The layout ${JSON.stringify(widgets)} was accepted.`);
  }
  assert((await call("/api/life/overview/widgets", "PUT", a.cookie, { widgets: ["tasks"], userId: b.id })).status === 400, "The layout accepted a client-supplied user.");
  assert(JSON.stringify(((await call("/api/life/overview", "GET", a.cookie)).json.overview as Json).layout) === JSON.stringify(["inbox", "tasks"]), "A's saved layout was not shown.");
  assert(((await call("/api/life/overview", "GET", b.cookie)).json.overview as Json as { layout: string[] }).layout.length === 7, "A's layout reached B.");
  const stored = await prisma.userProfile.findUniqueOrThrow({ where: { userId: a.id }, select: { lifeDashboardWidgets: true } });
  assert(JSON.stringify(stored.lifeDashboardWidgets) === JSON.stringify(["inbox", "tasks"]), "The layout was not stored on A's profile.");
}

/** My Day as the browser receives it: the briefing is rendered on the server from the user's own saved data. */
async function myDayHtml(cookie: string) {
  const response = await fetch(`${base}/`, { headers: { cookie }, redirect: "manual" });
  assert(response.status === 200, `My Day answered ${response.status}.`);
  return response.text();
}

async function morningBriefing({ a, b }: Accounts) {
  // A's project has a milestone due tomorrow; a finished project's milestone and a later one are not mentioned.
  const project = (await call("/api/projects", "POST", a.cookie, { name: "Briefing project" })).json.project as Json;
  const finished = (await call("/api/projects", "POST", a.cookie, { name: "Finished project" })).json.project as Json;
  assert(project?.id && finished?.id, "A's projects were not created.");
  for (const [owner, title, targetDate] of [[project, "Briefing milestone", kolkataDate(1)], [project, "Far milestone", kolkataDate(30)], [finished, "Hidden milestone", kolkataDate(1)]] as const) {
    assert((await call(`/api/projects/${owner.id}/milestones`, "POST", a.cookie, { title, targetDate })).status === 201, `A's milestone ${title} was not created.`);
  }
  assert((await call(`/api/projects/${finished.id}`, "PATCH", a.cookie, { status: "COMPLETED" })).status === 200, "A's project was not completed.");
  await newCapture(a.cookie, "Look into a standing desk");

  const mine = await myDayHtml(a.cookie);
  assert(mine.includes("Today’s briefing"), "My Day did not render the briefing.");
  assert(mine.includes("“Briefing milestone” in Briefing project is due tomorrow"), "The briefing did not name the milestone due tomorrow.");
  assert(!mine.includes("Far milestone") && !mine.includes("Hidden milestone"), "The briefing named a milestone outside the week or in a finished project.");
  assert(/captures? (is|are) waiting in your inbox|need(s)? a detail from you/.test(mine), "The briefing did not mention the inbox.");

  // B's briefing reads only B's records.
  const theirs = await myDayHtml(b.cookie);
  assert(!theirs.includes("Briefing milestone") && !theirs.includes("Briefing project"), "B's briefing named A's milestone.");
  assert(!/waiting in your inbox/.test(theirs), "B's briefing counted A's inbox.");
}

async function adaptiveReplanning({ a, b }: Accounts) {
  // A is available all day, so the rest of today can take the slipped task wherever the smoke runs.
  const windows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startTime: "00:00", endTime: "23:45", timeZone: "Asia/Kolkata" }));
  assert((await call("/api/calendar/availability", "PUT", a.cookie, { windows })).status === 200, "A's availability was not saved.");
  const task = (await call("/api/tasks", "POST", a.cookie, { title: "Slipped report", dueDate: kolkataDate(0), estimatedDurationMinutes: 30 })).json.task as Json;
  assert(task?.id, "A's task was not created.");
  // A session that ended a few minutes ago, inserted directly: the calendar only plans forward.
  const end = new Date(Date.now() - 5 * 60_000);
  const start = new Date(end.getTime() - 30 * 60_000);
  const dayStart = Date.parse(`${kolkataDate(0)}T00:00:00+05:30`);
  if (start.getTime() < dayStart) { console.log("    (skipped: too early in the Kolkata day for a session to have ended today)"); return; }
  const missed = await prisma.calendarEvent.create({ data: { userId: a.id, taskId: String(task.id), eventType: "TASK_SESSION", schedulingMode: "FLEXIBLE", title: "Slipped report", startAt: start, endAt: end, timeZone: "Asia/Kolkata" } });

  const response = await call("/api/planning/replan", "POST", a.cookie, {});
  if (response.status === 422 && response.json.code === "DAY_OVER") { console.log("    (skipped: no time left in the Kolkata day)"); return; }
  assert(response.status === 200, `Replanning answered ${response.status}: ${JSON.stringify(response.json)}.`);
  assert(response.headers.get("cache-control")?.includes("no-store") && response.headers.get("vary")?.includes("Cookie"), "The replan lost the private response headers.");
  const replan = response.json.replan as Json & { changes: Array<Json & { proposed: string[] }>; proposal: Json & { proposedActivities: Json[]; taskDetails: Json[] } };
  assert(replan.missed === 1 && replan.changes[0]?.title === "Slipped report" && /AM|PM/.test(String(replan.changes[0].was)), `The replan reported ${JSON.stringify(replan.changes)}.`);
  assert(typeof replan.proposal.approvalToken === "string" && replan.proposal.taskDetails.some((item) => item.id === task.id), "The replan did not offer the slipped task.");
  const sessions = replan.proposal.proposedActivities.filter((item) => item.taskId === task.id).map((item) => String(item.selectionId));
  assert(sessions.length >= 1 && replan.changes[0].proposed.length === sessions.length, `The planner placed ${sessions.length} sessions for the slipped task.`);
  assert((await call("/api/planning/replan", "POST", a.cookie, { userId: b.id })).status === 400, "The replan accepted a client-supplied user.");

  // B's replan holds none of A's tasks, and A's approval token is A's alone.
  const theirs = await call("/api/planning/replan", "POST", b.cookie, {});
  assert(theirs.status === 200 || theirs.status === 422, `B's replan answered ${theirs.status}.`);
  if (theirs.status === 200) {
    const other = theirs.json.replan as Json & { proposal: { taskDetails: Json[] } };
    assert(other.missed === 0 && !other.proposal.taskDetails.some((item) => item.id === task.id), "B's replan included A's task.");
  }
  const stolen = await call("/api/calendar/plan/apply", "POST", b.cookie, { approvalToken: replan.proposal.approvalToken, selectedSessionIds: sessions });
  assert(stolen.status >= 400 && stolen.status < 500, `B applied A's replan (${stolen.status}).`);

  // A approves: the new session is added and the missed one stays as the record of what was planned.
  const applied = await call("/api/calendar/plan/apply", "POST", a.cookie, { approvalToken: replan.proposal.approvalToken, selectedSessionIds: sessions });
  assert(applied.status === 200 && ((applied.json.result as Json).createdCount as number) === sessions.length, `Approving the replan answered ${applied.status}.`);
  const kept = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: missed.id }, select: { startAt: true, endAt: true, cancelledAt: true } });
  assert(kept.cancelledAt === null && kept.startAt.getTime() === start.getTime() && kept.endAt.getTime() === end.getTime(), "The missed session was changed by the replan.");
  assert(await prisma.calendarEvent.count({ where: { userId: a.id, taskId: String(task.id), eventType: "TASK_SESSION", cancelledAt: null } }) === 1 + sessions.length, "The approved sessions were not added.");
  assert((await call("/api/calendar/plan/apply", "POST", a.cookie, { approvalToken: replan.proposal.approvalToken, selectedSessionIds: sessions })).status >= 400, "A replan was applied twice.");
  const after = (await call("/api/planning/replan", "POST", a.cookie, {})).json.replan as Json | undefined;
  assert(!after || after.missed === 0, "A task with a session ahead still counted as slipped.");
}

async function multiHorizonPlanning({ a, b }: Accounts) {
  const windows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startTime: "00:00", endTime: "23:45", timeZone: "Asia/Kolkata" }));
  assert((await call("/api/calendar/availability", "PUT", a.cookie, { windows })).status === 200, "A's availability was not saved.");
  const today = kolkataDate(0);
  const month = today.slice(0, 7);
  const project = (await call("/api/projects", "POST", a.cookie, { name: "Allocation project", estimatedMinutes: 600, targetDate: kolkataDate(60) })).json.project as Json;
  assert(project?.id, "A's project was not created.");
  for (const title of ["Budget task one", "Budget task two"]) {
    assert((await call("/api/tasks", "POST", a.cookie, { title, projectId: project.id, estimatedDurationMinutes: 60, priority: "HIGH" })).status === 201, `A's task ${title} was not created.`);
  }

  // The month: a deterministic suggestion with its reason, saved only as A confirms it.
  const monthPlan = await call(`/api/planning/month?month=${month}`, "GET", a.cookie);
  assert(monthPlan.status === 200, `The month plan answered ${monthPlan.status}.`);
  assert(monthPlan.headers.get("cache-control")?.includes("no-store") && monthPlan.headers.get("vary")?.includes("Cookie"), "The month plan lost the private response headers.");
  const suggested = ((monthPlan.json.plan as Json).proposal as Json & { lines: Json[] }).lines.find((line) => line.projectId === project.id);
  assert(suggested && (suggested.minutes as number) > 0 && /left over \d+ months? to its/.test(String(suggested.reason)), `The month suggested ${JSON.stringify(suggested)}.`);
  assert((monthPlan.json.plan as Json).saved === null, "A new month already had a saved plan.");
  const savedMonth = await call("/api/planning/month", "PUT", a.cookie, { month, allocations: [{ projectId: project.id, minutes: 600 }] });
  assert(savedMonth.status === 200 && ((savedMonth.json.plan as Json).saved as Json[])[0]?.minutes === 600, `Saving the month answered ${savedMonth.status}.`);
  for (const body of [
    { month, allocations: [{ projectId: project.id, minutes: 7 }] },
    { month, allocations: [{ projectId: project.id, minutes: 60 }, { projectId: project.id, minutes: 60 }] },
    { month, allocations: [], userId: b.id },
    { month: "2020-01", allocations: [] },
  ]) assert((await call("/api/planning/month", "PUT", a.cookie, body)).status === 400, `The month accepted ${JSON.stringify(body)}.`);

  // B never reads A's month or saves time for A's project.
  assert((await call("/api/planning/month", "PUT", b.cookie, { month, allocations: [{ projectId: project.id, minutes: 60 }] })).status === 404, "B allocated time to A's project.");
  const theirMonth = (await call(`/api/planning/month?month=${month}`, "GET", b.cookie)).json.plan as Json & { proposal: { lines: Json[] } };
  assert(theirMonth.saved === null && !theirMonth.proposal.lines.some((line) => line.projectId === project.id), "B's month showed A's project.");
  let refused = 0;
  for (const data of [{ minutes: -15, month: new Date(`${month}-01T00:00:00Z`) }, { minutes: 60, month: new Date(`${month}-02T00:00:00Z`) }]) {
    try { await prisma.monthlyAllocation.create({ data: { userId: a.id, projectId: String(project.id), ...data } }); } catch { refused++; }
  }
  assert(refused === 2, "The database accepted a negative allocation or a month not named by its first day.");
  let crossUser = false;
  try { await prisma.monthlyAllocation.create({ data: { userId: b.id, projectId: String(project.id), month: new Date(`${month}-01T00:00:00Z`), minutes: 60 } }); } catch { crossUser = true; }
  assert(crossUser, "The database let B hold an allocation for A's project.");

  // The week: divided from the saved month, then saved as A sets it.
  const weekStart = (() => { const date = new Date(`${today}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7)); return date.toISOString().slice(0, 10); })();
  const weekPlan = (await call(`/api/planning/week?weekStart=${weekStart}`, "GET", a.cookie)).json.plan as Json & { proposal: { lines: Json[] } };
  const weekLine = weekPlan.proposal.lines.find((line) => line.projectId === project.id);
  assert(weekLine && (weekLine.minutes as number) > 0 && /for .+ left over \d+ available days?; this week holds \d+/.test(String(weekLine.reason)), `The week suggested ${JSON.stringify(weekLine)}.`);
  const tuesday = new Date(`${weekStart}T12:00:00Z`);
  tuesday.setUTCDate(tuesday.getUTCDate() + 1);
  assert((await call(`/api/planning/week?weekStart=${tuesday.toISOString().slice(0, 10)}`, "GET", a.cookie)).status === 400, "A week not named by its Monday was accepted.");
  const savedWeek = await call("/api/planning/week", "PUT", a.cookie, { weekStart, allocations: [{ projectId: project.id, minutes: 60 }] });
  assert(savedWeek.status === 200 && ((savedWeek.json.plan as Json).saved as Json[])[0]?.minutes === 60, `Saving the week answered ${savedWeek.status}.`);
  assert((await call("/api/planning/week", "PUT", b.cookie, { weekStart, allocations: [{ projectId: project.id, minutes: 60 }] })).status === 404, "B allocated A's week.");

  // The day: the planner keeps the project within what is left of its week (60 minutes: one of the two tasks). The
  // range stays inside this week (on a Sunday, tomorrow is next week, which has its own allocation).
  const sunday = new Date(`${weekStart}T12:00:00Z`);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  const sundayDate = sunday.toISOString().slice(0, 10);
  const plan = await call("/api/calendar/plan", "POST", a.cookie, { fromDate: today, toDate: today === sundayDate ? today : kolkataDate(1) });
  assert(plan.status === 200, `Drafting a plan answered ${plan.status}: ${JSON.stringify(plan.json)}.`);
  const proposal = plan.json.proposal as Json & { proposedActivities: Json[]; unscheduledTasks: Json[]; warnings: Json[]; taskDetails: Json[] };
  const budgeted = new Set(proposal.taskDetails.filter((task) => String(task.title).startsWith("Budget task")).map((task) => task.id));
  const placed = proposal.proposedActivities.filter((item) => budgeted.has(item.taskId)).reduce((sum, item) => sum + (item.durationMinutes as number), 0);
  assert(budgeted.size === 2 && placed === 60, `The plan gave the project ${placed} minutes against a 60-minute week.`);
  assert(proposal.unscheduledTasks.some((item) => budgeted.has(item.taskId) && item.reasonCode === "WEEKLY_ALLOCATION_REACHED"), "The left-out task did not say its week was used.");
  assert(proposal.warnings.some((warning) => warning.code === "WEEKLY_ALLOCATION_APPLIED"), "The plan did not say it kept the weekly allocation.");
  // Across two weeks, each week keeps its own allocation: 60 minutes this Sunday and 60 next Monday, never both hours
  // on Sunday (one budget of the two weeks' sum would allow that).
  const monday = new Date(`${sundayDate}T12:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() + 1);
  const mondayDate = monday.toISOString().slice(0, 10);
  assert((await call("/api/planning/week", "PUT", a.cookie, { weekStart: mondayDate, allocations: [{ projectId: project.id, minutes: 60 }] })).status === 200, "Saving next week failed.");
  const across = await call("/api/calendar/plan", "POST", a.cookie, { fromDate: sundayDate, toDate: mondayDate });
  assert(across.status === 200, `Drafting a plan across two weeks answered ${across.status}: ${JSON.stringify(across.json)}.`);
  const acrossProposal = across.json.proposal as Json & { proposedActivities: Json[] };
  const nextWeekFrom = Date.parse(`${mondayDate}T00:00:00+05:30`);
  const budgetMinutes = (inNextWeek: boolean) => acrossProposal.proposedActivities
    .filter((item) => budgeted.has(item.taskId) && (Date.parse(String(item.startAt)) >= nextWeekFrom) === inNextWeek)
    .reduce((sum, item) => sum + (item.durationMinutes as number), 0);
  assert(budgetMinutes(false) <= 60 && budgetMinutes(true) === 60, `Across two weeks the project got ${budgetMinutes(false)} minutes this week and ${budgetMinutes(true)} next week, against 60 each.`);

  const theirPlan = await call("/api/calendar/plan", "POST", b.cookie, { fromDate: today, toDate: kolkataDate(1) });
  assert(!((theirPlan.json.proposal as Json | undefined)?.warnings as Json[] | undefined)?.some((warning) => warning.code === "WEEKLY_ALLOCATION_APPLIED"), "A's allocation reached B's plan.");

  // Deleting the project deletes its allocations.
  assert((await call(`/api/projects/${project.id}`, "DELETE", a.cookie)).status < 300, "A's project was not deleted.");
  assert(await prisma.monthlyAllocation.count({ where: { projectId: String(project.id) } }) === 0 && await prisma.weeklyAllocation.count({ where: { projectId: String(project.id) } }) === 0, "A deleted project kept its allocations.");
}

export const sections: Array<[string, (accounts: Accounts) => Promise<void>]> = [["life areas and projects", lifeProjects], ["capture inbox", captureInbox], ["life overview", lifeOverview], ["morning briefing", morningBriefing], ["adaptive replanning", adaptiveReplanning], ["multi-horizon planning", multiHorizonPlanning]];
export const endpoints: Array<[string, string, unknown?]> = [
  ["/api/life-areas", "GET"], ["/api/life-areas", "POST", { name: "X" }], ["/api/life-areas/x", "PATCH", { name: "X" }], ["/api/life-areas/x", "DELETE"],
  ["/api/life-areas/suggestions", "POST", { names: ["Career"] }], ["/api/projects", "GET"], ["/api/projects", "POST", { name: "X" }],
  ["/api/projects/x", "GET"], ["/api/projects/x", "PATCH", { name: "X" }], ["/api/projects/x", "DELETE"],
  ["/api/projects/x/milestones", "POST", { title: "X" }], ["/api/projects/x/milestones/y", "PATCH", { title: "X" }], ["/api/projects/x/milestones/y", "DELETE"],
  ["/api/captures", "GET"], ["/api/captures", "POST", { text: "X" }], ["/api/captures/x", "GET"], ["/api/captures/x", "PATCH", { kind: "TASK", values: { title: "X" } }],
  ["/api/captures/x", "DELETE"], ["/api/captures/x/interpret", "POST", {}], ["/api/captures/x/convert", "POST", { kind: "TASK", values: { title: "X" } }],
  ["/api/captures/x/status", "POST", { action: "keep" }],
  ["/api/life/overview", "GET"], ["/api/life/overview/widgets", "PUT", { widgets: ["tasks"] }],
  ["/api/planning/replan", "POST", {}], ["/api/planning/month?month=2026-12", "GET"], ["/api/planning/month", "PUT", { month: "2026-12", allocations: [] }],
  ["/api/planning/week?weekStart=2026-12-07", "GET"], ["/api/planning/week", "PUT", { weekStart: "2026-12-07", allocations: [] }],
];

async function main() {
  try {
    const accounts = await setUp();
    await checkAuthorization(accounts.c, endpoints);
    // `-- --section "life overview"` reruns one section; authorization always covers every endpoint.
    const only = process.argv.includes("--section") ? process.argv[process.argv.indexOf("--section") + 1] : null;
    for (const [name, run] of sections.filter(([name]) => !only || name === only)) {
      await run(accounts);
      console.log(`  ✓ ${name}`);
    }
    console.log("LifestyleOS core smoke checks passed: authorization on every endpoint, cross-user isolation over HTTP and at the database, and the database behaviour of each feature.");
  } finally {
    await prisma.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
    await prisma.$disconnect();
  }
}

void main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
