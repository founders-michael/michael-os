import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { suspendSchema, suspendUsers } from "@/lib/admin/users-service";

/** Suspends one account or many (bulk needs the typed phrase with the count). */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "users.suspend", action: "users.suspend", category: "users", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await suspendUsers(actor, suspendSchema.parse(await readAdminJson(request)), meta)));
}
