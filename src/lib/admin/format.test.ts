import test from "node:test";
import assert from "node:assert/strict";
import { changeRatio, formatCompact, formatDate, formatDateTime, formatDuration, formatInr, formatInrCompact, formatNumber, formatPercent, formatRelative, formatTime, initials, maskSecret } from "@/lib/admin/format";
import { previousRange, rangeQuery, resolveDateRange } from "@/lib/admin/date-range";

test("INR uses Indian digit grouping", () => {
  assert.equal(formatInr(124500), "₹1,24,500");
  assert.equal(formatInr(12345678), "₹1,23,45,678");
  assert.equal(formatInr(12450050, { fromPaise: true, decimals: true }), "₹1,24,500.50");
  assert.equal(formatInr(-499), "−₹499");
  assert.equal(formatInr(null), "—");
});

test("large INR sums read in lakh and crore", () => {
  assert.equal(formatInrCompact(2_820_000), "₹28.2 L");
  assert.equal(formatInrCompact(12_000_000), "₹1.2 Cr");
  assert.equal(formatInrCompact(99_999), "₹99,999");
});

test("numbers group the Indian way; compact uses K, L and Cr", () => {
  assert.equal(formatNumber(1245000), "12,45,000");
  assert.equal(formatCompact(1240), "1,240");
  assert.equal(formatCompact(48_200), "48.2K");
  assert.equal(formatCompact(124_500), "1.2 L");
  assert.equal(formatCompact(31_000_000), "3.1 Cr");
});

test("dates are en-IN and times are IST", () => {
  const instant = new Date("2026-12-14T09:35:00Z");
  assert.equal(formatDate(instant), "14 Dec 2026");
  assert.equal(formatTime(instant), "3:05 pm IST");
  assert.equal(formatDateTime(instant, new Date("2026-12-20T00:00:00Z")), "14 Dec, 3:05 pm IST");
  assert.equal(formatDateTime(instant, new Date("2027-01-02T00:00:00Z")), "14 Dec 2026, 3:05 pm IST");
});

test("relative times, durations and percentages", () => {
  const now = new Date("2026-12-14T10:00:00Z");
  assert.equal(formatRelative(new Date("2026-12-14T09:59:50Z"), now), "just now");
  assert.equal(formatRelative(new Date("2026-12-14T09:55:00Z"), now), "5 min ago");
  assert.equal(formatRelative(new Date("2026-12-14T07:00:00Z"), now), "3 h ago");
  assert.equal(formatRelative(new Date("2026-12-14T10:10:00Z"), now), "in 10 min");
  assert.equal(formatDuration(3_900_000), "1 h 05 min");
  assert.equal(formatDuration(450), "450 ms");
  assert.equal(formatPercent(0.4237), "42.4%");
  assert.equal(changeRatio(120, 100), 0.2);
  assert.equal(changeRatio(5, 0), null);
});

test("a secret shows at most its last four characters", () => {
  assert.equal(maskSecret("re_live_abcdefgh1234"), "••••••••1234");
  assert.equal(maskSecret("short"), "••••••••");
  assert.equal(maskSecret(""), null);
  assert.equal(initials("Aarav Sharma"), "AS");
  assert.equal(initials(null, "priya.k@example.test"), "PK");
});

test("date ranges: presets, custom IST days, a one-year cap and the previous period", () => {
  const now = new Date("2026-12-14T10:00:00Z");
  const thirty = resolveDateRange({}, now);
  assert.equal(thirty.key, "30d");
  assert.equal(thirty.bucket, "day");
  assert.equal(resolveDateRange({ range: "24h" }, now).bucket, "hour");
  assert.equal(resolveDateRange({ range: "12m" }, now).bucket, "month");
  const custom = resolveDateRange({ from: "2026-11-01", to: "2026-11-30" }, now);
  assert.equal(custom.key, "custom");
  assert.equal(custom.from.toISOString(), "2026-10-31T18:30:00.000Z");
  assert.equal(custom.days, 30);
  assert.equal(rangeQuery(custom), "from=2026-11-01&to=2026-11-30");
  const huge = resolveDateRange({ from: "2020-01-01", to: "2026-12-01" }, now);
  assert.ok(huge.days <= 366);
  const previous = previousRange(thirty);
  assert.equal(previous.to.getTime(), thirty.from.getTime());
  assert.equal(resolveDateRange({ range: "bogus" }, now).key, "30d");
  assert.equal(resolveDateRange({ from: "2026-12-10", to: "2026-12-01" }, now).key, "30d");
});

test("buckets follow the IST clock and fill gaps with zero", async () => {
  const { rangeBuckets, fillBuckets } = await import("@/lib/admin/date-range");
  const range = { from: new Date("2026-12-10T18:30:00Z"), to: new Date("2026-12-13T18:30:00Z"), bucket: "day" as const };
  const buckets = rangeBuckets(range);
  assert.deepEqual(buckets.map((bucket) => bucket.key), ["2026-12-11T00", "2026-12-12T00", "2026-12-13T00"]);
  assert.equal(buckets[0]!.label, "11 Dec");
  const filled = fillBuckets(buckets, { users: [{ bucket: "2026-12-12T00", value: 4 }] });
  assert.deepEqual(filled.map((row) => row.users), [0, 4, 0]);
  const weeks = rangeBuckets({ from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-20T00:00:00Z"), bucket: "week" });
  assert.equal(weeks[0]!.key, "2026-11-30T00");
  const hours = rangeBuckets({ from: new Date("2026-12-14T00:00:00Z"), to: new Date("2026-12-14T02:00:00Z"), bucket: "hour" });
  assert.deepEqual(hours.map((hour) => hour.label), ["5 am", "6 am", "7 am"]);
});
