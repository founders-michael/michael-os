/**
 * The console's date range: a preset or a custom from/to in the URL
 * (`?range=30d`, `?from=2026-11-01&to=2026-11-30`). Every metric read is
 * bounded by it, and a range never exceeds a year. Pure.
 */

export const RANGE_PRESETS = [
  { key: "24h", label: "Last 24 hours", days: 1 },
  { key: "7d", label: "Last 7 days", days: 7 },
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "90d", label: "Last 90 days", days: 90 },
  { key: "12m", label: "Last 12 months", days: 365 },
] as const;

export type RangePresetKey = (typeof RANGE_PRESETS)[number]["key"];
export type DateRange = { key: RangePresetKey | "custom"; label: string; from: Date; to: Date; days: number; bucket: "hour" | "day" | "week" | "month" };

const DAY = 86_400_000;
const MAX_DAYS = 366;

function bucketFor(days: number): DateRange["bucket"] {
  if (days <= 2) return "hour";
  if (days <= 92) return "day";
  if (days <= 200) return "week";
  return "month";
}

function parseDay(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  // A day in the URL is an IST calendar day: 00:00 IST is 18:30 UTC the day before.
  const date = new Date(`${value}T00:00:00+05:30`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function resolveDateRange(params: { range?: string | string[]; from?: string | string[]; to?: string | string[] }, now = new Date()): DateRange {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const from = parseDay(one(params.from));
  const to = parseDay(one(params.to));
  if (from && to && from <= to) {
    const end = new Date(Math.min(to.getTime() + DAY, now.getTime()));
    const start = new Date(Math.max(from.getTime(), end.getTime() - MAX_DAYS * DAY));
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY));
    return { key: "custom", label: `${one(params.from)} → ${one(params.to)}`, from: start, to: end, days, bucket: bucketFor(days) };
  }
  const preset = RANGE_PRESETS.find((item) => item.key === one(params.range)) ?? RANGE_PRESETS[2];
  return { key: preset.key, label: preset.label, from: new Date(now.getTime() - preset.days * DAY), to: now, days: preset.days, bucket: bucketFor(preset.days) };
}

/** The window of the same length immediately before, for "vs previous period". */
export function previousRange(range: DateRange): Pick<DateRange, "from" | "to"> {
  const length = range.to.getTime() - range.from.getTime();
  return { from: new Date(range.from.getTime() - length), to: range.from };
}

/** The query string that reproduces a range, for links that keep it. */
export function rangeQuery(range: Pick<DateRange, "key" | "from" | "to">) {
  if (range.key !== "custom") return `range=${range.key}`;
  const day = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);
  return `from=${day(range.from)}&to=${day(new Date(range.to.getTime() - 1))}`;
}

/** Cache scope for a metric: the range rounded to five minutes, so concurrent views share an entry. */
export function rangeCacheScope(range: Pick<DateRange, "key" | "from" | "to">) {
  const round = (date: Date) => Math.floor(date.getTime() / 300_000);
  return `${range.key}:${round(range.from)}:${round(range.to)}`;
}

const IST_OFFSET_MS = 330 * 60_000;

/** The bucket key SQL produces: `to_char(date_trunc(bucket, at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD"T"HH24')`. */
function keyOf(istMs: number) {
  const date = new Date(istMs);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}`;
}

function truncate(istMs: number, bucket: DateRange["bucket"]) {
  const date = new Date(istMs);
  if (bucket === "hour") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours());
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (bucket === "day") return day;
  if (bucket === "week") return day - ((date.getUTCDay() + 6) % 7) * DAY; // ISO weeks start on Monday, as date_trunc('week').
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function step(istMs: number, bucket: DateRange["bucket"]) {
  if (bucket === "hour") return istMs + 3_600_000;
  if (bucket === "day") return istMs + DAY;
  if (bucket === "week") return istMs + 7 * DAY;
  const date = new Date(istMs);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function labelOf(istMs: number, bucket: DateRange["bucket"]) {
  const date = new Date(istMs);
  if (bucket === "hour") {
    const hour = date.getUTCHours();
    return `${hour % 12 || 12} ${hour < 12 ? "am" : "pm"}`;
  }
  if (bucket === "month") return `${MONTHS[date.getUTCMonth()]} ${String(date.getUTCFullYear()).slice(2)}`;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** Every bucket of the range in order, keyed as the SQL keys them, labelled on the IST clock. */
export function rangeBuckets(range: Pick<DateRange, "from" | "to" | "bucket">) {
  const buckets: Array<{ key: string; label: string }> = [];
  const end = range.to.getTime() + IST_OFFSET_MS;
  for (let at = truncate(range.from.getTime() + IST_OFFSET_MS, range.bucket); at < end && buckets.length < 400; at = step(at, range.bucket)) {
    buckets.push({ key: keyOf(at), label: labelOf(at, range.bucket) });
  }
  return buckets;
}

/** Joins SQL rows onto every bucket, zero where a bucket had none. */
export function fillBuckets<T extends string>(buckets: ReadonlyArray<{ key: string; label: string }>, series: Record<T, ReadonlyArray<{ bucket: string; value: number }>>) {
  const maps = Object.fromEntries(Object.entries(series).map(([name, rows]) => [name, new Map((rows as ReadonlyArray<{ bucket: string; value: number }>).map((row) => [row.bucket, row.value]))])) as Record<T, Map<string, number>>;
  return buckets.map((bucket) => ({ label: bucket.label, ...Object.fromEntries(Object.keys(series).map((name) => [name, maps[name as T].get(bucket.key) ?? 0])) }) as { label: string } & Record<T, number>);
}
