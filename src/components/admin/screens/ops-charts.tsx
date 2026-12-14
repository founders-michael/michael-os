"use client";

import { BarSeries, LineTrend } from "@/components/admin/ui/charts";

const ms = (value: number) => `${Math.round(value)} ms`;
type Row = Record<string, string | number | null>;

export function CheckLatencyChart({ series, summary }: { series: Row[]; summary: string }) {
  return <LineTrend data={series} xKey="label" format={ms} summary={summary} height={240}
    series={[{ key: "database", label: "PostgreSQL" }, { key: "cache", label: "Redis" }, { key: "engine", label: "Michael's engine" }, { key: "planner", label: "Planner" }]} />;
}

export function ErrorsChart({ series, summary, height = 240 }: { series: Row[]; summary: string; height?: number }) {
  return <BarSeries data={series} xKey="label" series={[{ key: "errors", label: "Server errors" }]} summary={summary} height={height} />;
}

export function JobThroughputChart({ series, summary }: { series: Row[]; summary: string }) {
  return <BarSeries data={series} xKey="label" series={[{ key: "processed", label: "Sends and clean-ups" }]} summary={summary} height={220} />;
}

export function SampleLatencyChart({ series, summary }: { series: Row[]; summary: string }) {
  return <LineTrend data={series} xKey="label" format={ms} series={[{ key: "p95", label: "p95" }]} summary={summary} height={200} />;
}
