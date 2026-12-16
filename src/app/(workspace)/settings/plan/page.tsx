import PlanSettings from "@/components/settings/plan-settings";
import { getMyBilling } from "@/lib/billing-service";
import { privatePageMetadata } from "@/lib/page-metadata";
import { requireSettingsUser } from "@/lib/settings-access";
import { effectiveTimeZone } from "@/lib/time-zone";

export const metadata = privatePageMetadata("Plan & billing");

export const instant = false;

export default async function PlanSettingsPage() {
  const { userId, profile } = await requireSettingsUser();
  return <PlanSettings initial={await getMyBilling(userId)} timeZone={effectiveTimeZone(profile.timeZone)} />;
}
