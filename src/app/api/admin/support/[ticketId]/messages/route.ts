import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { addMessage, messageSchema } from "@/lib/admin/support-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ ticketId: string }> };

/** Adds an answer (emailed to the person), an internal note, or a message the person sent. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "support.manage", action: "support.ticket.message", category: "support", kind: "write" }, async ({ actor, meta }) => {
    const id = await pathId(context.params, "ticketId");
    return privateJson(await addMessage(actor, id, messageSchema.parse(await readAdminJson(request)), meta), { status: 201 });
  });
}
