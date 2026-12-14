"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Eye, Lock, PanelLeftClose, PanelLeftOpen, TriangleAlert, Wrench } from "lucide-react";
import { NAV_ICONS } from "@/components/admin/ui/nav-icons";
import { ADMIN_NAV, activeNavHref, adminNavItems, canOpen } from "@/lib/admin/admin-nav";
import { AdminHeader, type AdminInbox } from "@/components/admin/ui/admin-header";
import { ScreenLink } from "@/components/admin/ui/page-header";
import { formatRelative } from "@/lib/admin/format";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";


export type ShellActor = { name: string; email: string; roleKey: string; roleName: string; permissions: readonly string[] };
export type ShellBanners = {
  maintenance: boolean;
  michaelPaused: boolean;
  readOnly: boolean;
  impersonation: { id: string; userLabel: string; expiresAt: string } | null;
};

const COLLAPSE_KEY = "adm-sidebar-collapsed";
const collapseListeners = new Set<() => void>();
function readCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
}
function writeCollapsed(value: boolean) {
  try { localStorage.setItem(COLLAPSE_KEY, value ? "1" : "0"); } catch { /* the choice lasts this page only */ }
  collapseListeners.forEach((listener) => listener());
}
function subscribeCollapsed(listener: () => void) {
  collapseListeners.add(listener);
  return () => { collapseListeners.delete(listener); };
}

/**
 * The console frame: navy sidebar, sticky header, banners that cannot be
 * dismissed while their condition holds (maintenance, Michael paused, an open
 * "view as" window), and the page. Everything it shows about access comes from
 * the server; it never decides access itself.
 */
export function AdminShell({ actor, inbox, banners, children }: { actor: ShellActor; inbox: AdminInbox; banners: ShellBanners; children: ReactNode }) {
  const pathname = usePathname();
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const [navOpen, setNavOpen] = useState(false);
  const active = activeNavHref(pathname);
  const items = adminNavItems();

  const closeNav = useCallback(() => setNavOpen(false), []);
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setNavOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  return <div className="adm-shell" data-collapsed={collapsed} data-nav-open={navOpen}>
    <a href="#adm-main" className="adm-skip">Skip to content</a>
    <aside className="adm-sidebar" id="adm-sidebar" aria-label="Admin navigation">
      <div className="adm-brand">
        <span className="adm-brand-mark" aria-hidden="true">M</span>
        <span className="adm-brand-text"><strong>MichaelOS Admin</strong><span>LifestyleOS console</span></span>
      </div>
      <nav className="adm-nav" aria-label="Console sections">
        {ADMIN_NAV.map((group) => {
          const visible = group.items.filter((item) => item.ready);
          if (!visible.length) return null;
          return <div className="adm-nav-group" key={group.label} role="group" aria-labelledby={`adm-nav-${group.label}`}>
            <div className="adm-nav-label" id={`adm-nav-${group.label}`}>{group.label}</div>
            {visible.map((item) => {
              const Icon = NAV_ICONS[item.icon];
              const open = canOpen(item, actor.permissions);
              return <Link key={item.href} href={item.href} className="adm-nav-item" aria-current={active === item.href ? "page" : undefined}
                title={collapsed ? item.label : undefined} onClick={closeNav}>
                <Icon aria-hidden="true" /><span className="adm-nav-text">{item.label}</span>
                {!open && <Lock className="adm-nav-lock" aria-label="locked for your role" />}
              </Link>;
            })}
          </div>;
        })}
      </nav>
      <div className="adm-side-foot">
        <span className="adm-side-foot-text">{items.length} sections · IST</span>
        <button type="button" className="adm-side-btn adm-collapse-btn" onClick={() => writeCollapsed(!collapsed)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-pressed={collapsed}>
          {collapsed ? <PanelLeftOpen size={16} aria-hidden="true" /> : <PanelLeftClose size={16} aria-hidden="true" />}
        </button>
      </div>
    </aside>
    <div className="adm-scrim" onClick={closeNav} aria-hidden="true" />
    <div className="adm-main">
      {banners.impersonation && <ImpersonationBanner session={banners.impersonation} />}
      {banners.maintenance && <div className="adm-banner adm-banner-bad" role="status"><Wrench aria-hidden="true" /><span>Maintenance mode is on. Users see the maintenance page; the console stays available.</span><ScreenLink href="/admin/settings?tab=maintenance">Settings</ScreenLink></div>}
      {banners.michaelPaused && <div className="adm-banner adm-banner-warn" role="status"><TriangleAlert aria-hidden="true" /><span>Michael is paused for every user. Chat says so; everything else keeps working.</span><ScreenLink href="/admin/settings?tab=michael">Settings</ScreenLink></div>}
      {banners.readOnly && <div className="adm-banner adm-banner-warn" role="status"><TriangleAlert aria-hidden="true" /><span>Read-only mode is on. LifestyleOS opens, but every save is refused.</span><ScreenLink href="/admin/settings?tab=maintenance">Settings</ScreenLink></div>}
      <AdminHeader actor={actor} inbox={inbox} onOpenNav={() => setNavOpen(true)} navOpen={navOpen} />
      <main id="adm-main" className="adm-content" tabIndex={-1}>{children}</main>
    </div>
  </div>;
}

function ImpersonationBanner({ session }: { session: NonNullable<ShellBanners["impersonation"]> }) {
  const { run, pending } = useAdminAction();
  const now = useSyncExternalStore(subscribeMinute, () => Math.floor(Date.now() / 30_000), () => 0);
  const expired = now > 0 && new Date(session.expiresAt).getTime() <= now * 30_000;
  return <div className="adm-banner adm-banner-brand" role="status" aria-live="polite">
    <Eye aria-hidden="true" />
    <span>Viewing as <strong>{session.userLabel}</strong> — read-only, private content hidden. {expired ? "This window has expired." : `Ends ${now ? formatRelative(session.expiresAt, new Date(now * 30_000)) : "within 15 minutes"}.`}</span>
    <Link className="adm-btn adm-btn-sm" href={`/admin/users/view-as/${session.id}`}>Open view</Link>
    <button type="button" className="adm-btn adm-btn-sm adm-btn-primary" disabled={pending} onClick={() => void run(`/api/admin/impersonation/${session.id}/end`, { success: "View-as window ended." })}>End now</button>
  </div>;
}

function subscribeMinute(listener: () => void) {
  const timer = setInterval(listener, 30_000);
  return () => clearInterval(timer);
}

