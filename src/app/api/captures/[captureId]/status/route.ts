import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { captureDomainError, dismissCapture, keepCapture, restoreCapture } from "@/lib/capture-service";
import { captureStatusSchema } from "@/lib/capture-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ captureId: string }> };

const ACTIONS = { keep: keepCapture, dismiss: dismissCapture, restore: restoreCapture } as const;

/** Keep as a note, dismiss, or restore to the inbox. Nothing is created or deleted. */
export async function POST(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change this capture." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the change as valid JSON.");
  const parsed = captureStatusSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Choose keep, dismiss or restore.", parsed.error.flatten().fieldErrors);
  try {
    return privateJson({ capture: await ACTIONS[parsed.data.action](userId, (await context.params).captureId) });
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "We couldn't change that capture. Please try again."); }
}
