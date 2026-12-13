import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { captureDomainError, createCapture, listCaptures } from "@/lib/capture-service";
import { captureCreateSchema, captureListQuerySchema } from "@/lib/capture-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** The Capture Inbox (PR 2, Feature A): the caller's own captures, one view and page at a time. */
export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your inbox." }, { status: 401 });
  const query = captureListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return invalidRequest("Check the inbox filters and try again.", query.error.flatten().fieldErrors);
  try {
    return privateJson(await listCaptures(userId, query.data));
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "We couldn't load your inbox. Please try again."); }
}

/** Saves the user's words first; interpretation is a separate request, so a slow model never loses a capture. */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to capture something." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the capture as valid JSON.");
  const parsed = captureCreateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check what you wrote and try again.", parsed.error.flatten().fieldErrors);
  try {
    return privateJson({ capture: await createCapture(userId, parsed.data) }, { status: 201 });
  } catch (error) { return lifeErrorResponse(captureDomainError(error) ?? error, "capture", "We couldn't save that capture. Please try again."); }
}
