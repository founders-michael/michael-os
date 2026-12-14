"use client";

import { AreaTrend, BarSeries, Donut, LineTrend } from "@/components/admin/ui/charts";
import { formatCompact, formatInrCompact } from "@/lib/admin/format";

type Point = { label: string; registrations: number; active: number; turns: number; toolCalls: number; toolFailures: number };

export function GrowthChart({ series, summary }: { series: Point[]; summary: string }) {
  return <AreaTrend data={series} xKey="label" series={[{ key: "active", label: "Active users" }, { key: "registrations", label: "Sign-ups" }]} summary={summary} height={260} />;
}

export function MichaelChart({ series, summary }: { series: Point[]; summary: string }) {
  return <BarSeries data={series} xKey="label" series={[{ key: "turns", label: "Messages to Michael" }, { key: "toolCalls", label: "Tool calls" }]} summary={summary} height={220} />;
}

export function MrrChart({ values, labels, summary }: { values: number[]; labels: string[]; summary: string }) {
  const data = values.map((value, index) => ({ label: labels[index] ?? String(index + 1), mrr: value }));
  return <LineTrend data={data} xKey="label" series={[{ key: "mrr", label: "MRR" }]} summary={summary} height={180} format={(value) => formatInrCompact(value)} />;
}

export function PlanMix({ data, summary }: { data: Array<{ label: string; value: number }>; summary: string }) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  return <Donut data={data} summary={summary} centre={{ value: formatCompact(total), label: "accounts" }} />;
}

export function LatencyChart({ values, labels, summary }: { values: number[]; labels: string[]; summary: string }) {
  const data = values.map((value, index) => ({ label: labels[index] ?? String(index + 1), p95: value }));
  return <LineTrend data={data} xKey="label" series={[{ key: "p95", label: "p95 latency (ms)" }]} summary={summary} height={140} format={(value) => String(Math.round(value))} />;
}
