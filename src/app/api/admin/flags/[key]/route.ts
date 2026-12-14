import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { deleteFlag, updateFlag } from "@/lib/admin/features-service";
import { deleteFlagSchema, FLAG_KEY, updateFlagSchema } from "@/lib/admin/features-model";
import { adminRefusal } from "@/lib/admin/admin-errors";

type Context = { params: Promise<{ key: string }> };
async function flagKey(context: Context) {
  const { key } = await context.params;
  if (key.length > 60 || !FLAG_KEY.test(key)) throw adminRefusal.invalid("That flag key is not valid.");
  return key;
}

export async function PATCH(request: Request, context: Context) {
  return withAdminApi(request, { permission: "features.manage", action: "features.flag.change", category: "features", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await updateFlag(actor, await flagKey(context), updateFlagSchema.parse(await readAdminJson(request)), meta)));
}

export async function DELETE(request: Request, context: Context) {
  return withAdminApi(request, { permission: "features.manage", action: "features.flag.delete", category: "features", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await deleteFlag(actor, await flagKey(context), deleteFlagSchema.parse(await readAdminJson(request)), meta)));
}
