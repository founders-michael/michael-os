import { redirect } from "next/navigation";
import FocusMode from "@/components/life/focus-mode";
import { getCurrentFocus, getFocusHistory } from "@/lib/focus-service";
import { listTasks } from "@/lib/task-service";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Focus Mode. `?taskId=` preselects one of the caller's open tasks. No model is called on load. */
export default async function FocusPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const userId = session.user.id;
  const timeZone = effectiveTimeZone(profile.timeZone);
  const raw = await searchParams;
  const [current, history, { tasks }] = await Promise.all([
    getCurrentFocus(userId),
    getFocusHistory(userId, { page: 1, limit: 10 }, timeZone),
    listTasks(userId, timeZone, { view: "pending", sort: "dueDate", page: 1, limit: 100 }),
  ]);
  return <FocusMode
    initialCurrent={current.current} serverNow={current.serverNow}
    tasks={tasks.map(({ id, title }) => ({ id, title }))}
    defaults={{ focusMinutes: profile.focusSessionMinutes, breakMinutes: profile.breakDurationMinutes }}
    preselectTaskId={typeof raw.taskId === "string" ? raw.taskId : null}
    initialHistory={history}
  />;
}
