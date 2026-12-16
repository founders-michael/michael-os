"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  flexRender, getCoreRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type RowSelectionState, type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/admin/ui/primitives";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    /** Right-align (numbers, money). */
    align?: "right";
    /** The server's sort key; when set and the table sorts by URL, the header links to it. */
    sortKey?: string;
    /** Hidden below 768px. */
    hideSm?: boolean;
  }
}

export type DataTablePagination = { page: number; limit: number; total: number };

type Props<TData> = {
  label: string;
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  getRowId: (row: TData) => string;
  /** Server pagination: pager links change `?page=` and keep every other parameter. */
  pagination?: DataTablePagination;
  /** Sort by URL (`?sort=&dir=`) when the server sorts; otherwise columns sort in the browser. */
  urlSort?: { sort?: string; dir?: "asc" | "desc" };
  selectable?: boolean;
  canSelect?: (row: TData) => boolean;
  /** Rendered in the bar that appears when rows are selected. */
  bulkActions?: (selected: TData[], clear: () => void) => ReactNode;
  toolbar?: ReactNode;
  empty?: { title: string; body?: ReactNode };
  dense?: boolean;
};

/**
 * The console's table. One implementation for every list: sortable headers
 * (buttons, announced with aria-sort), server pagination by URL, row
 * selection with a bulk-action bar, and an empty state. TanStack Table, as
 * the rest of the app uses.
 */
export function DataTable<TData>({ label, columns, data, getRowId, pagination, urlSort, selectable = false, canSelect, bulkActions, toolbar, empty, dense = false }: Props<TData>) {
  const pathname = usePathname();
  const params = useSearchParams();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selection, setSelection] = useState<RowSelectionState>({});

  const allColumns = useMemo<ColumnDef<TData, unknown>[]>(() => {
    if (!selectable) return columns;
    return [{
      id: "__select",
      enableSorting: false,
      header: ({ table }) => <input type="checkbox" aria-label="Select all rows on this page"
        checked={table.getIsAllRowsSelected()}
        ref={(node) => { if (node) node.indeterminate = table.getIsSomeRowsSelected(); }}
        onChange={table.getToggleAllRowsSelectedHandler()} />,
      cell: ({ row }) => <input type="checkbox" aria-label="Select row" checked={row.getIsSelected()} disabled={!row.getCanSelect()} onChange={row.getToggleSelectedHandler()} />,
    }, ...columns];
  }, [columns, selectable]);

  // TanStack Table returns a mutable instance by design (as in src/components/tables/data-table.tsx).
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns: allColumns,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: urlSort ? undefined : getSortedRowModel(),
    manualSorting: Boolean(urlSort),
    enableRowSelection: selectable ? (row) => (canSelect ? canSelect(row.original) : true) : false,
    state: { sorting, rowSelection: selection },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
  });

  const selectedRows = table.getSelectedRowModel().rows.map((row) => row.original);
  const hrefWith = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key); else next.set(key, value);
    }
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  const pageCount = pagination ? Math.max(1, Math.ceil(pagination.total / pagination.limit)) : 1;
  const firstShown = pagination && pagination.total > 0 ? (pagination.page - 1) * pagination.limit + 1 : 0;
  const lastShown = pagination ? Math.min(pagination.total, pagination.page * pagination.limit) : data.length;

  return <div>
    {toolbar && <div className="adm-toolbar">{toolbar}</div>}
    {selectable && selectedRows.length > 0 && bulkActions && <div className="adm-bulkbar" role="region" aria-label="Bulk actions">
      <span aria-live="polite">{selectedRows.length} selected</span>
      <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" onClick={() => setSelection({})}>Clear</button>
      <div className="adm-row">{bulkActions(selectedRows, () => setSelection({}))}</div>
    </div>}
    <div className="adm-table-wrap">
      <table className="adm-table" style={dense ? { fontSize: 13 } : undefined}>
        <caption className="adm-sr">{label}</caption>
        <thead>
          {table.getHeaderGroups().map((group) => <tr key={group.id}>
            {group.headers.map((header) => {
              const meta = header.column.columnDef.meta;
              const className = [meta?.align === "right" ? "adm-right" : "", meta?.hideSm ? "adm-hide-sm" : ""].join(" ").trim() || undefined;
              if (header.isPlaceholder) return <th key={header.id} className={className} />;
              const content = flexRender(header.column.columnDef.header, header.getContext());
              if (urlSort && meta?.sortKey) {
                const active = urlSort.sort === meta.sortKey;
                const nextDir = active && urlSort.dir === "desc" ? "asc" : "desc";
                return <th key={header.id} className={className} aria-sort={active ? (urlSort.dir === "asc" ? "ascending" : "descending") : "none"}>
                  <Link href={hrefWith({ sort: meta.sortKey, dir: nextDir, page: null })} scroll={false} className="adm-row" style={{ gap: 4, display: "inline-flex" }}>
                    {content}{active ? (urlSort.dir === "asc" ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />) : <ArrowUpDown aria-hidden="true" style={{ opacity: .45 }} />}
                  </Link>
                </th>;
              }
              if (!urlSort && header.column.getCanSort() && header.column.id !== "__select") {
                const direction = header.column.getIsSorted();
                return <th key={header.id} className={className} aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}>
                  <button type="button" onClick={header.column.getToggleSortingHandler()}>
                    {content}{direction === "asc" ? <ArrowUp aria-hidden="true" /> : direction === "desc" ? <ArrowDown aria-hidden="true" /> : <ArrowUpDown aria-hidden="true" style={{ opacity: .45 }} />}
                  </button>
                </th>;
              }
              return <th key={header.id} className={className} style={header.column.id === "__select" ? { width: 36 } : undefined}>{content}</th>;
            })}
          </tr>)}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => <tr key={row.id} data-selected={row.getIsSelected() || undefined}>
            {row.getVisibleCells().map((cell) => {
              const meta = cell.column.columnDef.meta;
              const className = [meta?.align === "right" ? "adm-right adm-num" : "", meta?.hideSm ? "adm-hide-sm" : ""].join(" ").trim() || undefined;
              return <td key={cell.id} className={className}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>;
            })}
          </tr>)}
        </tbody>
      </table>
      {data.length === 0 && <EmptyState title={empty?.title ?? "Nothing to show"}>{empty?.body}</EmptyState>}
    </div>
    {pagination && <nav className="adm-pager" aria-label={`${label} pages`}>
      <span className="adm-num">{pagination.total === 0 ? "No results" : `${firstShown.toLocaleString("en-IN")}–${lastShown.toLocaleString("en-IN")} of ${pagination.total.toLocaleString("en-IN")}`}</span>
      <span className="adm-row">
        {pagination.page > 1
          ? <Link className="adm-btn adm-btn-sm" href={hrefWith({ page: String(pagination.page - 1) })} scroll={false} aria-label="Previous page"><ChevronLeft aria-hidden="true" />Previous</Link>
          : <span className="adm-btn adm-btn-sm" aria-disabled="true"><ChevronLeft aria-hidden="true" />Previous</span>}
        <span className="adm-num" aria-current="page">Page {pagination.page.toLocaleString("en-IN")} of {pageCount.toLocaleString("en-IN")}</span>
        {pagination.page < pageCount
          ? <Link className="adm-btn adm-btn-sm" href={hrefWith({ page: String(pagination.page + 1) })} scroll={false} aria-label="Next page">Next<ChevronRight aria-hidden="true" /></Link>
          : <span className="adm-btn adm-btn-sm" aria-disabled="true">Next<ChevronRight aria-hidden="true" /></span>}
      </span>
    </nav>}
  </div>;
}
