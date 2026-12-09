import { redirect } from "next/navigation";
import ProjectList from "@/components/life/project-list";
import { localDateAt } from "@/lib/calendar-date";
import { listGoals } from "@/lib/goal-service";
import { listLifeAreas } from "@/lib/life-area-service";
import { listProjects } from "@/lib/life-project-service";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;

export default async function ProjectsPage() {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const today = localDateAt(effectiveTimeZone(profile.timeZone));
  const [{ projects }, areas, { goals }] = await Promise.all([
    listProjects(session.user.id, { page: 1, limit: 100 }, today),
    listLifeAreas(session.user.id),
    listGoals(session.user.id, { status: "ACTIVE", sort: "targetDate", limit: 200 }),
  ]);
  return <ProjectList initialProjects={projects} areas={areas} goals={goals.map(({ id, title }) => ({ id, title }))} />;
}
