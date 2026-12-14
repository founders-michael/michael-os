import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { connectionSchema, setIntegrationConnected } from "@/lib/admin/integrations-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ key: string }> };

/** Disconnects or reconnects an integration for everyone. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "ops.integrations", action: "integrations.connection", category: "ops", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await setIntegrationConnected(actor, await pathId(context.params, "key"), connectionSchema.parse(await readAdminJson(request)), meta)));
}
