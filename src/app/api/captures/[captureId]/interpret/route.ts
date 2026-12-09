import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { captureDomainError, interpretCapture } from "@/lib/capture-service";
import { captureInterpretSchema } from "@/lib/capture-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ captureId: string }> };

/**
 * Asks Michael what this capture is. The capture is authorized first; a model reads it only with AI on, the
 * user's AI consent, the provider's terms and the rate limit (as a chat turn), otherwise the deterministic rules
 * answer and the reply says so. An unreachable engine marks the capture FAILED rather than losing it.
 */
export async function POST(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to organise this capture." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the request as valid JSON.");
  const parsed = captureInterpretSchema.safeParse(json.body ?? {});
  if (!parsed.success) return invalidRequest("Check the request and try again.", parsed.error.flatten().fieldErrors);
  try {
    return privateJson({ capture: await interpretCapture(userId, (await context.params).captureId, parsed.data) });
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "Michael couldn't read that capture. Please try again."); }
}
