import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { createProject, listProjects } from "@/lib/life-project-service";
import { invalidRequest, lifeErrorResponse, readJson, userClock } from "@/lib/life-api";
import { projectCreateSchema, projectListQuerySchema } from "@/lib/life-validation";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your projects." }, { status: 401 });
  const query = projectListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return invalidRequest("Check the project filters and try again.", query.error.flatten().fieldErrors);
  try {
    const { today } = await userClock(userId);
    return privateJson(await listProjects(userId, query.data, today));
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't load your projects. Please try again."); }
}

export async function POST(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to create a project." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the project as valid JSON.");
  const parsed = projectCreateSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the project details and try again.", parsed.error.flatten().fieldErrors);
  try {
    const { today } = await userClock(userId);
    return privateJson({ project: await createProject(userId, parsed.data, today) }, { status: 201 });
  } catch (error) { return lifeErrorResponse(error, "projects", "We couldn't create that project. Please try again."); }
}
