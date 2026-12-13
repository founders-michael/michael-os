import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { captureDomainError, convertCapture } from "@/lib/capture-service";
import { captureConvertSchema } from "@/lib/capture-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ captureId: string }> };

/**
 * The user's Convert: creates exactly one record from the preview they confirmed, validated by the target's own
 * create schema. Idempotent: converting again returns the capture with `created: false`.
 */
export async function POST(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to convert this capture." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the details as valid JSON.");
  const parsed = captureConvertSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the details and try again.", parsed.error.flatten().fieldErrors);
  try {
    const result = await convertCapture(userId, (await context.params).captureId, parsed.data);
    return privateJson(result, { status: result.created ? 201 : 200 });
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "We couldn't convert that capture. Please try again."); }
}
