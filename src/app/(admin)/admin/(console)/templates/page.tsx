import Link from "next/link";
import { requireAdminPage } from "@/lib/admin/admin-context";
import { TEMPLATE_PERMISSIONS } from "@/lib/admin/admin-nav";
import { listTemplates } from "@/lib/admin/templates-service";
import { formatDate } from "@/lib/admin/format";
import { EMAIL_CATEGORIES } from "@/emails/template-copy";
import { PageHeader } from "@/components/admin/ui/page-header";
import { Badge, Card, EmptyState } from "@/components/admin/ui/primitives";
import { LockedScreen } from "@/components/admin/ui/locked";
import { UrlSearch } from "@/components/admin/ui/filters";

export const instant = false;
export const metadata = { title: "Email Templates" };

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

export default async function AdminTemplatesPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const { actor, allowed } = await requireAdminPage({ permission: TEMPLATE_PERMISSIONS, screen: "templates" });
  if (!allowed) return <><PageHeader title="Email Templates" /><LockedScreen title="Email Templates" permissions={TEMPLATE_PERMISSIONS} roleName={actor.roleName} /></>;
  const all = await listTemplates();
  const q = one(params.q)?.trim().toLowerCase() ?? "";
  const category = EMAIL_CATEGORIES.find((item) => item === one(params.category));
  const found = all.filter((row) => !q || `${row.name} ${row.trigger} ${row.category}`.toLowerCase().includes(q));
  const rows = found.filter((row) => !category || row.category === category);
  const href = (value?: string) => { const query = new URLSearchParams({ ...(q ? { q } : {}), ...(value ? { category: value } : {}) }); return query.size ? `/admin/templates?${query}` : "/admin/templates"; };
  return <>
    <PageHeader title="Email Templates" description={`The words of every email LifestyleOS sends. ${all.filter((row) => row.live).length} are in use; the rest are written and wait for the feature that sends them.`} />
    <div className="adm-row" style={{ gap: 10 }}>
      <UrlSearch label="Search emails" placeholder="Name or when it is sent" />
      <nav className="adm-row" style={{ gap: 6 }} aria-label="Category">
        {[undefined, ...EMAIL_CATEGORIES].map((item) => <Link key={item ?? "all"} href={href(item)} scroll={false} className="adm-chip" aria-current={item === category ? "true" : undefined}>{item ?? "All"} <span className="adm-num">{item ? found.filter((row) => row.category === item).length : found.length}</span></Link>)}
      </nav>
    </div>
    {rows.length === 0 ? <Card><EmptyState title="No email matches">Try another word, or All.</EmptyState></Card> : <ul className="adm-grid adm-grid-3" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {rows.map((row) => <li key={row.key}><Link href={`/admin/templates/${row.key}`} className="adm-card adm-tile">
        <span className="adm-between"><strong>{row.name}</strong>{row.live ? <Badge tone="ok" dot>In use</Badge> : <Badge>Not sent yet</Badge>}</span>
        <span className="adm-muted">{row.trigger}</span>
        <span className="adm-row adm-tile-foot"><Badge>{row.category}</Badge>{row.draftAt && <Badge tone="warn">Draft</Badge>}<span className="adm-muted">{row.version ? `Version ${row.version}, ${formatDate(row.publishedAt)}` : "Built-in words"}</span></span>
      </Link></li>)}
    </ul>}
  </>;
}
