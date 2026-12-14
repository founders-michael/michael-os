import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { screenReady } from "@/lib/admin/admin-nav";

export function PageHeader({ title, description, actions, crumbs }: {
  title: string; description?: ReactNode; actions?: ReactNode; crumbs?: ReadonlyArray<{ href: string; label: string }>;
}) {
  return <header className="adm-page-head">
    <div>
      {crumbs && crumbs.length > 0 && <nav aria-label="Breadcrumb" className="adm-crumbs">
        {crumbs.map((crumb) => <span key={crumb.href} className="adm-row" style={{ gap: 6 }}><Link href={crumb.href}>{crumb.label}</Link><ChevronRight size={13} aria-hidden="true" /></span>)}
      </nav>}
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {actions && <div className="adm-page-actions">{actions}</div>}
  </header>;
}

/** A small button to another admin screen; nothing while that screen is not built, so no button leads to a 404. */
export function ScreenLink({ href, children }: { href: string; children: ReactNode }) {
  return screenReady(href) ? <Link className="adm-btn adm-btn-sm" href={href}>{children}</Link> : null;
}

export type TabSpec = { key: string; label: string; count?: number };

/**
 * Tabs as links, so the selected tab is in the URL (`?tab=`) and survives a
 * reload or a shared link. Other query parameters (the date range, filters
 * that apply to every tab) are kept; page numbers are not.
 */
export function Tabs({ tabs, active, basePath, params = {}, label }: {
  tabs: readonly TabSpec[]; active: string; basePath: string; params?: Record<string, string | undefined>; label: string;
}) {
  return <nav className="adm-tabs" aria-label={label}>
    {tabs.map((tab, index) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) if (value && key !== "tab" && key !== "page") query.set(key, value);
      if (index > 0) query.set("tab", tab.key);
      const href = query.size ? `${basePath}?${query.toString()}` : basePath;
      return <Link key={tab.key} href={href} scroll={false} className="adm-tab" aria-current={tab.key === active ? "page" : undefined}>
        {tab.label}{tab.count !== undefined && <span className="adm-tab-count adm-num">{tab.count.toLocaleString("en-IN")}</span>}
      </Link>;
    })}
  </nav>;
}

/** The tab a page should render: the URL's, when it names one of the page's tabs, else the first. */
export function activeTab<T extends readonly TabSpec[]>(tabs: T, value: string | string[] | undefined): T[number]["key"] {
  const key = Array.isArray(value) ? value[0] : value;
  return tabs.find((tab) => tab.key === key)?.key ?? tabs[0]!.key;
}
