import { redirect } from "next/navigation";
import KnowledgeHub from "@/components/life/knowledge-hub";
import { listKnowledge } from "@/lib/knowledge-service";
import { knowledgeListQuerySchema } from "@/lib/knowledge-validation";
import { listGoals } from "@/lib/goal-service";
import { listLifeAreas } from "@/lib/life-area-service";
import { listProjects } from "@/lib/life-project-service";
import { listTasks } from "@/lib/task-service";
import { localDateAt } from "@/lib/calendar-date";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * The Knowledge Hub. The first page of entries and the records an entry may be linked to, each read bounded and
 * under the caller's id. `?goalId=` (or projectId, taskId, areaId) opens it filtered to one record's entries.
 */
export default async function KnowledgePage({ searchParams }: { searchParams: SearchParams }) {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const userId = session.user.id;
  const timeZone = effectiveTimeZone(profile.timeZone);
  const raw = await searchParams;
  const one = (key: string) => (typeof raw[key] === "string" ? raw[key] : undefined);
  const parsed = knowledgeListQuerySchema.safeParse({ goalId: one("goalId"), projectId: one("projectId"), taskId: one("taskId"), areaId: one("areaId") });
  const query = parsed.success ? parsed.data : knowledgeListQuerySchema.parse({});

  const [initial, { goals }, { projects }, { tasks }, areas] = await Promise.all([
    listKnowledge(userId, query),
    listGoals(userId, { status: "ACTIVE", sort: "targetDate", limit: 200 }),
    listProjects(userId, { page: 1, limit: 100 }, localDateAt(timeZone)),
    listTasks(userId, timeZone, { view: "pending", sort: "recent", page: 1, limit: 100 }),
    listLifeAreas(userId),
  ]);
  const options = {
    goals: goals.map(({ id, title }) => ({ id, title })),
    projects: projects.filter((project) => project.status !== "ARCHIVED").map(({ id, name }) => ({ id, title: name })),
    tasks: tasks.map(({ id, title }) => ({ id, title })),
    areas: areas.map(({ id, name }) => ({ id, title: name })),
  };
  const linkKey = (["goalId", "projectId", "taskId", "areaId"] as const).find((key) => query[key]);
  const linkLabel = linkKey ? ({ goalId: options.goals, projectId: options.projects, taskId: options.tasks, areaId: options.areas }[linkKey].find(({ id }) => id === query[linkKey])?.title ?? "a linked record") : "";
  return <KnowledgeHub initial={initial} options={options}
    initialFilter={{ q: "", kind: "", tag: "", link: linkKey ? { key: linkKey, id: query[linkKey]!, label: linkLabel } : null }} />;
}
