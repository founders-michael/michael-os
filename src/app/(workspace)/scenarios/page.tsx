import { redirect } from "next/navigation";
import WhatIfSimulator from "@/components/life/what-if-simulator";
import { weekStartOf } from "@/lib/allocation-model";
import { localDateAt } from "@/lib/calendar-date";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;

/** The What-if Life Simulator. Nothing is read or computed on load: the user asks first. */
export default async function ScenariosPage() {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  return <WhatIfSimulator thisWeek={weekStartOf(localDateAt(effectiveTimeZone(profile.timeZone)))} />;
}
