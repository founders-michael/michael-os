import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { saveLifeWidgets } from "@/lib/life-overview-service";
import { lifeWidgetsSchema } from "@/lib/life-validation";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** Saves which widgets the caller's Life overview shows, in order. */
export async function PUT(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change your life overview." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the layout as valid JSON.");
  const parsed = lifeWidgetsSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Choose at least one widget, each once.", parsed.error.flatten().fieldErrors);
  try {
    return privateJson(await saveLifeWidgets(userId, parsed.data.widgets));
  } catch (error) { return lifeErrorResponse(error, "life-overview", "We couldn't save that layout. Please try again."); }
}
