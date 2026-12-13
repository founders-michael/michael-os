import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { createMilestone } from "@/lib/milestone-service";
import { milestoneCreateSchema } from "@/lib/goal-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to add a milestone." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the milestone as valid JSON.");
  const parsed = milestoneCreateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the milestone details and try again.", parsed.error.flatten().fieldErrors);
  try {
    const milestone = await createMilestone(userId, { kind: "project", projectId: (await context.params).projectId }, parsed.data);
    return milestone ? privateJson({ milestone }, { status: 201 }) : Response.json({ error: "That project was not found." }, { status: 404 });
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't add that milestone. Please try again."); }
}
