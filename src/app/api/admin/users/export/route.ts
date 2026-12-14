import { withAdminApi } from "@/lib/admin/admin-context";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { exportUsers, userListQuerySchema } from "@/lib/admin/users-service";
import { searchParamsOf, toCsv } from "@/lib/admin/route-params";

/**
 * The current Users filter as CSV: identity and operational columns only, at
 * most 10,000 rows. A restricted permission; every export is audited with its
 * filter and row count before the file is returned.
 */
export async function GET(request: Request) {
  return withAdminApi(request, { permission: "users.export", action: "users.export", category: "users", kind: "write" }, async ({ actor, meta }) => {
    const query = userListQuerySchema.parse(searchParamsOf(request));
    const rows = await exportUsers(query);
    await adminTransaction((tx) => writeAudit(tx, { actor: { userId: actor.userId, email: actor.email, roleKey: actor.roleKey }, action: "users.export", category: "users", result: "SUCCESS", details: { rows: rows.length, q: query.q ?? null, status: query.status ?? null, onboarding: query.onboarding ?? null }, meta }));
    const csv = toCsv(["id", "name", "email", "status", "verified", "onboarded", "joined_at", "last_active_at", "sign_in_methods"],
      rows.map((row) => [row.id, row.name, row.email, row.status, row.emailVerified, row.onboarded, row.joinedAt, row.lastActiveAt, row.signInMethods.join(" ")]));
    return new Response(csv, { headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="lifestyleos-users-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store, max-age=0",
      Vary: "Cookie, Authorization",
    } });
  });
}
