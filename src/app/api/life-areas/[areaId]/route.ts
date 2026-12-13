import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { deleteLifeArea, updateLifeArea } from "@/lib/life-area-service";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { lifeAreaUpdateSchema } from "@/lib/life-validation";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ areaId: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change a life area." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the change as valid JSON.");
  const parsed = lifeAreaUpdateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the area details and try again.", parsed.error.flatten().fieldErrors);
  try {
    const area = await updateLifeArea(userId, (await context.params).areaId, parsed.data);
    return area ? privateJson({ area }) : Response.json({ error: "That life area was not found." }, { status: 404 });
  } catch (error) { return lifeErrorResponse(error, "life-areas", "We couldn't change that area. Please try again."); }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to remove a life area." }, { status: 401 });
  try {
    const deleted = await deleteLifeArea(userId, (await context.params).areaId);
    return deleted ? new Response(null, { status: 204 }) : Response.json({ error: "That life area was not found." }, { status: 404 });
  } catch (error) { return lifeErrorResponse(error, "life-areas", "We couldn't remove that area. Please try again."); }
}
