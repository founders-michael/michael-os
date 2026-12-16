"use client";

import { AreaTrend, BarSeries, Donut, LineTrend } from "@/components/admin/ui/charts";
import { formatCompact, formatCost } from "@/lib/admin/format";

type Row = Record<string, string | number | null>;

export function RequestsChart({ series, summary }: { series: Row[]; summary: string }) {
  return <BarSeries data={series} xKey="label" stacked summary={summary} height={240} series={[{ key: "answered", label: "Answered" }, { key: "failed", label: "Failed" }]} />;
}

export function TokensChart({ series, summary, height = 220 }: { series: Row[]; summary: string; height?: number }) {
  return <AreaTrend data={series} xKey="label" stacked summary={summary} height={height} series={[{ key: "inputTokens", label: "Read (input)" }, { key: "outputTokens", label: "Written (output)" }]} />;
}

export function CostChart({ series, summary }: { series: Row[]; summary: string }) {
  return <LineTrend data={series} xKey="label" format={formatCost} summary={summary} height={220} series={[{ key: "cost", label: "Estimated cost" }]} />;
}

export function ShareDonut({ data, summary, unit = "requests" }: { data: Array<{ label: string; value: number }>; summary: string; unit?: string }) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  return <Donut data={data} summary={summary} centre={{ value: formatCompact(total), label: unit }} />;
}

/** Spend so far, against an even spread of the budget. */
export function PaceChart({ series, hasBudget, summary }: { series: Row[]; hasBudget: boolean; summary: string }) {
  return <LineTrend data={series} xKey="label" format={formatCost} summary={summary} height={240} series={[{ key: "total", label: "Spent so far" }, ...(hasBudget ? [{ key: "pace", label: "Even pace" }] : [])]} />;
}

export function DailySpendChart({ series, summary }: { series: Row[]; summary: string }) {
  return <BarSeries data={series} xKey="label" format={formatCost} summary={summary} height={220} series={[{ key: "spend", label: "Spend" }]} />;
}
