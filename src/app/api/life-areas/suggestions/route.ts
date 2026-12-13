import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { addSuggestedLifeAreas } from "@/lib/life-area-service";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { lifeAreaSuggestionsSchema } from "@/lib/life-validation";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** Adds the suggested areas the user picked (never all of them unasked); existing names are skipped. */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to add life areas." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the areas as valid JSON.");
  const parsed = lifeAreaSuggestionsSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Choose from the suggested areas.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ areas: await addSuggestedLifeAreas(userId, parsed.data.names) }, { status: 201 }); }
  catch (error) { return lifeErrorResponse(error, "life-areas", "We couldn't add those areas. Please try again."); }
}
