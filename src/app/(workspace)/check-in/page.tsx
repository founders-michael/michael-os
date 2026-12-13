import { redirect } from "next/navigation";
import CheckInView from "@/components/life/check-in-view";
import { getCheckIn, getCheckInSettings } from "@/lib/check-in-service";
import { localDateAt } from "@/lib/calendar-date";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";
import { effectiveTimeZone } from "@/lib/time-zone";

export const instant = false;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** A check-in (`?period=daily|weekly&date=`), computed now from saved data; no model is called. */
export default async function CheckInPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  const today = localDateAt(effectiveTimeZone(profile.timeZone));
  const raw = await searchParams;
  const period = raw.period === "weekly" ? "weekly" : "daily";
  const requested = typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) && raw.date <= today ? raw.date : today;
  const [checkIn, settings] = await Promise.all([getCheckIn(session.user.id, period, requested), getCheckInSettings(session.user.id)]);
  return <CheckInView checkIn={checkIn} today={today} initialSettings={settings} />;
}
