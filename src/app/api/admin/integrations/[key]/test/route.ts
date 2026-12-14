import { privateJson, withAdminApi } from "@/lib/admin/admin-context";
import { runIntegrationTest } from "@/lib/admin/integrations-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ key: string }> };

/** Asks the provider whether it accepts our credentials. Nothing is sent to a user. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "ops.integrations", action: "integrations.test", category: "ops", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await runIntegrationTest(actor, await pathId(context.params, "key"), meta)));
}
