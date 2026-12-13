import { notFound, redirect } from "next/navigation";
import ProjectDetail from "@/components/life/project-detail";
import { localDateAt } from "@/lib/calendar-date";
import { listGoals } from "@/lib/goal-service";
import { listLifeAreas } from "@/lib/life-area-service";
import { getProject, listUnassignedOpenTasks } from "@/lib/life-project-service";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const today = localDateAt(effectiveTimeZone(profile.timeZone));
  // Scoped by the session's user: another user's project id is simply not found.
  const [project, areas, { goals }, unassigned] = await Promise.all([
    getProject(session.user.id, (await params).projectId, today),
    listLifeAreas(session.user.id),
    listGoals(session.user.id, { status: "ACTIVE", sort: "targetDate", limit: 200 }),
    listUnassignedOpenTasks(session.user.id),
  ]);
  if (!project) notFound();
  return <ProjectDetail project={project} areas={areas} goals={goals.map(({ id, title }) => ({ id, title }))} unassignedTasks={unassigned} />;
}
