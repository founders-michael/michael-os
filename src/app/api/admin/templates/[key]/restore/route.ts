import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { pathId } from "@/lib/admin/route-params";
import { restoreTemplate, restoreTemplateSchema, templateKey } from "@/lib/admin/templates-service";

/** Publishes an earlier version's words as a new version. */
export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  return withAdminApi(request, { permission: "templates.publish", action: "template.restore", category: "templates", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await restoreTemplate(actor, templateKey(await pathId(context.params, "key")), restoreTemplateSchema.parse(await readAdminJson(request)), meta)));
}
