import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { createFlag } from "@/lib/admin/features-service";
import { createFlagSchema } from "@/lib/admin/features-model";

/** Creates a feature flag or a beta programme. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "features.manage", action: "features.flag.create", category: "features", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await createFlag(actor, createFlagSchema.parse(await readAdminJson(request)), meta), { status: 201 }));
}
