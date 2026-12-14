import { withAdminApi } from "@/lib/admin/admin-context";
import { auditQuerySchema, listAuditLog, recordAudit } from "@/lib/admin/audit-service";
import { searchParamsOf, toCsv } from "@/lib/admin/route-params";

/** The filtered audit log as CSV (at most 100 rows a page, the same bound as the screen). The export is itself audited. */
export async function GET(request: Request) {
  return withAdminApi(request, { permission: "audit.read", action: "audit.export", category: "security", kind: "write" }, async ({ actor, meta }) => {
    const query = auditQuerySchema.parse({ ...searchParamsOf(request), limit: "100" });
    const page = await listAuditLog(query);
    await recordAudit({ actor: { userId: actor.userId, email: actor.email, roleKey: actor.roleKey }, action: "audit.export", category: "security", result: "SUCCESS", details: { rows: page.rows.length, from: page.range.from, to: page.range.to }, meta });
    const csv = toCsv(["id", "occurred_at", "actor", "role", "action", "category", "target_type", "target_id", "result", "reason", "ip", "hash"],
      page.rows.map((row) => [row.id, row.occurredAt, row.actorEmail, row.actorRole, row.action, row.category, row.targetType, row.targetId, row.result, row.reason, row.ipAddress, row.hash]));
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="admin-audit-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie, Authorization" } });
  });
}
