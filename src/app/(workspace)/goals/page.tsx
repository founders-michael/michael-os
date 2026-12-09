import { localDateAt } from "@/lib/calendar-date";
import { effectiveTimeZone } from "@/lib/time-zone";
import { redirect } from "next/navigation";
import GoalManager from "@/components/goal-manager";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { listGoals } from "@/lib/goal-service";
import { listLifeAreas } from "@/lib/life-area-service";
import { hasProductPermission } from "@/lib/product-authorization";

export const instant = false;

export default async function GoalsPage() {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const [{ goals }, areas] = await Promise.all([listGoals(session.user.id, { sort: "recent" }), listLifeAreas(session.user.id)]);
  return <GoalManager initialGoals={goals} today={localDateAt(effectiveTimeZone(profile.timeZone))} areas={areas.map(({ id, name, archived }) => ({ id, name, archived }))} />;
}
