/**
 * Grants a console role from the command line: how the first Super Admin is
 * made, since the console refuses to let anyone grant themselves a role.
 * Run by someone with database access; recorded in the admin audit log with
 * no actor and `via: cli`.
 *
 *     npm run admin:grant -- --email founder@example.com --role SUPER_ADMIN --reason "Initial owner"
 *     npm run admin:grant -- --email someone@example.com --revoke --reason "Left the team"
 *     npm run admin:grant -- --email someone@example.com --reset-mfa --reason "Lost phone, identity checked"
 *
 * The account must already exist (sign up first). Its first visit to /admin
 * asks it to set up an authenticator app. `--reset-mfa` clears an admin's
 * authenticator; the console refuses that for a Super Admin, so this is the
 * only way to do it for one.
 */
import dotenv from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { Prisma, PrismaClient } from "../src/generated/prisma/client";
import { lockAuditChain, writeAudit } from "../src/lib/admin/audit-write";

dotenv.config({ path: ".env.local" });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not configured locally.");

function argument(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const email = argument("email")?.trim().toLowerCase();
const roleKey = argument("role")?.trim().toUpperCase();
const reason = argument("reason")?.trim();
const revoke = process.argv.includes("--revoke");
const resetMfa = process.argv.includes("--reset-mfa");

if (!email || !reason || (!revoke && !resetMfa && !roleKey)) {
  console.error("Usage: npm run admin:grant -- --email <email> (--role <ROLE_KEY> | --revoke | --reset-mfa) --reason <why>");
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString }) });
const meta = { ipAddress: null, userAgent: "admin-grant-cli" };

try {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`No account uses ${email}. Sign up first.`);
  await prisma.$transaction(async (tx) => {
    await lockAuditChain(tx);
    const current = await tx.adminAssignment.findUnique({ where: { userId: user.id }, select: { role: { select: { key: true } } } });
    if (resetMfa) {
      if (!current) throw new Error(`${email} has no admin role.`);
      await tx.adminMfaFactor.deleteMany({ where: { userId: user.id } });
      await tx.adminMfaSession.deleteMany({ where: { userId: user.id } });
      await writeAudit(tx, { actor: null, action: "admin.mfa.reset", category: "security", result: "SUCCESS", targetType: "admin", targetId: user.id, reason, details: { via: "cli", role: current.role.key }, meta });
      return;
    }
    if (revoke) {
      if (!current) throw new Error(`${email} has no admin role.`);
      await tx.adminAssignment.delete({ where: { userId: user.id } });
      await tx.adminMfaSession.deleteMany({ where: { userId: user.id } });
      await writeAudit(tx, { actor: null, action: "admin.role.revoke", category: "roles", result: "SUCCESS", targetType: "admin", targetId: user.id, reason, details: { via: "cli", previousRole: current.role.key }, meta });
      return;
    }
    const role = await tx.adminRole.findUnique({ where: { key: roleKey! }, select: { id: true, key: true } });
    if (!role) throw new Error(`No admin role has the key ${roleKey}.`);
    await tx.adminAssignment.upsert({
      where: { userId: user.id },
      create: { userId: user.id, roleId: role.id, reason, assignedById: null },
      update: { roleId: role.id, reason, assignedById: null, assignedAt: new Date() },
    });
    await writeAudit(tx, { actor: null, action: "admin.role.assign", category: "roles", result: "SUCCESS", targetType: "admin", targetId: user.id, reason, details: { via: "cli", role: role.key, previousRole: current?.role.key ?? null }, meta });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5_000, timeout: 10_000 });
  console.log(resetMfa ? `Cleared the authenticator of ${email}. Their next visit to /admin sets up a new one.`
    : revoke ? `Revoked the admin role of ${email}.` : `${email} is now ${roleKey}. Their next visit to /admin sets up an authenticator app.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "The grant failed.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
