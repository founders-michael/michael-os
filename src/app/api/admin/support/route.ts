import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { createTicket, createTicketSchema, listTickets, ticketsQuerySchema } from "@/lib/admin/support-service";
import { searchParamsOf } from "@/lib/admin/route-params";

export async function GET(request: Request) {
  return withAdminApi(request, { permission: "users.read", action: "support.tickets.list", category: "support" }, async ({ actor }) =>
    privateJson(await listTickets(actor, ticketsQuerySchema.parse(searchParamsOf(request)))));
}

/** Logs a message someone sent to support as a ticket. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "support.manage", action: "support.ticket.create", category: "support", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await createTicket(actor, createTicketSchema.parse(await readAdminJson(request)), meta), { status: 201 }));
}
