import { redirect } from "next/navigation";
import CaptureInbox from "@/components/life/capture-inbox";
import { listCaptures } from "@/lib/capture-service";
import { listGoals } from "@/lib/goal-service";
import { listProjects } from "@/lib/life-project-service";
import { localDateAt } from "@/lib/calendar-date";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;

export default async function InboxPage() {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const timeZone = effectiveTimeZone(profile.timeZone);
  const [inbox, { goals }, { projects }] = await Promise.all([
    listCaptures(session.user.id, { view: "inbox", page: 1, limit: 30 }),
    listGoals(session.user.id, { status: "ACTIVE", sort: "targetDate", limit: 200 }),
    listProjects(session.user.id, { page: 1, limit: 100 }, localDateAt(timeZone)),
  ]);
  const openProjects = projects.filter((project) => project.status !== "COMPLETED" && project.status !== "ARCHIVED");
  return <CaptureInbox
    initial={{ captures: inbox.captures, hasMore: inbox.hasMore, counts: inbox.counts }}
    goals={goals.map(({ id, title }) => ({ id, title }))}
    projects={openProjects.map(({ id, name }) => ({ id, title: name }))}
    timeZone={timeZone}
  />;
}
