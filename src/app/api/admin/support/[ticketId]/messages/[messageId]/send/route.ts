import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { resendReply } from "@/lib/admin/support-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ ticketId: string; messageId: string }> };

/** Sends an answer whose email failed once more. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "support.manage", action: "support.ticket.resend", category: "support", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await resendReply(actor, await pathId(context.params, "ticketId"), await pathId(context.params, "messageId"), meta)));
}
