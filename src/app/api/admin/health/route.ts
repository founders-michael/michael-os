import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { recheckHealth } from "@/lib/admin/health-service";
import { recordAudit } from "@/lib/admin/audit-service";
import { OPS_PERMISSIONS } from "@/lib/admin/admin-nav";

/** Probes every service again, now, and records that an admin asked. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: OPS_PERMISSIONS, action: "ops.health.check", category: "ops", kind: "write" }, async ({ actor, meta }) => {
    const health = await recheckHealth();
    const down = health.checks.filter((check) => check.status === "down").map((check) => check.key);
    await recordAudit({ actor: { userId: actor.userId, email: actor.email, roleKey: actor.roleKey }, action: "ops.health.check", category: "ops", result: "SUCCESS", targetType: "platform", targetId: "services", details: { down }, meta });
    return privateJson(health);
  });
}
