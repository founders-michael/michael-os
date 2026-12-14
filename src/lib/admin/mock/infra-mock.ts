import { sampleSeries, seeded } from "@/lib/admin/mock/sample";

/* MOCK: replace with real source — there is no APM or uptime monitor connected.
 * Needs: request metrics (p50/p95 latency, error rate, requests per minute) from the hosting
 * provider's analytics or an APM, and uptime history from a status monitor. */

export function sampleServiceMetrics(seed: string, points: number) {
  const random = seeded(`infra:${seed}`);
  return {
    sample: true as const,
    uptime30d: 0.9991 + random() * 0.0008,
    p50Ms: Math.round(82 + random() * 30),
    p95Ms: Math.round(380 + random() * 160),
    errorRate: 0.0012 + random() * 0.002,
    rpm: Math.round(1_150 + random() * 400),
    latencySeries: sampleSeries(`p95:${seed}`, points, 420, 0, 0.18),
    errorSeries: sampleSeries(`err:${seed}`, points, 14, 0, 0.5),
  };
}

/* MOCK: replace with real source — no hosting API is connected.
 * Needs: a read token for the host's deployments API (status, commit, who, duration); rolling back would
 * also need a write token and its own confirmation and audit row. */
export function sampleDeployments(now: Date) {
  const random = seeded("deployments");
  const changes = ["Assistant redesign", "Reminder templates", "Goal forecast wording", "Calendar drag fix", "Focus mode insights"];
  return {
    sample: true as const,
    rows: changes.map((change, index) => ({
      id: `sample-${index + 1}`, change, commit: Math.floor(random() * 0xfffffff).toString(16).padStart(7, "0"),
      at: new Date(now.getTime() - (index * 41 + 6) * 3_600_000).toISOString(), seconds: Math.round(70 + random() * 60),
      status: index === 3 ? "Failed" as const : "Ready" as const, live: index === 0,
    })),
  };
}
