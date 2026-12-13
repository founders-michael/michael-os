import { redirect } from "next/navigation";
import PlanHorizons from "@/components/life/plan-horizons";
import { monthStartOf, weekStartOf } from "@/lib/allocation-model";
import { getMonthPlan, getWeekPlan } from "@/lib/allocation-service";
import { localDateAt, shiftLocalDate } from "@/lib/calendar-date";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;

/** The next three months and four weeks, from today on the user's clock. */
function horizons(today: string) {
  const months = [0, 1, 2].map((offset) => {
    const [year, month] = monthStartOf(today).split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1 + offset, 1));
    return date.toISOString().slice(0, 7);
  });
  const weeks = [0, 1, 2, 3].map((offset) => shiftLocalDate(weekStartOf(today), offset * 7));
  return { months, weeks };
}

export default async function PlanPage() {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const { months, weeks } = horizons(localDateAt(effectiveTimeZone(profile.timeZone)));
  const [month, week] = await Promise.all([getMonthPlan(session.user.id, months[0]), getWeekPlan(session.user.id, weeks[0])]);
  return <PlanHorizons initialMonth={month} initialWeek={week} months={months} weeks={weeks} />;
}
