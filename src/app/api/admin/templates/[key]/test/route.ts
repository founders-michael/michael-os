import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { TEMPLATE_PERMISSIONS } from "@/lib/admin/admin-nav";
import { pathId } from "@/lib/admin/route-params";
import { sendTemplateTest, templateKey, testSendSchema } from "@/lib/admin/templates-service";

/** Emails one sample to an administrator's own address. */
export async function POST(request: Request, context: { params: Promise<{ key: string }> }) {
  return withAdminApi(request, { permission: TEMPLATE_PERMISSIONS, action: "template.test", category: "templates", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await sendTemplateTest(actor, templateKey(await pathId(context.params, "key")), testSendSchema.parse(await readAdminJson(request)), meta)));
}
