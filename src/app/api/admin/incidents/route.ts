import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { declareIncident, declareSchema, incidentsQuerySchema, listIncidents } from "@/lib/admin/incidents-service";
import { resolveDateRange } from "@/lib/admin/date-range";
import { searchParamsOf } from "@/lib/admin/route-params";

export async function GET(request: Request) {
  return withAdminApi(request, { permission: "ops.incidents", action: "ops.incidents.list", category: "ops" }, async () => {
    const { range, from, to, ...rest } = searchParamsOf(request) as Record<string, string | undefined>;
    return privateJson(await listIncidents(incidentsQuerySchema.parse(rest), resolveDateRange({ range, from, to })));
  });
}

/** Declares an incident. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ops.incidents", action: "ops.incident.declare", category: "ops", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await declareIncident(actor, declareSchema.parse(await readAdminJson(request)), meta), { status: 201 }));
}
