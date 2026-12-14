"use client";

import { useMemo } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { AreaTrend, BarSeries, LineTrend } from "@/components/admin/ui/charts";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { UrlSelect } from "@/components/admin/ui/filters";
import { Avatar, Badge } from "@/components/admin/ui/primitives";
import { formatDate, formatPercent, formatRelative, initials } from "@/lib/admin/format";
import type { InactiveAccountRow } from "@/lib/admin/engagement-sql";

export function ActivityChart({ series, summary }: { series: Array<{ label: string; active: number; registrations: number; sessions: number }>; summary: string }) {
  return <AreaTrend data={series} xKey="label" summary={summary} height={260} series={[{ key: "active", label: "Active accounts" }, { key: "sessions", label: "Sign-ins" }, { key: "registrations", label: "Sign-ups" }]} />;
}

export function RetentionChart({ curve }: { curve: Array<{ week: number; value: number | null }> }) {
  return <LineTrend data={curve.map((point) => ({ label: `Week ${point.week}`, rate: point.value }))} xKey="label" series={[{ key: "rate", label: "Still active" }]} height={220} format={(value) => formatPercent(value, 0)}
    summary={`Share of new accounts still active by week: ${curve.map((point) => `week ${point.week}, ${point.value === null ? "not measured" : formatPercent(point.value, 0)}`).join("; ")}.`} />;
}

export function TaskChart({ series, summary }: { series: Array<{ label: string; created: number; completed: number }>; summary: string }) {
  return <AreaTrend data={series} xKey="label" summary={summary} height={220} series={[{ key: "completed", label: "Completed" }, { key: "created", label: "Created" }]} />;
}

export function HabitWeekdayChart({ rows }: { rows: Array<{ label: string; value: number }> }) {
  return <BarSeries data={rows} xKey="label" series={[{ key: "value", label: "Check-ins" }]} height={220} summary={`Habit check-ins by weekday: ${rows.map((row) => `${row.label} ${row.value}`).join(", ")}.`} />;
}

/** `now` is the server's clock, so a relative time reads the same before and after hydration. */
export function InactiveTable({ rows, pagination, now }: { rows: InactiveAccountRow[]; pagination: DataTablePagination; now: string }) {
  const columns = useMemo<ColumnDef<InactiveAccountRow, unknown>[]>(() => [
    {
      id: "user", header: "Account", enableSorting: false,
      cell: ({ row }) => <Link href={`/admin/users/${row.original.id}`} className="adm-row" style={{ gap: 10, flexWrap: "nowrap" }}>
        <Avatar text={initials(row.original.name, row.original.email)} />
        <span className="adm-cell-main"><strong>{row.original.name || "—"}</strong><span>{row.original.email}</span></span>
      </Link>,
    },
    { id: "last", header: "Last seen", enableSorting: false, cell: ({ row }) => <span className="adm-nowrap">{row.original.lastSeenAt ? formatRelative(row.original.lastSeenAt, new Date(now)) : "No session left"}</span> },
    { id: "setup", header: "Setup", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => row.original.onboarded ? <Badge tone="ok">finished</Badge> : <Badge>not finished</Badge> },
    { id: "joined", header: "Joined", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => <span className="adm-num">{formatDate(row.original.joinedAt)}</span> },
  ], [now]);
  return <DataTable label="Inactive accounts" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
    toolbar={<UrlSelect param="days" label="No activity for" allLabel="30 days" options={[{ value: "60", label: "60 days" }, { value: "90", label: "90 days" }]} />}
    empty={{ title: "Nobody is inactive", body: "Every account older than this window has done something in it." }} />;
}
