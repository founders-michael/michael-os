/** The services LifestyleOS runs on, what a check asks of each, and how an answer is judged. Pure. */
export const SERVICES = [
  { key: "database", name: "PostgreSQL", vendor: "Neon", slowMs: 1_000, required: true, check: "Runs a one-row query" },
  { key: "cache", name: "Redis cache", vendor: "Upstash", slowMs: 600, required: false, check: "PING. Without it, reads go to the database" },
  { key: "engine", name: "Michael's engine", vendor: "services/intelligence", slowMs: 1_500, required: false, check: "Readiness: token, tool catalogue and provider" },
  { key: "planner", name: "Planner", vendor: "services/planner", slowMs: 1_500, required: false, check: "Readiness: token and solver" },
  { key: "email", name: "Email delivery", vendor: "Resend", slowMs: 3_000, required: false, check: "Measured from real sends, not probed" },
] as const;

export type ServiceKey = (typeof SERVICES)[number]["key"];
/** "idle": set up, but nothing has used it lately, so there is nothing to judge it by. */
export type ServiceStatus = "ok" | "slow" | "down" | "idle" | "off";
export type ServiceCheck = { key: ServiceKey; status: ServiceStatus; ms: number | null; detail: string };

export function judgeCheck(key: ServiceKey, result: { configured: boolean; ok: boolean; ms: number; detail?: string }): ServiceCheck {
  const service = SERVICES.find((item) => item.key === key)!;
  if (!result.configured) return { key, status: "off", ms: null, detail: result.detail ?? "Not configured in this environment." };
  if (!result.ok) return { key, status: "down", ms: result.ms, detail: result.detail ?? "Did not answer." };
  const slow = result.ms > service.slowMs;
  return { key, status: slow ? "slow" : "ok", ms: result.ms, detail: result.detail ?? (slow ? `Answered, but slower than ${service.slowMs} ms.` : "Answering normally.") };
}

/** The one line at the top of Platform Health. A required service down is an outage; anything else down is degraded. */
export function overallHealth(checks: readonly ServiceCheck[]): { state: "ok" | "degraded" | "outage"; title: string; detail: string } {
  const name = (check: ServiceCheck) => SERVICES.find((item) => item.key === check.key)!.name;
  const down = checks.filter((check) => check.status === "down");
  const slow = checks.filter((check) => check.status === "slow");
  if (down.some((check) => SERVICES.find((item) => item.key === check.key)!.required)) return { state: "outage", title: "Outage", detail: `${down.map(name).join(", ")} not answering.` };
  if (down.length) return { state: "degraded", title: "Degraded", detail: `${down.map(name).join(", ")} not answering. The rest of LifestyleOS keeps working.` };
  if (slow.length) return { state: "degraded", title: "Slow", detail: `${slow.map(name).join(", ")} answering slowly.` };
  return { state: "ok", title: "All checked services are answering", detail: "Checked live, just now." };
}

export type UptimeDay = { date: string; runs: number; failures: number };

/** `days` cells ending today, with null where nothing was measured, and the share of checks that passed. */
export function uptimeStrip(rows: ReadonlyArray<UptimeDay>, dates: readonly string[]) {
  const byDate = new Map(rows.map((row) => [row.date, row]));
  const cells = dates.map((date) => {
    const row = byDate.get(date);
    return { date, ratio: row && row.runs > 0 ? (row.runs - row.failures) / row.runs : null };
  });
  const runs = rows.reduce((sum, row) => sum + row.runs, 0);
  const failures = rows.reduce((sum, row) => sum + row.failures, 0);
  return { cells, uptime: runs > 0 ? (runs - failures) / runs : null, measuredDays: cells.filter((cell) => cell.ratio !== null).length };
}
