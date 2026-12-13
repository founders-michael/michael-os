import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { createLifeArea, listLifeAreas } from "@/lib/life-area-service";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { lifeAreaCreateSchema } from "@/lib/life-validation";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your life areas." }, { status: 401 });
  const includeArchived = new URL(request.url).searchParams.get("includeArchived") === "true";
  try { return privateJson({ areas: await listLifeAreas(userId, { includeArchived }) }); }
  catch (error) { return lifeErrorResponse(error, "life-areas", "We couldn't load your life areas. Please try again."); }
}

export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to add a life area." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the area as valid JSON.");
  const parsed = lifeAreaCreateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the area name and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ area: await createLifeArea(userId, parsed.data) }, { status: 201 }); }
  catch (error) { return lifeErrorResponse(error, "life-areas", "We couldn't add that area. Please try again."); }
}
