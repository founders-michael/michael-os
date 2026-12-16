/**
 * The e2e suite's admin, made fresh for each run and removed after it.
 *
 *     npx tsx scripts/e2e-admin.ts setup      # prints {"email","password"} as JSON
 *     npx tsx scripts/e2e-admin.ts teardown
 *
 * Setup makes (or resets) one @example.test account with a random password,
 * a verified address, Super Admin, and no authenticator: the run enrols one
 * through the real screen. The password is not stored; it exists only in the
 * output for the run that asked. The grant and the removal are audited with
 * no actor and `via: e2e`, as the CLI does; audit rows are never deleted.
 */
import { randomBytes, randomUUID } from "node:crypto";
import dotenv from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { hashPassword } from "better-auth/crypto";
import { Prisma, PrismaClient } from "../src/generated/prisma/client";
import { lockAuditChain, writeAudit } from "../src/lib/admin/audit-write";

dotenv.config({ path: ".env.local", quiet: true });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not configured locally.");

export const E2E_ADMIN_EMAIL = "admin-e2e@example.test";
/** Who the support test hears from (e2e/admin-people-product.spec.ts). */
const E2E_CUSTOMER_EMAIL = "customer-e2e@example.test";
const command = process.argv[2];
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString }) });
const meta = { ipAddress: null, userAgent: "e2e-admin-script" };
// Teardown deletes from many tables over a remote connection; 15 seconds was once not enough.
const serializable = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 45_000 };

async function setup() {
  const password = randomBytes(24).toString("base64url");
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    await lockAuditChain(tx);
    const role = await tx.adminRole.findUniqueOrThrow({ where: { key: "SUPER_ADMIN" }, select: { id: true } });
    const existing = await tx.user.findUnique({ where: { email: E2E_ADMIN_EMAIL }, select: { id: true } });
    const userId = existing?.id ?? randomUUID();
    if (!existing) await tx.user.create({ data: { id: userId, email: E2E_ADMIN_EMAIL, name: "Ishaan Verma (e2e)", emailVerified: true } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.account.deleteMany({ where: { userId, providerId: "credential" } });
    await tx.account.create({ data: { id: randomUUID(), accountId: userId, providerId: "credential", userId, password: passwordHash } });
    await tx.adminAssignment.upsert({
      where: { userId },
      create: { userId, roleId: role.id, reason: "End-to-end test run", assignedById: null },
      update: { roleId: role.id, reason: "End-to-end test run", assignedById: null, assignedAt: new Date() },
    });
    await tx.adminMfaFactor.deleteMany({ where: { userId } });
    // LifestyleOS access, so an announcement test has somebody to reach: this account and nobody else.
    await tx.userProductPermission.upsert({ where: { userId_permission: { userId, permission: "LIFESTYLE_OS_ACCESS" } }, create: { userId, permission: "LIFESTYLE_OS_ACCESS" }, update: {} });
    await writeAudit(tx, { actor: null, action: "admin.role.assign", category: "roles", result: "SUCCESS", targetType: "admin", targetId: userId, reason: "End-to-end test run", details: { via: "e2e", role: "SUPER_ADMIN" }, meta });
  }, serializable);
  process.stdout.write(JSON.stringify({ email: E2E_ADMIN_EMAIL, password }));
}

async function teardown() {
  const user = await prisma.user.findUnique({ where: { email: E2E_ADMIN_EMAIL }, select: { id: true } });
  if (!user) return;
  await prisma.$transaction(async (tx) => {
    await lockAuditChain(tx);
    // What the run made. Settings versions go too: a run always ends on the values it began with.
    await tx.incident.deleteMany({ where: { declaredById: user.id } });
    await tx.configVersion.deleteMany({ where: { publishedById: user.id } });
    await tx.aiPromptDraft.deleteMany({ where: { createdById: user.id } });
    await tx.aiEvaluationRun.deleteMany({ where: { startedById: user.id } });
    await tx.supportTicket.deleteMany({ where: { requesterEmail: E2E_CUSTOMER_EMAIL } });
    await tx.campaign.deleteMany({ where: { createdById: user.id } });
    await tx.emailTemplateVersion.deleteMany({ where: { publishedById: user.id } });
    await tx.emailTemplateDraft.deleteMany({ where: { updatedById: user.id } });
    await tx.featureFlag.deleteMany({ where: { key: { startsWith: "e2e-" } } });
    await tx.jobControl.updateMany({ where: { pausedById: user.id }, data: { pausedAt: null, pausedById: null, pauseReason: null } });
    // Sessions, accounts, the assignment and the authenticator go with the user (cascade).
    await tx.user.delete({ where: { id: user.id } });
    await tx.verification.deleteMany({ where: { identifier: { contains: E2E_ADMIN_EMAIL } } });
    await writeAudit(tx, { actor: null, action: "admin.role.revoke", category: "roles", result: "SUCCESS", targetType: "admin", targetId: user.id, reason: "End-to-end test run finished", details: { via: "e2e" }, meta });
  }, serializable);
}

try {
  if (command === "setup") await setup();
  else if (command === "teardown") await teardown();
  else throw new Error("Usage: npx tsx scripts/e2e-admin.ts setup|teardown");
} catch (error) {
  console.error(error instanceof Error ? error.message : "The e2e admin script failed.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
