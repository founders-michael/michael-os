import { createReplyReport, ReplyReportError } from "@/lib/ai-reply-report-service";
import { replyReportCreateSchema } from "@/lib/ai-reply-report-validation";
import { organizationErrorResponse, requireAuthenticatedUser } from "@/lib/organization-authorization";
import { privateJson } from "@/lib/private-api-response";
import { hasProductPermission } from "@/lib/product-authorization";

export const instant = false;

/** Reports one of Michael's replies to the team (S9). */
export async function POST(request: Request) {
  let userId: string;
  try {
    userId = (await requireAuthenticatedUser()).id;
  } catch (error) {
    return organizationErrorResponse(error);
  }
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Send the report as valid JSON.", code: "INVALID_REQUEST" }, { status: 400 }); }
  const parsed = replyReportCreateSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Choose what's wrong with the reply and try again.", code: "INVALID_REQUEST", fields: parsed.error.flatten().fieldErrors }, { status: 400 });
  const permission = parsed.data.product === "lifestyle" ? "LIFESTYLE_OS_ACCESS" : "WORK_OS_ACCESS";
  if (!(await hasProductPermission(userId, permission))) return Response.json({ error: "You do not have access to this product.", code: "PRODUCT_ACCESS_REQUIRED" }, { status: 403 });
  try {
    return privateJson({ report: await createReplyReport(userId, parsed.data) }, { status: 201 });
  } catch (error) {
    if (error instanceof ReplyReportError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[reply-reports] Could not save a report.");
    return Response.json({ error: "We couldn't send your report. Please try again." }, { status: 500 });
  }
}
