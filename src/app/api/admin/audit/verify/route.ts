import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { recordAudit, verifyAuditChain } from "@/lib/admin/audit-service";

/** Re-hashes the newest 5,000 audit rows and checks every link. The check itself is recorded. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "audit.read", action: "audit.verify", category: "security", kind: "write" }, async ({ actor, meta }) => {
    const result = await verifyAuditChain();
    await recordAudit({ actor: { userId: actor.userId, email: actor.email, roleKey: actor.roleKey }, action: "audit.verify", category: "security", result: result.intact ? "SUCCESS" : "FAILED", details: { checked: result.checked, brokenAt: result.brokenAt }, meta });
    return privateJson(result);
  });
}
