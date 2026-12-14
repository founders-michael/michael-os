import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { pathId } from "@/lib/admin/route-params";
import { publishTemplate, publishTemplateSchema, templateKey } from "@/lib/admin/templates-service";

/** Publishes new words for one email: every one sent from now on uses them. */
export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  return withAdminApi(request, { permission: "templates.publish", action: "template.publish", category: "templates", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await publishTemplate(actor, templateKey(await pathId(context.params, "key")), publishTemplateSchema.parse(await readAdminJson(request)), meta)));
}
