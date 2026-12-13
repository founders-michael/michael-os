import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { createKnowledge, listKnowledge } from "@/lib/knowledge-service";
import { knowledgeCreateSchema, knowledgeListQuerySchema } from "@/lib/knowledge-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";
import { withIdempotency } from "@/lib/idempotency";

export const instant = false;

/** The caller's knowledge entries, a page at a time: search, kind, tag and link filters, pinned first. */
export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your knowledge hub." }, { status: 401 });
  const query = knowledgeListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return invalidRequest("Check the search and filters and try again.", query.error.flatten().fieldErrors);
  try { return privateJson(await listKnowledge(userId, query.data)); }
  catch (error) { return lifeErrorResponse(error, "knowledge", "We couldn't load your knowledge hub. Please try again."); }
}

/** Saves a new entry written by the user (source USER_INPUT), with links to their own records only. */
export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to save an entry." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the entry as valid JSON.");
  const parsed = knowledgeCreateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the entry and try again.", parsed.error.flatten().fieldErrors);
  return withIdempotency(request, userId, "POST /api/knowledge", json.body, async () => {
    try { return privateJson({ entry: await createKnowledge(userId, parsed.data) }, { status: 201 }); }
    catch (error) { return lifeErrorResponse(error, "knowledge", "We couldn't save that entry. Please try again."); }
  });
}
