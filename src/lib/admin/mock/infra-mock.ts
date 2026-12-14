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
