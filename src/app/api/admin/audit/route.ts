import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { auditQuerySchema, listAuditLog } from "@/lib/admin/audit-service";
import { searchParamsOf } from "@/lib/admin/route-params";

export async function GET(request: Request) {
  return withAdminApi(request, { permission: "audit.read", action: "audit.list", category: "security" }, async () =>
    privateJson(await listAuditLog(auditQuerySchema.parse(searchParamsOf(request)))));
}
