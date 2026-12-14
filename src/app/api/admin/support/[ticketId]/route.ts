import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { updateTicket, updateTicketSchema } from "@/lib/admin/support-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ ticketId: string }> };

/** Changes a ticket's status, priority, category or assignee. Resolving needs a written resolution. */
export async function PATCH(request: Request, context: Context) {
  return withAdminApi(request, { permission: "support.manage", action: "support.ticket.update", category: "support", kind: "write" }, async ({ actor, meta }) => {
    const id = await pathId(context.params, "ticketId");
    return privateJson(await updateTicket(actor, id, updateTicketSchema.parse(await readAdminJson(request)), meta));
  });
}
