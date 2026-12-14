import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { listUsers, userListQuerySchema } from "@/lib/admin/users-service";
import { searchParamsOf } from "@/lib/admin/route-params";

export async function GET(request: Request) {
  return withAdminApi(request, { permission: "users.read", action: "users.list", category: "users" }, async () =>
    privateJson(await listUsers(userListQuerySchema.parse(searchParamsOf(request)))));
}
