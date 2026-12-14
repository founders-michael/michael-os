import { EngagementScreen } from "@/components/admin/screens/engagement-screen";

export const instant = false;
export const metadata = { title: "User Engagement" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <EngagementScreen params={await searchParams} variant="engagement" />;
}
