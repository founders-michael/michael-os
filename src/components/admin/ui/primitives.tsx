import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, FlaskConical, Info, Minus, TriangleAlert, OctagonAlert, Inbox } from "lucide-react";
import { formatPercent } from "@/lib/admin/format";

/**
 * Presentational pieces of the console. No hooks, so server components render
 * them directly; anything interactive lives in the client modules beside this.
 */

export type Tone = "neutral" | "ok" | "warn" | "bad" | "info" | "brand";

export function Card({ title, description, actions, children, footer, flush = false, className = "", id, as: Tag = "section" }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; footer?: ReactNode; flush?: boolean; className?: string; id?: string; as?: "section" | "div" | "article";
}) {
  const headingId = id ? `${id}-title` : undefined;
  return <Tag className={`adm-card ${className}`} id={id} aria-labelledby={title && headingId ? headingId : undefined}>
    {(title || actions) && <div className="adm-card-head">
      <div>{title && <h2 id={headingId}>{title}</h2>}{description && <p>{description}</p>}</div>
      {actions && <div className="adm-row">{actions}</div>}
    </div>}
    {children !== undefined && <div className={`adm-card-body ${flush ? "flush" : ""}`}>{children}</div>}
    {footer && <div className="adm-card-foot">{footer}</div>}
  </Tag>;
}

export function Badge({ tone = "neutral", dot = false, children, title }: { tone?: Tone; dot?: boolean; children: ReactNode; title?: string }) {
  return <span className={`adm-badge ${tone === "neutral" ? "" : `adm-badge-${tone}`} ${dot ? "adm-badge-dot" : ""}`} title={title}>{children}</span>;
}

/** Marks numbers that are not production data. Every mock service's output is shown with this. */
export function SampleBadge({ source }: { source?: string }) {
  return <span className="adm-badge adm-badge-sample" title={source ? `Sample data — needs ${source}` : "Sample data — not production numbers"}>
    <FlaskConical aria-hidden="true" /> Sample data
  </span>;
}

export function Delta({ ratio, inverse = false, label }: { ratio: number | null; inverse?: boolean; label?: string }) {
  if (ratio === null) return <span className="adm-delta adm-delta-flat"><Minus aria-hidden="true" />{label ?? "no prior data"}</span>;
  const flat = Math.abs(ratio) < 0.005;
  const good = inverse ? ratio < 0 : ratio > 0;
  const tone = flat ? "flat" : good ? "up" : "down";
  const Icon = flat ? Minus : ratio > 0 ? ArrowUpRight : ArrowDownRight;
  return <span className={`adm-delta adm-delta-${tone}`}>
    <Icon aria-hidden="true" />{formatPercent(Math.abs(ratio))}
    <span className="adm-sr">{ratio > 0 ? " increase" : ratio < 0 ? " decrease" : " unchanged"}{label ? ` ${label}` : " versus the previous period"}</span>
  </span>;
}

/** A tiny trend line in plain SVG, scaled to its own min and max. Decorative: the value beside it carries the meaning. */
export function Sparkline({ values, tone = "brand" }: { values: readonly number[]; tone?: "brand" | "ok" | "warn" | "bad" }) {
  if (values.length < 2) return null;
  const width = 96, height = 28, pad = 2;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => [pad + (index / (values.length - 1)) * (width - pad * 2), height - pad - ((value - min) / span) * (height - pad * 2)] as const);
  const line = points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${points.at(-1)![0].toFixed(1)},${height} L${points[0]![0].toFixed(1)},${height} Z`;
  const colour = tone === "brand" ? "var(--adm-brand)" : `var(--adm-${tone})`;
  return <svg className="adm-spark" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
    <path d={area} style={{ fill: `rgb(${colour} / .12)` }} />
    <path d={line} style={{ fill: "none", stroke: `rgb(${colour})`, strokeWidth: 1.6, strokeLinejoin: "round", strokeLinecap: "round" }} />
  </svg>;
}

export function Kpi({ label, value, delta, inverse, hint, spark, sample, icon }: {
  label: ReactNode; value: ReactNode; delta?: number | null; inverse?: boolean; hint?: ReactNode; spark?: readonly number[]; sample?: boolean; icon?: ReactNode;
}) {
  return <div className="adm-card adm-kpi">
    <div className="adm-between">
      <span className="adm-kpi-label">{icon}{label}</span>
      {sample && <SampleBadge />}
    </div>
    <div className="adm-kpi-value adm-num">{value}</div>
    <div className="adm-kpi-foot">
      <span className="adm-row" style={{ gap: 6 }}>{delta !== undefined && <Delta ratio={delta} inverse={inverse} />}{hint && <span className="adm-kpi-hint">{hint}</span>}</span>
      {spark && <Sparkline values={spark} />}
    </div>
  </div>;
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="adm-empty" role="status">
    {icon ?? <Inbox aria-hidden="true" />}
    <strong>{title}</strong>
    {children && <p>{children}</p>}
  </div>;
}

export function Callout({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad" | "neutral"; title?: ReactNode; children: ReactNode }) {
  const Icon = tone === "warn" ? TriangleAlert : tone === "bad" ? OctagonAlert : Info;
  return <div className={`adm-callout ${tone === "neutral" ? "" : `adm-callout-${tone}`}`} role={tone === "bad" ? "alert" : undefined}>
    <Icon aria-hidden="true" />
    <div>{title && <strong style={{ display: "block", marginBottom: 2 }}>{title}</strong>}{children}</div>
  </div>;
}

export function Progress({ value, max = 1, tone, label }: { value: number; max?: number; tone?: "ok" | "warn" | "bad"; label: string }) {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return <div className="adm-progress" data-tone={tone} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
    <span style={{ width: `${ratio * 100}%` }} />
  </div>;
}

export function KeyValue({ items }: { items: ReadonlyArray<readonly [ReactNode, ReactNode]> }) {
  return <dl className="adm-kv">{items.map(([key, value], index) => <div key={index} style={{ display: "contents" }}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
}

export function StatusDot({ tone }: { tone: "ok" | "warn" | "bad" | "neutral" }) {
  return <span className={`adm-dot ${tone === "neutral" ? "" : `adm-dot-${tone}`}`} aria-hidden="true" />;
}

export function Funnel({ steps, label }: { steps: ReadonlyArray<{ label: string; value: number }>; label: string }) {
  const top = steps[0]?.value ?? 0;
  return <div className="adm-funnel" role="list" aria-label={label}>
    {steps.map((step, index) => {
      const share = top > 0 ? step.value / top : 0;
      const previous = index > 0 ? steps[index - 1]!.value : null;
      return <div className="adm-funnel-row" role="listitem" key={step.label}>
        <span>{step.label}</span>
        <div className="adm-funnel-bar" aria-hidden="true"><span style={{ width: `${share > 0 ? Math.max(share * 100, 1) : 0}%`, minWidth: share > 0 ? undefined : 0, padding: share >= 0.18 ? undefined : 0 }}>{share >= 0.18 ? formatPercent(share, 0) : ""}</span></div>
        <span className="adm-num adm-right" style={{ textAlign: "right" }}>{step.value.toLocaleString("en-IN")}
          <span className="adm-sr">{previous ? `, ${formatPercent(previous > 0 ? step.value / previous : 0)} of the step before` : ""}</span>
        </span>
      </div>;
    })}
  </div>;
}

/**
 * A retention grid: rows are cohorts, columns periods. Cells are tinted by
 * value with the number printed, so colour is never the only signal.
 */
export function CohortHeatmap({ rows, periods, label }: { rows: ReadonlyArray<{ cohort: string; size: number; values: ReadonlyArray<number | null>; hidden?: boolean }>; periods: readonly string[]; label: string }) {
  const columns = `minmax(110px, 1.2fr) 64px repeat(${periods.length}, minmax(44px, 1fr))`;
  return <div className="adm-table-wrap"><div className="adm-heat" role="table" aria-label={label} style={{ minWidth: 120 + 64 + periods.length * 48 }}>
    <div className="adm-heat-row adm-muted" role="row" style={{ gridTemplateColumns: columns }}>
      <span role="columnheader">Cohort</span><span role="columnheader">Users</span>
      {periods.map((period) => <span role="columnheader" key={period} style={{ textAlign: "center" }}>{period}</span>)}
    </div>
    {rows.map((row) => <div className="adm-heat-row" role="row" key={row.cohort} style={{ gridTemplateColumns: columns }}>
      <span role="rowheader">{row.cohort}</span>
      <span role="cell" className="adm-num" title={row.hidden ? "Too few people to show" : undefined}>{row.hidden ? "too few" : row.size.toLocaleString("en-IN")}</span>
      {row.values.map((value, index) => <span role="cell" key={index} className="adm-heat-cell adm-num" style={value === null ? { background: "rgb(var(--adm-sunken))" } : {
        // Capped at 55% so the ink text keeps AA contrast on the darkest cell in both themes.
        background: `rgb(var(--adm-brand) / ${(0.06 + Math.min(1, value) * 0.49).toFixed(2)})`,
      }}>{value === null ? "" : formatPercent(value, 0)}</span>)}
    </div>)}
  </div></div>;
}

export function Avatar({ text }: { text: string }) {
  return <span className="adm-avatar" aria-hidden="true">{text}</span>;
}

/** One setting: what it is and what it does on the left, its control on the right. */
export function SettingRow({ title, description, children, badge }: { title: string; description: ReactNode; children?: ReactNode; badge?: ReactNode }) {
  return <div className="adm-setting">
    <div><strong>{title}</strong>{badge}<p>{description}</p></div>
    {children && <div className="adm-setting-control">{children}</div>}
  </div>;
}

/** One cell per day; a day with no checks is grey, never green. */
export function UptimeStrip({ cells, label }: { cells: ReadonlyArray<{ date: string; ratio: number | null }>; label: string }) {
  const measured = cells.filter((cell) => cell.ratio !== null);
  const bad = measured.filter((cell) => cell.ratio! < 0.999).length;
  return <div className="adm-uptime" role="img" aria-label={`${label}: ${measured.length} of ${cells.length} days measured, ${bad} with failed checks`}>
    {cells.map((cell) => <span key={cell.date} data-tone={cell.ratio === null ? "none" : cell.ratio >= 0.999 ? "ok" : cell.ratio >= 0.95 ? "warn" : "bad"}
      title={`${cell.date}: ${cell.ratio === null ? "not measured" : `${formatPercent(cell.ratio, 2)} of checks passed`}`} />)}
  </div>;
}

/** A half-circle gauge for a share of a whole. The number is printed, so the arc is never the only signal. */
export function Gauge({ value, label, detail, tone }: { value: number | null; label: string; detail?: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  const ratio = value === null ? 0 : Math.max(0, Math.min(1, value));
  const length = Math.PI * 40;
  const colour = tone ? `var(--adm-${tone})` : "var(--adm-brand)";
  return <figure className="adm-gauge" role="img" aria-label={`${label}: ${value === null ? "not available" : formatPercent(value, 0)}`}>
    <svg viewBox="0 0 100 56" aria-hidden="true" focusable="false">
      <path d="M10,50 A40,40 0 0 1 90,50" style={{ stroke: "rgb(var(--adm-sunken))" }} />
      {ratio > 0 && <path d="M10,50 A40,40 0 0 1 90,50" style={{ stroke: `rgb(${colour})`, strokeDasharray: `${length * ratio} ${length}` }} />}
    </svg>
    <strong className="adm-num">{value === null ? "—" : formatPercent(value, 0)}</strong>
    <figcaption>{label}{detail && <span>{detail}</span>}</figcaption>
  </figure>;
}
