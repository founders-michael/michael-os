import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { deleteKnowledge, getKnowledge, updateKnowledge } from "@/lib/knowledge-service";
import { knowledgeUpdateSchema } from "@/lib/knowledge-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ entryId: string }> };

/** One of the caller's entries in full. Another user's entry is "not found", never "forbidden". */
export async function GET(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see this entry." }, { status: 401 });
  try { return privateJson({ entry: await getKnowledge(userId, (await context.params).entryId) }); }
  catch (error) { return lifeErrorResponse(error, "knowledge", "We couldn't load that entry. Please try again."); }
}

export async function PATCH(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to edit this entry." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the changes as valid JSON.");
  const parsed = knowledgeUpdateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the entry and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson({ entry: await updateKnowledge(userId, (await context.params).entryId, parsed.data) }); }
  catch (error) { return lifeErrorResponse(error, "knowledge", "We couldn't save those changes. Please try again."); }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to delete this entry." }, { status: 401 });
  try { return privateJson(await deleteKnowledge(userId, (await context.params).entryId)); }
  catch (error) { return lifeErrorResponse(error, "knowledge", "We couldn't delete that entry. Please try again."); }
}
