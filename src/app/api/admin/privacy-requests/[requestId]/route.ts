import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { advanceDataRequest, dsrActionSchema } from "@/lib/admin/dsr-service";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ requestId: string }> };

/** Verify, approve (a second admin), complete (deletion: after the grace period, with the phrase) or reject. */
export async function POST(request: Request, context: Context) {
  return withAdminApi(request, { permission: "privacy.requests", action: "privacy.request.advance", category: "privacy", kind: "write" }, async ({ actor, meta }) => {
    const requestId = await pathId(context.params, "requestId");
    return privateJson(await advanceDataRequest(actor, requestId, dsrActionSchema.parse(await readAdminJson(request)), meta));
  });
}
