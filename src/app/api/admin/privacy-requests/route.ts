import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { createDataRequest, dsrCreateSchema, dsrQuerySchema, listDataRequests } from "@/lib/admin/dsr-service";
import { searchParamsOf } from "@/lib/admin/route-params";

export async function GET(request: Request) {
  return withAdminApi(request, { permission: "privacy.requests", action: "privacy.request.list", category: "privacy" }, async () =>
    privateJson(await listDataRequests(dsrQuerySchema.parse(searchParamsOf(request)))));
}

/** Support may log a request the account holder made; a Security Admin verifies and approves it. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "users.read", action: "privacy.request.create", category: "privacy", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await createDataRequest(actor, dsrCreateSchema.parse(await readAdminJson(request)), meta), { status: 201 }));
}
