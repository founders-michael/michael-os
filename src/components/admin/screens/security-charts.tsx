"use client";

import { BarSeries } from "@/components/admin/ui/charts";

export function SignInChart({ series, summary }: { series: Array<{ label: string; sessions: number }>; summary: string }) {
  return <BarSeries data={series} xKey="label" series={[{ key: "sessions", label: "Sessions started" }]} summary={summary} height={240} />;
}
