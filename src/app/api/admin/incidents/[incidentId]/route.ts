import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { incidentUpdateSchema, updateIncident } from "@/lib/admin/incidents-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ incidentId: string }> };

/** Posts an update: status, severity, owner, and what was found. Resolving needs a written resolution. */
export async function PATCH(request: Request, context: Context) {
  return withAdminApi(request, { permission: "ops.incidents", action: "ops.incident.update", category: "ops", kind: "write" }, async ({ actor, meta }) => {
    const id = await pathId(context.params, "incidentId");
    return privateJson(await updateIncident(actor, id, incidentUpdateSchema.parse(await readAdminJson(request)), meta));
  });
}
