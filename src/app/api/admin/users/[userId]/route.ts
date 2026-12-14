import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { adminRefusal } from "@/lib/admin/admin-errors";
import { getUserDetail } from "@/lib/admin/users-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ userId: string }> };

export async function GET(request: Request, context: Context) {
  return withAdminApi(request, { permission: "users.read", action: "users.view", category: "users" }, async () => {
    const user = await getUserDetail(await pathId(context.params, "userId"));
    if (!user) throw adminRefusal.notFound("That account");
    return privateJson({ user });
  });
}
