/**
 * Every admin API refuses everyone it should: no session (401), a signed-in
 * user who is not an admin (403), an admin who has not given an authenticator
 * code (403), and an admin whose role lacks the permission (403). The routes
 * are found on disk, so an endpoint added later is covered without editing
 * this file, and one written without `withAdminApi` fails it.
 *
 *     npm run test:admin-authorization      # dev server running
 *     SMOKE_BASE_URL=http://localhost:3100 npm run test:admin-authorization
 *
 * Accounts are @example.test and removed at the end; audit rows stay, as always.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import dotenv from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client";
import { OPS_PERMISSIONS, SWITCH_PERMISSIONS, TEMPLATE_PERMISSIONS } from "../src/lib/admin/admin-nav";
import { ADMIN_ROLE_DEFAULTS } from "../src/lib/admin/permissions";
import { smokeSignUp } from "./smoke-auth";

dotenv.config({ path: ".env.local", quiet: true });
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured locally.");
const base = (process.env.SMOKE_BASE_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString: process.env.DATABASE_URL }) });

const ROOT = join("src", "app", "api", "admin");
const ANALYST: readonly string[] = ADMIN_ROLE_DEFAULTS.find((role) => role.key === "ANALYST")!.permissions;
/** Permission lists a route may name instead of one key. */
const NAMED: Record<string, readonly string[]> = { OPS_PERMISSIONS, SWITCH_PERMISSIONS, TEMPLATE_PERMISSIONS };
type Endpoint = { method: string; path: string; action: string; permissions: string[] | null };

/** The exported handlers of one route file, each with the permission its own `withAdminApi` call names (null: any admin). */
function endpointsOf(file: string, folder: string): Endpoint[] {
  const source = readFileSync(file, "utf8");
  const path = `/api/admin${folder.replaceAll(/\[[^\]]+\]/g, "does-not-exist")}`;
  return [...source.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b([\s\S]*?)(?=export async function |$)/g)].map(([, method, body]) => {
    const [, named, action] = /withAdminApi\(request, \{ permission: (null|"[^"]+"|[A-Z]+_PERMISSIONS), action: "([^"]+)"/.exec(body!) ?? [];
    assert.ok(named && action, `${method} ${path} does not go through withAdminApi`);
    const permissions = named === "null" ? null : named.startsWith("\"") ? [named.slice(1, -1)] : [...(NAMED[named] ?? [])];
    assert.ok(permissions === null || permissions.length > 0, `${method} ${path} names ${named}, which this smoke does not know`);
    return { method: method!, path, action, permissions };
  });
}

function discover(folder = ""): Endpoint[] {
  return readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    const next = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return next === "/mfa" ? [] : discover(next);
    return entry.name === "route.ts" ? endpointsOf(join(ROOT, next), folder) : [];
  });
}

async function call(endpoint: Pick<Endpoint, "method" | "path">, cookie?: string): Promise<{ status: number; code: unknown }> {
  const response = await fetch(`${base}${endpoint.path}`, {
    method: endpoint.method, headers: { origin: base, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: endpoint.method === "GET" ? undefined : "{}",
  });
  if (response.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, (Number(response.headers.get("retry-after")) || 5) * 1000));
    return call(endpoint, cookie);
  }
  const body = await response.json().catch(() => ({})) as { code?: unknown };
  return { status: response.status, code: body.code };
}

const stamp = Date.now();
const emails = { user: `admin-auth-user-${stamp}@example.test`, analyst: `admin-auth-analyst-${stamp}@example.test` };

async function account(email: string, name: string) {
  const response = await smokeSignUp(base, prisma, { name, email, password: randomBytes(18).toString("base64url") }, { aiConsent: false });
  assert.equal(response.status, 200, `sign-in of ${name}`);
  return response.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; ");
}

try {
  const endpoints = discover();
  assert.ok(endpoints.length >= 30, `only ${endpoints.length} admin endpoints were found`);
  const expectAll = async (who: string, cookie: string | undefined, status: number, code: string, list = endpoints) => {
    // Four at a time: each refusal writes to the audit chain, and none may be lost when they arrive together.
    for (let index = 0; index < list.length; index += 4) await Promise.all(list.slice(index, index + 4).map(async (endpoint) =>
      assert.deepEqual(await call(endpoint, cookie), { status, code }, `${who}: ${endpoint.method} ${endpoint.path}`)));
    console.log(`${who}: ${list.length} endpoints answer ${status} ${code}`);
  };

  await expectAll("No session", undefined, 401, "ADMIN_UNAUTHENTICATED");
  assert.equal((await call({ method: "POST", path: "/api/admin/mfa" })).status, 401, "the authenticator step needs a session");
  await expectAll("Signed-in user", await account(emails.user, "Kavya Nair"), 403, "ADMIN_REQUIRED");

  const cookie = await account(emails.analyst, "Rohan Iyer");
  const analyst = await prisma.user.findUniqueOrThrow({ where: { email: emails.analyst }, select: { id: true, sessions: { select: { id: true } } } });
  const role = await prisma.adminRole.findUniqueOrThrow({ where: { key: "ANALYST" }, select: { id: true } });
  await prisma.adminAssignment.create({ data: { userId: analyst.id, roleId: role.id, reason: "Authorization smoke" } });
  await expectAll("Admin without a code", cookie, 403, "ADMIN_MFA_REQUIRED");

  await prisma.adminMfaFactor.create({ data: { userId: analyst.id, secretCiphertext: "smoke-not-a-secret", confirmedAt: new Date() } });
  await prisma.adminMfaSession.createMany({ data: analyst.sessions.map((session) => ({ sessionId: session.id, userId: analyst.id, verifiedAt: new Date(), expiresAt: new Date(Date.now() + 600_000) })) });
  const beyond = endpoints.filter((endpoint) => endpoint.permissions && !endpoint.permissions.some((permission) => ANALYST.includes(permission)));
  assert.ok(beyond.length >= 25, "the analyst should be refused by most endpoints");
  await expectAll("Analyst", cookie, 403, "ADMIN_PERMISSION_DENIED", beyond);
  assert.equal((await call({ method: "GET", path: "/api/admin/roles" }, cookie)).status, 200, "any admin may read the role list");

  const user = await prisma.user.findUniqueOrThrow({ where: { email: emails.user }, select: { id: true } });
  const denied = await prisma.adminAuditLog.count({ where: { actorId: user.id, result: "DENIED" } });
  assert.equal(denied, new Set(endpoints.map((endpoint) => endpoint.action)).size, "every refused action is in the audit log once");
  console.log(`Audit log: all ${denied} refused actions are recorded`);
} finally {
  await prisma.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
  await prisma.verification.deleteMany({ where: { OR: Object.values(emails).map((email) => ({ identifier: { contains: email } })) } });
  await prisma.$disconnect();
}
