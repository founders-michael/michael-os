import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { deleteProject, getProject, updateProject } from "@/lib/life-project-service";
import { invalidRequest, lifeErrorResponse, readJson, userClock } from "@/lib/life-api";
import { projectUpdateSchema } from "@/lib/life-validation";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
type RouteContext = { params: Promise<{ projectId: string }> };
const NOT_FOUND = () => Response.json({ error: "That project was not found." }, { status: 404 });

export async function GET(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see this project." }, { status: 401 });
  try {
    const { today } = await userClock(userId);
    const project = await getProject(userId, (await context.params).projectId, today);
    return project ? privateJson({ project }) : NOT_FOUND();
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't load that project. Please try again."); }
}

export async function PATCH(request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change this project." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the change as valid JSON.");
  const parsed = projectUpdateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the project details and try again.", parsed.error.flatten().fieldErrors);
  try {
    const { today } = await userClock(userId);
    const project = await updateProject(userId, (await context.params).projectId, parsed.data, today);
    return project ? privateJson({ project }) : NOT_FOUND();
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't change that project. Please try again."); }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to delete this project." }, { status: 401 });
  try {
    return (await deleteProject(userId, (await context.params).projectId)) ? new Response(null, { status: 204 }) : NOT_FOUND();
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't delete that project. Please try again."); }
}
