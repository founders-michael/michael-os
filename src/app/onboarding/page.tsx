import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Onboarding from "@/components/onboarding";
import { auth } from "@/lib/auth";
import { getProfileForUser } from "@/lib/profile-service";
import { defaultProfileFormData, type ProfileFormData } from "@/lib/profile-validation";
import { getProductConfig } from "@/lib/product-config";
import { routineDefaults } from "@/lib/product-config-model";
import { effectiveTimeZone } from "@/lib/time-zone";
import { hasProductPermission } from "@/lib/product-authorization";
import { privatePageMetadata } from "@/lib/page-metadata";

export const metadata = privatePageMetadata("Set up your account");

export const instant = false;

export default async function OnboardingPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");

  const profile = await getProfileForUser(session.user.id);
  if (profile?.onboardingCompleted) redirect("/");

  const data = profile ? {
    preferredName: profile.preferredName,
    timeZone: effectiveTimeZone(profile.timeZone),
    locationLabel: profile.locationLabel,
    wakeUpTime: profile.wakeUpTime,
    bedtime: profile.bedtime,
    workStartTime: profile.workStartTime,
    workEndTime: profile.workEndTime,
    workDays: profile.workDays as ProfileFormData["workDays"],
    priorities: profile.priorities,
    focusSessionMinutes: profile.focusSessionMinutes,
    breakDurationMinutes: profile.breakDurationMinutes,
    planningStyle: profile.planningStyle,
  } : defaultProfileFormData(session.user.name, routineDefaults(await getProductConfig()));

  return <Onboarding initialData={data} initialStep={profile?.onboardingStep ?? 0} />;
}
