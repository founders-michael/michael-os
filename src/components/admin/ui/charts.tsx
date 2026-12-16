"use client";

import { useSyncExternalStore } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { formatCompact } from "@/lib/admin/format";

/** The spec's series colours, per theme, ordered so neighbours differ in hue (its indigo and violet side by side read as one). Charts read them here because SVG presentation attributes do not resolve CSS variables reliably. */
export const CHART_SERIES = {
  light: ["#4f46e5", "#0891b2", "#d97706", "#db2777", "#059669", "#8b5cf6"],
  dark: ["#8b85ff", "#22d3ee", "#fbbf24", "#f472b6", "#34d399", "#b197fc"],
} as const;

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/** The current theme, following the class on <html> as the toggle changes it. */
export function useAdminTheme(): "light" | "dark" {
  return useSyncExternalStore(subscribe, () => (document.documentElement.classList.contains("m-dark") ? "dark" : "light"), () => "light");
}

export function useSeriesColours() {
  return CHART_SERIES[useAdminTheme()];
}

export type Series = { key: string; label: string };
type Datum = Record<string, string | number | null>;

function ChartTooltip({ active, payload, label, format }: TooltipContentProps & { format: (value: number) => string }) {
  if (!active || !payload?.length) return null;
  return <div className="adm-chart-tip">
    <strong>{label}</strong>
    {payload.map((item) => <div key={String(item.dataKey)}>
      <span className="adm-row" style={{ gap: 6 }}><i style={{ background: item.color }} />{item.name}</span>
      <span className="adm-num">{typeof item.value === "number" ? format(item.value) : "—"}</span>
    </div>)}
  </div>;
}

function Legend({ series, colours }: { series: readonly Series[]; colours: readonly string[] }) {
  if (series.length < 2) return null;
  return <div className="adm-legend" aria-hidden="true">{series.map((item, index) => <span key={item.key}><i style={{ background: colours[index % colours.length] }} />{item.label}</span>)}</div>;
}

/**
 * Every chart carries a text summary for screen readers (`summary`), because
 * a chart's meaning must not live only in its shapes.
 */
/** Counts get whole-number ticks: "1, 1, 1, 0, 0" is what rounding half-steps looks like. */
const wholeNumbers = (data: readonly Datum[], series: readonly Series[]) => data.every((row) => series.every((item) => row[item.key] === null || row[item.key] === undefined || Number.isInteger(row[item.key])));

/** A point with no measured neighbour has no line to either side, so it is drawn as a dot or it would be invisible. */
const isolated = (data: readonly Datum[], key: string, index: number) => typeof data[index]?.[key] === "number" && typeof data[index - 1]?.[key] !== "number" && typeof data[index + 1]?.[key] !== "number";

type ChartProps = { data: Datum[]; xKey: string; series: readonly Series[]; height?: number; summary: string; format?: (value: number) => string };

export function AreaTrend({ data, xKey, series, height = 240, summary, format = formatCompact, stacked = false }: ChartProps & { stacked?: boolean }) {
  const colours = useSeriesColours();
  return <figure className="adm-chart" style={{ margin: 0 }}>
    <Legend series={series} colours={colours} />
    <AreaChart responsive data={data} style={{ width: "100%", height }} margin={{ top: 10, right: 26, bottom: 0, left: 0 }}>
      <defs>{series.map((item, index) => <linearGradient key={item.key} id={`adm-grad-${item.key}`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={colours[index % colours.length]} stopOpacity={0.28} />
        <stop offset="100%" stopColor={colours[index % colours.length]} stopOpacity={0} />
      </linearGradient>)}</defs>
      <CartesianGrid vertical={false} strokeDasharray="3 3" />
      <XAxis dataKey={xKey} tickLine={false} axisLine={false} minTickGap={24} />
      <YAxis tickLine={false} axisLine={false} width={60} allowDecimals={!wholeNumbers(data, series)} tickFormatter={(value: number) => format(value)} />
      <Tooltip content={(props) => <ChartTooltip {...(props as TooltipContentProps)} format={format} />} />
      {series.map((item, index) => <Area key={item.key} type="monotone" dataKey={item.key} name={item.label} stackId={stacked ? "a" : undefined}
        stroke={colours[index % colours.length]} strokeWidth={2} fill={`url(#adm-grad-${item.key})`} isAnimationActive={false} />)}
    </AreaChart>
    <figcaption className="adm-sr">{summary}</figcaption>
  </figure>;
}

export function LineTrend({ data, xKey, series, height = 240, summary, format = formatCompact }: ChartProps) {
  const colours = useSeriesColours();
  return <figure className="adm-chart" style={{ margin: 0 }}>
    <Legend series={series} colours={colours} />
    <LineChart responsive data={data} style={{ width: "100%", height }} margin={{ top: 10, right: 26, bottom: 0, left: 0 }}>
      <CartesianGrid vertical={false} strokeDasharray="3 3" />
      <XAxis dataKey={xKey} tickLine={false} axisLine={false} minTickGap={24} />
      <YAxis tickLine={false} axisLine={false} width={60} allowDecimals={!wholeNumbers(data, series)} tickFormatter={(value: number) => format(value)} />
      <Tooltip content={(props) => <ChartTooltip {...(props as TooltipContentProps)} format={format} />} />
      {series.map((item, index) => <Line key={item.key} type="monotone" dataKey={item.key} name={item.label}
        dot={(dot: { cx?: number; cy?: number; index: number }) => isolated(data, item.key, dot.index) && dot.cy !== undefined ? <circle key={dot.index} cx={dot.cx} cy={dot.cy} r={3.5} fill={colours[index % colours.length]} /> : <g key={dot.index} />}
        stroke={colours[index % colours.length]} strokeWidth={2} isAnimationActive={false} />)}
    </LineChart>
    <figcaption className="adm-sr">{summary}</figcaption>
  </figure>;
}

export function BarSeries({ data, xKey, series, height = 240, summary, format = formatCompact, stacked = false, layout = "horizontal" }: ChartProps & { stacked?: boolean; layout?: "horizontal" | "vertical" }) {
  const colours = useSeriesColours();
  const vertical = layout === "vertical";
  return <figure className="adm-chart" style={{ margin: 0 }}>
    <Legend series={series} colours={colours} />
    <BarChart responsive data={data} layout={layout} style={{ width: "100%", height }} margin={{ top: 10, right: 16, bottom: 0, left: vertical ? 8 : 0 }}>
      <CartesianGrid vertical={vertical} horizontal={!vertical} strokeDasharray="3 3" />
      {vertical
        ? <><XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(value: number) => format(value)} /><YAxis type="category" dataKey={xKey} tickLine={false} axisLine={false} width={120} /></>
        : <><XAxis dataKey={xKey} tickLine={false} axisLine={false} minTickGap={12} /><YAxis tickLine={false} axisLine={false} width={60} allowDecimals={!wholeNumbers(data, series)} tickFormatter={(value: number) => format(value)} /></>}
      <Tooltip cursor={{ fill: "rgb(127 127 127 / .08)" }} content={(props) => <ChartTooltip {...(props as TooltipContentProps)} format={format} />} />
      {series.map((item, index) => <Bar key={item.key} dataKey={item.key} name={item.label} stackId={stacked ? "a" : undefined} fill={colours[index % colours.length]} radius={stacked ? 0 : [4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />)}
    </BarChart>
    <figcaption className="adm-sr">{summary}</figcaption>
  </figure>;
}

export function Donut({ data, height = 200, summary, format = formatCompact, centre }: { data: ReadonlyArray<{ label: string; value: number }>; height?: number; summary: string; format?: (value: number) => string; centre?: { value: string; label: string } }) {
  const colours = useSeriesColours();
  const total = data.reduce((sum, item) => sum + item.value, 0);
  return <figure className="adm-chart" style={{ margin: 0, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 16, alignItems: "center" }}>
    {/* The key moves under the ring when the card is too narrow for both side by side. */}
    <div style={{ position: "relative", width: "100%", maxWidth: 220, justifySelf: "center" }}>
      <PieChart responsive style={{ width: "100%", height }}>
        <Pie data={[...data]} dataKey="value" nameKey="label" innerRadius="64%" outerRadius="92%" paddingAngle={2} stroke="none" isAnimationActive={false}>
          {data.map((item, index) => <Cell key={item.label} fill={colours[index % colours.length]} />)}
        </Pie>
        <Tooltip content={(props) => <ChartTooltip {...(props as TooltipContentProps)} format={format} />} />
      </PieChart>
      {centre && <div aria-hidden="true" style={{ position: "absolute", inset: 0, display: "grid", placeContent: "center", textAlign: "center", pointerEvents: "none" }}>
        <strong className="adm-num" style={{ fontSize: 18 }}>{centre.value}</strong><span className="adm-muted" style={{ fontSize: 12 }}>{centre.label}</span>
      </div>}
    </div>
    <ul className="adm-list" style={{ fontSize: 13, minWidth: 0 }}>
      {data.map((item, index) => <li key={item.label} style={{ padding: "6px 0", border: 0 }}>
        <i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: colours[index % colours.length], flex: "none" }} />
        <span style={{ flex: 1 }}>{item.label}</span>
        <span className="adm-num">{format(item.value)}</span>
        <span className="adm-num adm-muted" style={{ width: 48, textAlign: "right" }}>{total ? `${Math.round((item.value / total) * 100)}%` : "—"}</span>
      </li>)}
    </ul>
    <figcaption className="adm-sr">{summary}</figcaption>
  </figure>;
}
