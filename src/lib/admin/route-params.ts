import { z } from "zod";
import { adminRefusal } from "@/lib/admin/admin-errors";

const idSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

/** A path id, checked for shape before any query uses it. */
export async function pathId(params: Promise<Record<string, string>>, key: string) {
  const parsed = idSchema.safeParse((await params)[key]);
  if (!parsed.success) throw adminRefusal.invalid("That id is not valid.");
  return parsed.data;
}

export function searchParamsOf(request: Request) {
  return Object.fromEntries(new URL(request.url).searchParams);
}

/** CSV with every cell quoted and formula-leading characters neutralised (=, +, -, @ open as formulas in spreadsheets). */
export function toCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null>>) {
  const cell = (value: string | number | boolean | null) => {
    let text = value === null ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return [header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}
