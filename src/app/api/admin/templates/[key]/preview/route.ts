import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { TEMPLATE_PERMISSIONS } from "@/lib/admin/admin-nav";
import { pathId } from "@/lib/admin/route-params";
import { previewSchema, previewTemplate, templateKey } from "@/lib/admin/templates-service";

/** One email with made-up details, in the words given or the ones in use. Saves nothing. */
export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  return withAdminApi(request, { permission: TEMPLATE_PERMISSIONS, action: "template.preview", category: "templates", kind: "read" }, async () =>
    privateJson(await previewTemplate(templateKey(await pathId(context.params, "key")), previewSchema.parse(await readAdminJson(request)))));
}
