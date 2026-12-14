import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { pathId } from "@/lib/admin/route-params";
import { copySchema, discardDraft, saveDraft, templateKey } from "@/lib/admin/templates-service";

type Context = { params: Promise<{ key: string }> };

/** Saves the shared draft of one email. Nothing anyone receives changes. */
export async function PUT(request: Request, context: Context) {
  return withAdminApi(request, { permission: "templates.publish", action: "template.draft.save", category: "templates", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await saveDraft(actor, templateKey(await pathId(context.params, "key")), copySchema.parse(await readAdminJson(request)), meta)));
}

export async function DELETE(request: Request, context: Context) {
  return withAdminApi(request, { permission: "templates.publish", action: "template.draft.discard", category: "templates", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await discardDraft(actor, templateKey(await pathId(context.params, "key")), meta)));
}
