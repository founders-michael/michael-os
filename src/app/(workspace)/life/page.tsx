import { redirect } from "next/navigation";
import LifeOverview from "@/components/life/life-overview";
import { getLifeOverview } from "@/lib/life-overview-service";
import { hasProductPermission } from "@/lib/product-authorization";
import { getRequestProfile, getRequestSession } from "@/lib/request-user-context";

export const instant = false;

export default async function LifePage() {
  const session = await getRequestSession();
  if (!session) redirect("/login");
  if (!(await hasProductPermission(session.user.id, "LIFESTYLE_OS_ACCESS"))) redirect("/products?access=denied");
  const profile = await getRequestProfile(session.user.id);
  if (!profile?.onboardingCompleted) redirect("/onboarding");
  return <LifeOverview overview={await getLifeOverview(session.user.id)} />;
}
