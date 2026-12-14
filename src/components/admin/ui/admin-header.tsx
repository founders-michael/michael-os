"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DropdownMenu, Popover } from "radix-ui";
import { Bell, CalendarRange, ChevronDown, LogOut, Menu, Moon, Search, ShieldCheck, Sun, UserCog, ArrowLeftRight } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { applyTheme, saveTheme } from "@/lib/theme";
import { RANGE_PRESETS, resolveDateRange } from "@/lib/admin/date-range";
import { formatRelative, initials } from "@/lib/admin/format";
import { useAdminTheme } from "@/components/admin/ui/charts";
import { CommandPalette } from "@/components/admin/ui/command-palette";
import type { ShellActor } from "@/components/admin/ui/admin-shell";

export type AdminInboxItem = { id: string; title: string; detail: string; href: string; tone: "warn" | "bad" | "info" | "brand"; at: string };
export type AdminInbox = { total: number; items: AdminInboxItem[] };

export function AdminHeader({ actor, inbox, onOpenNav, navOpen }: { actor: ShellActor; inbox: AdminInbox; onOpenNav: () => void; navOpen: boolean }) {
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return <header className="adm-header">
    <button type="button" className="adm-btn adm-btn-ghost adm-btn-icon adm-menu-btn" onClick={onOpenNav} aria-label="Open navigation" aria-controls="adm-sidebar" aria-expanded={navOpen}>
      <Menu aria-hidden="true" />
    </button>
    <button type="button" className="adm-search-btn" onClick={() => setPaletteOpen(true)} aria-label="Search the console (Command K)" aria-haspopup="dialog">
      <Search size={15} aria-hidden="true" /><span>Search users, screens, actions…</span><kbd className="adm-kbd">⌘K</kbd>
    </button>
    <div className="adm-header-spacer" />
    <DateRangePicker />
    <NotificationCentre inbox={inbox} />
    <ThemeButton />
    <ProfileMenu actor={actor} />
    <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} permissions={actor.permissions} />
  </header>;
}

function DateRangePicker() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const range = resolveDateRange({ range: params.get("range") ?? undefined, from: params.get("from") ?? undefined, to: params.get("to") ?? undefined });
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");
  const fromId = useId();
  const toId = useId();

  const apply = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const key of ["range", "from", "to", "page"]) next.delete(key);
    for (const [key, value] of Object.entries(changes)) if (value) next.set(key, value);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    setOpen(false);
  };

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>
      <button type="button" className="adm-btn" aria-label={`Date range: ${range.label}`}>
        <CalendarRange aria-hidden="true" /><span className="adm-hide-sm">{range.label}</span><ChevronDown aria-hidden="true" />
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="adm-popover adm-layer" align="end" sideOffset={6} style={{ width: 280 }}>
        <div className="adm-menu-label">Range (IST)</div>
        {RANGE_PRESETS.map((preset) => <button key={preset.key} type="button" className="adm-menu-item" aria-pressed={range.key === preset.key} onClick={() => apply({ range: preset.key === "30d" ? null : preset.key })}>
          {preset.label}{range.key === preset.key && <span className="adm-muted" style={{ marginLeft: "auto" }}>Current</span>}
        </button>)}
        <div className="adm-menu-sep" />
        <form style={{ display: "grid", gap: 8, padding: 6 }} onSubmit={(event) => { event.preventDefault(); if (from && to && from <= to) apply({ from, to }); }}>
          <div className="adm-field"><label htmlFor={fromId}>From</label><input id={fromId} type="date" className="adm-input" value={from} onChange={(event) => setFrom(event.target.value)} /></div>
          <div className="adm-field"><label htmlFor={toId}>To</label><input id={toId} type="date" className="adm-input" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></div>
          <button type="submit" className="adm-btn adm-btn-primary" disabled={!from || !to || from > to}>Apply custom range</button>
          <span className="adm-help">At most one year.</span>
        </form>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function NotificationCentre({ inbox }: { inbox: AdminInbox }) {
  return <Popover.Root>
    <Popover.Trigger asChild>
      <button type="button" className="adm-btn adm-btn-ghost adm-btn-icon" aria-label={inbox.total ? `Notifications, ${inbox.total} need attention` : "Notifications, none need attention"} style={{ position: "relative" }}>
        <Bell aria-hidden="true" />
        {inbox.total > 0 && <span aria-hidden="true" style={{ position: "absolute", top: 4, right: 4, minWidth: 16, height: 16, padding: "0 4px", borderRadius: 999, fontSize: 10.5, fontWeight: 700, display: "grid", placeItems: "center", background: "rgb(var(--adm-bad))", color: "rgb(255 255 255)" }}>{inbox.total > 99 ? "99+" : inbox.total}</span>}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="adm-popover adm-layer" align="end" sideOffset={6} style={{ width: 360, padding: 0 }}>
        <div className="adm-between" style={{ padding: "12px 14px", borderBottom: "1px solid rgb(var(--adm-line))" }}>
          <strong style={{ fontSize: 14 }}>Needs attention</strong>
          <span className="adm-muted" style={{ fontSize: 12 }}>{inbox.total} open</span>
        </div>
        {inbox.items.length === 0
          ? <p className="adm-muted" style={{ padding: 16, margin: 0, fontSize: 13 }}>Nothing waiting on you. Approvals, incidents, data requests and urgent tickets appear here.</p>
          : <ul className="adm-list" style={{ maxHeight: 360, overflowY: "auto" }}>
            {inbox.items.map((item) => <li key={item.id}>
              <span className={`adm-dot adm-dot-${item.tone === "bad" ? "bad" : item.tone === "warn" ? "warn" : "ok"}`} aria-hidden="true" />
              <Link href={item.href} className="adm-list-main"><strong style={{ fontWeight: 500 }}>{item.title}</strong><span>{item.detail} · {formatRelative(item.at)}</span></Link>
            </li>)}
          </ul>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function ThemeButton() {
  const theme = useAdminTheme();
  const next = theme === "dark" ? "light" : "dark";
  return <button type="button" className="adm-btn adm-btn-ghost adm-btn-icon" aria-label={`Switch to ${next} theme`} onClick={() => { applyTheme(next); saveTheme(next); }}>
    {theme === "dark" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
  </button>;
}

function ProfileMenu({ actor }: { actor: ShellActor }) {
  const router = useRouter();
  async function signOut() {
    await authClient.signOut();
    router.replace("/lifestyle/login");
    router.refresh();
  }
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <button type="button" className="adm-btn adm-btn-ghost" style={{ paddingLeft: 4 }} aria-label={`Account: ${actor.name}, ${actor.roleName}`}>
        <span className="adm-avatar" aria-hidden="true">{initials(actor.name, actor.email)}</span>
        <span className="adm-hide-sm" style={{ display: "grid", textAlign: "left", lineHeight: 1.15 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{actor.name}</span>
          <span style={{ fontSize: 11.5 }} className="adm-muted">{actor.roleName}</span>
        </span>
        <ChevronDown aria-hidden="true" />
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="adm-popover adm-layer" align="end" sideOffset={6} style={{ width: 260 }}>
        <div style={{ padding: "8px 8px 10px" }}>
          <div style={{ fontWeight: 600 }}>{actor.name}</div>
          <div className="adm-muted" style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>{actor.email}</div>
          <span className="adm-badge adm-badge-brand" style={{ marginTop: 8 }}><ShieldCheck aria-hidden="true" />{actor.roleName}</span>
        </div>
        <DropdownMenu.Separator className="adm-menu-sep" />
        <DropdownMenu.Item asChild className="adm-menu-item"><Link href="/admin/roles?tab=mine"><UserCog aria-hidden="true" />My permissions</Link></DropdownMenu.Item>
        <DropdownMenu.Item asChild className="adm-menu-item"><Link href="/"><ArrowLeftRight aria-hidden="true" />Back to LifestyleOS</Link></DropdownMenu.Item>
        <DropdownMenu.Separator className="adm-menu-sep" />
        <DropdownMenu.Item className="adm-menu-item" onSelect={() => void signOut()}><LogOut aria-hidden="true" />Sign out</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
