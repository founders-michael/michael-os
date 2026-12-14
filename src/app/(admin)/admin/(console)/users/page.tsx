import { requireAdminPage } from "@/lib/admin/admin-context";
import { can } from "@/lib/admin/permissions";
import { listUsers, userListQuerySchema, userStatusCounts } from "@/lib/admin/users-service";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Card } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { UsersTable } from "@/components/admin/screens/users-table";

export const instant = false;
export const metadata = { title: "Users" };

const TABS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "suspended", label: "Suspended" },
  { key: "unverified", label: "Unverified" },
] as const;

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function AdminUsersPage({ searchParams }: PageProps) {
  const { actor, allowed } = await requireAdminPage({ permission: "users.read", screen: "users" });
  if (!allowed) return <><PageHeader title="Users" /><LockedScreen title="Users" permissions={["users.read"]} roleName={actor.roleName} /></>;
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const parsed = userListQuerySchema.safeParse({
    q: one(params.q) || undefined, onboarding: one(params.onboarding) || undefined, sort: one(params.sort) || undefined, dir: one(params.dir) || undefined,
    page: one(params.page) || undefined, status: tab === "all" ? undefined : tab,
  });
  const query = parsed.success ? parsed.data : userListQuerySchema.parse({ status: tab === "all" ? undefined : tab });
  const [list, counts] = await Promise.all([listUsers(query), userStatusCounts()]);
  const keep = Object.fromEntries(["q", "onboarding", "range"].map((key) => [key, one(params[key])]));
  return <>
    <PageHeader title="Users" description="LifestyleOS accounts: identity, access and status. Content (tasks, goals, notes, conversations, memories) is never shown here." />
    <Tabs label="Account status" basePath="/admin/users" active={tab} params={keep}
      tabs={TABS.map((item) => ({ ...item, count: counts[item.key] }))} />
    <Card flush>
      <UsersTable rows={list.rows} pagination={{ page: list.page, limit: list.limit, total: list.total }} sort={{ sort: query.sort === "joined" ? "joined" : query.sort, dir: query.dir }}
        canSuspend={can(actor, "users.suspend")} canExport={can(actor, "users.export")} now={new Date().toISOString()} />
    </Card>
  </>;
}
