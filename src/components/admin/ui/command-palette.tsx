"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { CornerDownLeft, Lock, Search, User } from "lucide-react";
import { adminNavItems, canOpen } from "@/lib/admin/admin-nav";
import { NAV_ICONS } from "@/components/admin/ui/nav-icons";

type Entry = { id: string; group: string; label: string; hint: string; href: string; icon: React.ReactNode };
type UserHit = { id: string; name: string; email: string };

/**
 * ⌘K: jump to any screen, or (with users.read) find a user by name or email.
 * A combobox over a listbox: arrows move, Enter opens, Escape closes.
 * User search runs on the server, which checks users.read again.
 */
export function CommandPalette({ open, onOpenChange, permissions }: { open: boolean; onOpenChange: (open: boolean) => void; permissions: readonly string[] }) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="adm-overlay adm-layer" />
      <Dialog.Content className="adm-palette adm-layer" aria-label="Command palette">
        <Dialog.Title className="adm-sr">Search the console</Dialog.Title>
        <Dialog.Description className="adm-sr">Type to filter screens{permissions.includes("users.read") ? " and users" : ""}. Use the arrow keys and Enter.</Dialog.Description>
        <PaletteBody permissions={permissions} close={() => onOpenChange(false)} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function PaletteBody({ permissions, close }: { permissions: readonly string[]; close: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [users, setUsers] = useState<UserHit[]>([]);
  const listId = useId();
  const canSearchUsers = permissions.includes("users.read");

  useEffect(() => {
    const term = query.trim();
    if (!canSearchUsers || term.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/admin/users?q=${encodeURIComponent(term)}&limit=5`, { signal: controller.signal });
        if (!response.ok) return;
        const payload = await response.json() as { rows?: Array<{ id: string; name: string; email: string }> };
        setUsers((payload.rows ?? []).map((row) => ({ id: row.id, name: row.name, email: row.email })));
      } catch { /* aborted or offline: the screen results still work */ }
    }, 200);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, canSearchUsers]);

  const entries = useMemo<Entry[]>(() => {
    const term = query.trim().toLowerCase();
    const screens = adminNavItems().filter((item) => !term || `${item.label} ${item.description}`.toLowerCase().includes(term)).map((item) => {
      const Icon = NAV_ICONS[item.icon];
      const locked = !canOpen(item, permissions);
      return { id: `screen:${item.href}`, group: "Screens", label: item.label, hint: locked ? "Locked" : item.description, href: item.href, icon: locked ? <Lock aria-hidden="true" /> : <Icon aria-hidden="true" /> };
    });
    const people = term.length >= 2 ? users.map((user) => ({ id: `user:${user.id}`, group: "Users", label: user.name, hint: user.email, href: `/admin/users/${user.id}`, icon: <User aria-hidden="true" /> })) : [];
    return [...screens, ...people];
  }, [query, users, permissions]);

  const selected = Math.min(cursor, Math.max(0, entries.length - 1));
  const go = (entry: Entry | undefined) => { if (!entry) return; close(); router.push(entry.href); };

  return <>
    <div className="adm-palette-input">
      <Search aria-hidden="true" />
      <input role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-label="Search screens and users"
        aria-activedescendant={entries[selected] ? `${listId}-${selected}` : undefined}
        placeholder={canSearchUsers ? "Search screens, or a user's name or email…" : "Search screens…"} value={query} autoFocus
        onChange={(event) => { setQuery(event.target.value); setCursor(0); if (event.target.value.trim().length < 2) setUsers([]); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); setCursor((value) => Math.min(entries.length - 1, value + 1)); }
          if (event.key === "ArrowUp") { event.preventDefault(); setCursor((value) => Math.max(0, value - 1)); }
          if (event.key === "Enter") { event.preventDefault(); go(entries[selected]); }
        }} />
      <kbd className="adm-kbd">Esc</kbd>
    </div>
    <ul className="adm-palette-list" id={listId} role="listbox" aria-label="Results">
      {entries.length === 0 && <li className="adm-muted" style={{ padding: 16, fontSize: 13 }} role="presentation">No matches.</li>}
      {entries.map((entry, index) => <li key={entry.id} role="presentation">
        {(index === 0 || entries[index - 1]!.group !== entry.group) && <div className="adm-palette-group" role="presentation">{entry.group}</div>}
        <div id={`${listId}-${index}`} role="option" aria-selected={index === selected} className="adm-palette-item" onMouseMove={() => setCursor(index)} onClick={() => go(entry)}>
          {entry.icon}<span>{entry.label}</span><span>{index === selected ? <CornerDownLeft size={13} aria-hidden="true" /> : entry.hint}</span>
        </div>
      </li>)}
    </ul>
  </>;
}
