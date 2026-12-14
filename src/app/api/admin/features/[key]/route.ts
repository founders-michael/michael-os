import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { changeFeature } from "@/lib/admin/features-service";
import { featureChangeSchema } from "@/lib/admin/features-model";
import { pathId } from "@/lib/admin/route-params";

type Context = { params: Promise<{ key: string }> };

/** Changes who has a feature. Switching it off needs its typed phrase. */
export async function PATCH(request: Request, context: Context) {
  return withAdminApi(request, { permission: "features.manage", action: "features.change", category: "features", kind: "write" }, async ({ actor, meta }) => {
    const key = await pathId(context.params, "key");
    return privateJson(await changeFeature(actor, key, featureChangeSchema.parse(await readAdminJson(request)), meta));
  });
}
