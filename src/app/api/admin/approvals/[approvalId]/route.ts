import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { decideApproval, decisionSchema } from "@/lib/admin/roles-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ approvalId: string }> };

/** Approves or rejects a request: a second admin, outside the role being widened, never the requester. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "roles.manage", action: "admin.approval.decide", category: "roles", kind: "write" }, async ({ actor, meta }) => {
    const approvalId = await pathId(context.params, "approvalId");
    return privateJson(await decideApproval(actor, approvalId, decisionSchema.parse(await readAdminJson(request)), meta));
  });
}
