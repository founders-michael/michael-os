import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { deleteMilestone, updateMilestone } from "@/lib/milestone-service";
import { milestoneUpdateSchema } from "@/lib/goal-validation";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ projectId: string; milestoneId: string }> };
const NOT_FOUND = () => Response.json({ error: "That milestone was not found." }, { status: 404 });

export async function PATCH(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change a milestone." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the change as valid JSON.");
  const parsed = milestoneUpdateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the milestone details and try again.", parsed.error.flatten().fieldErrors);
  try {
    const { projectId, milestoneId } = await context.params;
    const milestone = await updateMilestone(userId, { kind: "project", projectId }, milestoneId, parsed.data);
    return milestone ? privateJson({ milestone }) : NOT_FOUND();
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't change that milestone. Please try again."); }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to remove a milestone." }, { status: 401 });
  try {
    const { projectId, milestoneId } = await context.params;
    return (await deleteMilestone(userId, { kind: "project", projectId }, milestoneId)) ? new Response(null, { status: 204 }) : NOT_FOUND();
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't remove that milestone. Please try again."); }
}
