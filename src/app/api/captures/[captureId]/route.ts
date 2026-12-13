import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { captureDomainError, deleteCapture, getCapture, updateCaptureSuggestion } from "@/lib/capture-service";
import { captureUpdateSchema } from "@/lib/capture-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ captureId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see this capture." }, { status: 401 });
  try {
    return privateJson({ capture: await getCapture(userId, (await context.params).captureId) });
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "We couldn't load that capture. Please try again."); }
}

/** The user's edit of the preview: their kind, values and link replace Michael's suggestion. */
export async function PATCH(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change this capture." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the change as valid JSON.");
  const parsed = captureUpdateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the details and try again.", parsed.error.flatten().fieldErrors);
  try {
    return privateJson({ capture: await updateCaptureSuggestion(userId, (await context.params).captureId, parsed.data) });
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "We couldn't change that capture. Please try again."); }
}

/** Deletes the capture (the user's words) only; a record it became is untouched. */
export async function DELETE(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to delete this capture." }, { status: 401 });
  try {
    await deleteCapture(userId, (await context.params).captureId);
    return new Response(null, { status: 204 });
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "We couldn't delete that capture. Please try again."); }
}
