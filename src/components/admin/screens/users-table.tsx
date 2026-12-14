"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Ban, Download } from "lucide-react";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { Avatar, Badge } from "@/components/admin/ui/primitives";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Guarded } from "@/components/admin/ui/locked";
import { UrlSearch, UrlSelect } from "@/components/admin/ui/filters";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { formatDate, formatRelative, initials } from "@/lib/admin/format";
import type { AdminUserRow } from "@/lib/admin/users-service";

const STATUS_TONE = { active: "ok", suspended: "bad", unverified: "warn" } as const;
const PROVIDER_LABEL: Record<string, string> = { credential: "Password", google: "Google", github: "GitHub" };

/** `now` is the server's clock, so a relative time reads the same in the server's HTML and after hydration. */
export function UsersTable({ rows, pagination, sort, canSuspend, canExport, now }: {
  rows: AdminUserRow[]; pagination: DataTablePagination; sort: { sort: string; dir: "asc" | "desc" }; canSuspend: boolean; canExport: boolean; now: string;
}) {
  const params = useSearchParams();
  const [pending, setPending] = useState<AdminUserRow[] | null>(null);
  const { run } = useAdminAction();

  const columns = useMemo<ColumnDef<AdminUserRow, unknown>[]>(() => [
    {
      id: "user", header: "User", meta: { sortKey: "name" },
      cell: ({ row }) => <Link href={`/admin/users/${row.original.id}`} className="adm-row" style={{ gap: 10, flexWrap: "nowrap" }}>
        <Avatar text={initials(row.original.name, row.original.email)} />
        <span className="adm-cell-main"><strong>{row.original.name || "—"}</strong><span>{row.original.email}</span></span>
      </Link>,
    },
    { id: "status", header: "Status", cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]} dot>{row.original.status}</Badge> },
    { id: "signIn", header: "Sign-in", meta: { hideSm: true }, cell: ({ row }) => <span className="adm-muted">{row.original.signInMethods.map((method) => PROVIDER_LABEL[method] ?? method).join(", ") || "—"}</span> },
    { id: "onboarded", header: "Onboarding", meta: { hideSm: true }, cell: ({ row }) => row.original.onboarded ? <Badge tone="ok">done</Badge> : <Badge>pending</Badge> },
    { id: "joined", header: "Joined", meta: { sortKey: "joined" }, cell: ({ row }) => <span className="adm-num">{formatDate(row.original.joinedAt)}</span> },
    { id: "lastActive", header: "Last active", meta: { hideSm: true }, cell: ({ row }) => <span className="adm-muted adm-nowrap">{row.original.lastActiveAt ? formatRelative(row.original.lastActiveAt, new Date(now)) : "never"}</span> },
    { id: "role", header: "Admin", meta: { hideSm: true }, cell: ({ row }) => row.original.adminRole ? <Badge tone="brand">{row.original.adminRole}</Badge> : null },
  ], [now]);

  const exportHref = `/api/admin/users/export?${new URLSearchParams([...params.entries()].filter(([key]) => ["q", "status", "onboarding"].includes(key))).toString()}`;

  return <>
    <DataTable label="Users" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination} urlSort={sort}
      selectable={canSuspend} canSelect={(row) => row.status !== "suspended" && !row.adminRole}
      bulkActions={(selected, clear) => <button type="button" className="adm-btn adm-btn-sm adm-btn-danger" onClick={() => { setPending(selected); clear(); }}><Ban aria-hidden="true" />Suspend {selected.length}</button>}
      toolbar={<>
        <UrlSearch label="Search by name, email or id" />
        <UrlSelect param="onboarding" label="Onboarding" options={[{ value: "done", label: "Finished" }, { value: "pending", label: "Not finished" }]} />
        <span style={{ marginLeft: "auto" }} />
        <Guarded allowed={canExport} permission="users.export" label="Export CSV">
          <a className="adm-btn" href={exportHref} download><Download aria-hidden="true" />Export CSV</a>
        </Guarded>
      </>}
      empty={{ title: "No accounts match", body: "Clear the search or choose another tab." }} />
    <ConfirmDialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }} tone="danger"
      title={pending && pending.length > 1 ? `Suspend ${pending.length} accounts` : "Suspend this account"}
      description="Suspended accounts are signed out everywhere and cannot sign in until restored. Their data is kept."
      consequences={pending ? [`${pending.length} ${pending.length === 1 ? "account" : "accounts"}: ${pending.slice(0, 3).map((user) => user.email).join(", ")}${pending.length > 3 ? ` and ${pending.length - 3} more` : ""}`, "Every session (web and app) ends now", "Each suspension is recorded in the audit log"] : []}
      phrase={pending ? (pending.length > 1 ? confirmPhrases.bulkSuspend(pending.length) : confirmPhrases.suspend()) : undefined}
      confirmLabel="Suspend"
      onConfirm={async ({ reason, confirmation }) => {
        if (!pending) return null;
        const result = await run<{ suspended: number }>("/api/admin/users/suspend", { body: { userIds: pending.map((user) => user.id), reason, confirmation }, success: `Suspended ${pending.length === 1 ? "the account" : `${pending.length} accounts`}.` });
        return result.ok ? null : result.error;
      }} />
  </>;
}
