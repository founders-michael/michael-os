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

export const sections: Array<[string, (accounts: Accounts) => Promise<void>]> = [["life areas and projects", lifeProjects]];
export const endpoints: Array<[string, string, unknown?]> = [
  ["/api/life-areas", "GET"], ["/api/life-areas", "POST", { name: "X" }], ["/api/life-areas/x", "PATCH", { name: "X" }], ["/api/life-areas/x", "DELETE"],
  ["/api/life-areas/suggestions", "POST", { names: ["Career"] }], ["/api/projects", "GET"], ["/api/projects", "POST", { name: "X" }],
  ["/api/projects/x", "GET"], ["/api/projects/x", "PATCH", { name: "X" }], ["/api/projects/x", "DELETE"],
  ["/api/projects/x/milestones", "POST", { title: "X" }], ["/api/projects/x/milestones/y", "PATCH", { title: "X" }], ["/api/projects/x/milestones/y", "DELETE"],
];

async function main() {
  try {
    const accounts = await setUp();
    await checkAuthorization(accounts.c, endpoints);
    for (const [name, run] of sections) {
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
