import "./dom";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ColumnDef } from "@tanstack/react-table";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";

afterEach(cleanup);

type Person = { id: string; name: string; tasks: number; admin: boolean };
const PEOPLE: Person[] = [
  { id: "u1", name: "Kavya Nair", tasks: 12, admin: false },
  { id: "u2", name: "Arjun Mehta", tasks: 40, admin: true },
  { id: "u3", name: "Diya Sharma", tasks: 3, admin: false },
];
const COLUMNS: ColumnDef<Person, unknown>[] = [
  { accessorKey: "name", header: "Name", meta: { sortKey: "name" } },
  { accessorKey: "tasks", header: "Tasks", meta: { align: "right", sortKey: "tasks" } },
];

/** The page's address, as Next gives it to the table. */
function At({ query = "", children }: { query?: string; children: ReactNode }) {
  return <PathnameContext.Provider value="/admin/users">
    <SearchParamsContext.Provider value={new URLSearchParams(query)}>{children}</SearchParamsContext.Provider>
  </PathnameContext.Provider>;
}

const names = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").at(-2)!.textContent);
const href = (name: string | RegExp) => new URL(screen.getByRole("link", { name }).getAttribute("href")!, "http://localhost");

test("rows render under a caption that names the table", () => {
  render(<At><DataTable label="Users" columns={COLUMNS} data={PEOPLE} getRowId={(row) => row.id} /></At>);
  const table = screen.getByRole("table", { name: "Users" });
  assert.equal(within(table).getAllByRole("row").length, 4);
  assert.equal(screen.getByRole("cell", { name: "40" }).className, "adm-right adm-num");
});

test("with nothing to show, the empty state says so", () => {
  render(<At><DataTable label="Users" columns={COLUMNS} data={[]} getRowId={(row) => row.id} empty={{ title: "No users match", body: "Clear the filters." }} /></At>);
  assert.ok(screen.getByText("No users match"));
  assert.ok(screen.getByText("Clear the filters."));
});

test("without a server sort, a header button sorts in the browser and announces it", () => {
  render(<At><DataTable label="Users" columns={COLUMNS} data={PEOPLE} getRowId={(row) => row.id} /></At>);
  const header = screen.getByRole("columnheader", { name: /Tasks/ });
  assert.equal(header.getAttribute("aria-sort"), "none");
  const cellsOf = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[1]!.textContent);
  fireEvent.click(within(header).getByRole("button"));
  const first = header.getAttribute("aria-sort");
  assert.ok(first === "ascending" || first === "descending");
  assert.deepEqual(cellsOf(), first === "ascending" ? ["3", "12", "40"] : ["40", "12", "3"]);
  fireEvent.click(within(header).getByRole("button"));
  assert.notEqual(header.getAttribute("aria-sort"), first);
});

test("with a server sort, headers are links that keep the filters and go back to page one", () => {
  render(<At query="status=active&page=3&sort=tasks&dir=desc"><DataTable label="Users" columns={COLUMNS} data={PEOPLE} getRowId={(row) => row.id} urlSort={{ sort: "tasks", dir: "desc" }} /></At>);
  assert.equal(screen.getByRole("columnheader", { name: /Tasks/ }).getAttribute("aria-sort"), "descending");
  assert.equal(screen.getByRole("columnheader", { name: /Name/ }).getAttribute("aria-sort"), "none");
  const tasks = href(/Tasks/);
  assert.equal(tasks.pathname, "/admin/users");
  assert.deepEqual(Object.fromEntries(tasks.searchParams), { status: "active", sort: "tasks", dir: "asc" });
  assert.deepEqual(Object.fromEntries(href(/Name/).searchParams), { status: "active", sort: "name", dir: "desc" });
  assert.deepEqual(names(), ["Kavya Nair", "Arjun Mehta", "Diya Sharma"], "the server's order is kept");
});

test("the pager counts in Indian grouping and links keep every other parameter", () => {
  const pagination: DataTablePagination = { page: 2, limit: 25, total: 1_20_345 };
  render(<At query="status=active&page=2"><DataTable label="Users" columns={COLUMNS} data={PEOPLE} getRowId={(row) => row.id} pagination={pagination} /></At>);
  const pager = screen.getByRole("navigation", { name: "Users pages" });
  assert.ok(within(pager).getByText("26–50 of 1,20,345"));
  assert.ok(within(pager).getByText("Page 2 of 4,814"));
  assert.deepEqual(Object.fromEntries(href("Previous page").searchParams), { status: "active", page: "1" });
  assert.deepEqual(Object.fromEntries(href("Next page").searchParams), { status: "active", page: "3" });
});

test("on the last page Next is not a link, and an empty list says No results", () => {
  const { unmount } = render(<At><DataTable label="Users" columns={COLUMNS} data={PEOPLE} getRowId={(row) => row.id} pagination={{ page: 2, limit: 25, total: 30 }} /></At>);
  assert.equal(screen.queryByRole("link", { name: "Next page" }), null);
  assert.equal(screen.getByText(/^Next/).closest("[aria-disabled]")?.getAttribute("aria-disabled"), "true");
  unmount();
  render(<At><DataTable label="Users" columns={COLUMNS} data={[]} getRowId={(row) => row.id} pagination={{ page: 1, limit: 25, total: 0 }} /></At>);
  assert.ok(screen.getByText("No results"));
  assert.equal(screen.queryByRole("link", { name: /page/ }), null);
});

test("selecting rows shows the bulk bar with only the rows that may be selected", async () => {
  let acted: string[] = [];
  render(<At><DataTable label="Users" columns={COLUMNS} data={PEOPLE} getRowId={(row) => row.id} selectable canSelect={(row) => !row.admin}
    bulkActions={(selected, clear) => <button type="button" onClick={() => { acted = selected.map((row) => row.id); clear(); }}>Suspend selected</button>} /></At>);
  assert.equal(screen.queryByRole("region", { name: "Bulk actions" }), null);
  const boxes = screen.getAllByRole("checkbox", { name: "Select row" }) as HTMLInputElement[];
  assert.deepEqual(boxes.map((box) => box.disabled), [false, true, false], "an admin cannot be selected");
  await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Select all rows on this page" })); });
  const bar = screen.getByRole("region", { name: "Bulk actions" });
  assert.ok(within(bar).getByText("2 selected"));
  await act(async () => { fireEvent.click(within(bar).getByRole("button", { name: "Suspend selected" })); });
  assert.deepEqual(acted, ["u1", "u3"]);
  assert.equal(screen.queryByRole("region", { name: "Bulk actions" }), null, "the action cleared the selection");
});

test("Clear empties the selection", async () => {
  render(<At><DataTable label="Users" columns={COLUMNS} data={PEOPLE} getRowId={(row) => row.id} selectable bulkActions={() => null} /></At>);
  await act(async () => { fireEvent.click(screen.getAllByRole("checkbox", { name: "Select row" })[0]!); });
  assert.ok(screen.getByText("1 selected"));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Clear" })); });
  assert.equal(screen.queryByText("1 selected"), null);
  assert.equal((screen.getAllByRole("checkbox", { name: "Select row" })[0] as HTMLInputElement).checked, false);
});
