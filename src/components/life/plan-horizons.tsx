"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, CalendarRange, Check, LoaderCircle, RotateCcw } from "lucide-react";
import { formatMinutes, type AllocationLine } from "@/lib/allocation-model";
import type { MonthPlanDto, WeekPlanDto } from "@/lib/allocation-service";
import { notify } from "@/lib/notifications";

type Row = { projectId: string; name: string; suggested: AllocationLine | null; savedMinutes: number | null; usedMinutes?: number };

const toHours = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);
/** Hours typed by the user, to whole quarter hours; null when it is not a number of hours. */
function toMinutes(hours: string) {
  const value = Number(hours);
  if (!hours.trim() || !Number.isFinite(value) || value < 0) return null;
  return Math.round((value * 60) / 15) * 15;
}

/** Projects the suggestion names, then any saved one it no longer names (finished or on hold since). */
function rowsOf(lines: AllocationLine[], saved: Array<{ projectId: string; name: string; minutes: number; usedMinutes?: number }> | null): Row[] {
  const savedById = new Map((saved ?? []).map((row) => [row.projectId, row]));
  const rows: Row[] = lines.map((line) => ({ projectId: line.projectId, name: line.name, suggested: line, savedMinutes: savedById.get(line.projectId)?.minutes ?? null, usedMinutes: savedById.get(line.projectId)?.usedMinutes }));
  for (const row of saved ?? []) if (!lines.some((line) => line.projectId === row.projectId)) rows.push({ projectId: row.projectId, name: row.name, suggested: null, savedMinutes: row.minutes, usedMinutes: row.usedMinutes });
  return rows;
}

const valuesOf = (rows: Row[], hasSaved: boolean) => Object.fromEntries(rows.map((row) => [row.projectId, toHours(hasSaved ? row.savedMinutes ?? 0 : row.suggested?.minutes ?? 0)]));

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}-01T12:00:00Z`));
}
function weekLabel(weekStart: string) {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  const end = new Date(`${weekStart}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  return `${format.format(new Date(`${weekStart}T12:00:00Z`))} – ${format.format(end)}`;
}

function weekTouches(weekStart: string, month: string) {
  const end = new Date(`${weekStart}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  return weekStart.slice(0, 7) === month || end.toISOString().slice(0, 7) === month;
}

/** One horizon's table: the suggestion with its reason, the user's own figure, and Save. Waits for the server (§9.5). */
function AllocationTable({ title, rows, values, onChange, used, saving, onSave, onReset, error, saved, empty }: {
  title: string; rows: Row[]; values: Record<string, string>; onChange: (projectId: string, value: string) => void;
  used: boolean; saving: boolean; onSave: () => void; onReset: () => void; error: string; saved: boolean; empty: React.ReactNode;
}) {
  const invalid = rows.some((row) => toMinutes(values[row.projectId] ?? "") === null);
  return <>
    {rows.length ? <ul className="m-life-list m-plan-rows" aria-label={title}>{rows.map((row) => <li key={row.projectId} className="m-life-item">
      <div className="m-life-grow">
        <strong>{row.name}</strong>
        {row.suggested ? <small className="m-muted">Suggested {formatMinutes(row.suggested.minutes)}. {row.suggested.reason}</small> : <small className="m-muted">Saved earlier; this project is no longer planned for this period.</small>}
        {used && row.usedMinutes !== undefined && <small className="m-muted">{formatMinutes(row.usedMinutes)} on your calendar this week so far.</small>}
      </div>
      <label className="m-plan-hours">
        <span className="m-sr-only">Hours for {row.name}</span>
        <input className="m-field" type="number" inputMode="decimal" min={0} step={0.25} value={values[row.projectId] ?? ""} disabled={saving}
          onChange={(event) => onChange(row.projectId, event.target.value)} aria-invalid={toMinutes(values[row.projectId] ?? "") === null} />
        <span aria-hidden="true">h</span>
      </label>
    </li>)}</ul> : empty}
    {error && <p className="m-life-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{error}</p>}
    {rows.length > 0 && <div className="m-life-actions">
      <button type="button" className="m-btn m-btn-p m-btn-sm" onClick={onSave} disabled={saving || invalid}>
        {saving ? <LoaderCircle size={15} className="m-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}{saving ? "Saving…" : `Save ${title.toLowerCase()}`}
      </button>
      <button type="button" className="m-btn m-btn-sm" onClick={onReset} disabled={saving}><RotateCcw size={15} aria-hidden="true" />Use suggestions</button>
      {saved && !saving && <small className="m-muted" role="status">Saved.</small>}
    </div>}
  </>;
}

export default function PlanHorizons({ initialMonth, initialWeek, months, weeks }: { initialMonth: MonthPlanDto; initialWeek: WeekPlanDto; months: string[]; weeks: string[] }) {
  const [month, setMonth] = useState(initialMonth);
  const [week, setWeek] = useState(initialWeek);
  const monthRows = rowsOf(month.proposal.lines, month.saved);
  const weekRows = rowsOf(week.proposal.lines, week.saved);
  const [monthValues, setMonthValues] = useState(() => valuesOf(monthRows, month.saved !== null));
  const [weekValues, setWeekValues] = useState(() => valuesOf(weekRows, week.saved !== null));
  const [busy, setBusy] = useState<"month" | "week" | "load-month" | "load-week" | null>(null);
  const [errors, setErrors] = useState({ month: "", week: "" });
  const [saved, setSaved] = useState({ month: false, week: false });

  async function request<T>(url: string, init?: RequestInit) {
    const response = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...init?.headers } });
    const body = await response.json().catch(() => ({})) as { plan?: T; error?: string };
    if (!response.ok || !body.plan) throw new Error(body.error ?? "Something went wrong. Please try again.");
    return body.plan;
  }

  async function loadMonth(value: string) {
    setBusy("load-month"); setErrors((current) => ({ ...current, month: "" })); setSaved((current) => ({ ...current, month: false }));
    try {
      const plan = await request<MonthPlanDto>(`/api/planning/month?month=${encodeURIComponent(value)}`);
      setMonth(plan); setMonthValues(valuesOf(rowsOf(plan.proposal.lines, plan.saved), plan.saved !== null));
    } catch (cause) { setErrors((current) => ({ ...current, month: cause instanceof Error ? cause.message : "We couldn't load that month." })); }
    finally { setBusy(null); }
  }

  async function loadWeek(value: string) {
    setBusy("load-week"); setErrors((current) => ({ ...current, week: "" })); setSaved((current) => ({ ...current, week: false }));
    try {
      const plan = await request<WeekPlanDto>(`/api/planning/week?weekStart=${encodeURIComponent(value)}`);
      setWeek(plan); setWeekValues(valuesOf(rowsOf(plan.proposal.lines, plan.saved), plan.saved !== null));
    } catch (cause) { setErrors((current) => ({ ...current, week: cause instanceof Error ? cause.message : "We couldn't load that week." })); }
    finally { setBusy(null); }
  }

  async function saveMonth() {
    setBusy("month"); setErrors((current) => ({ ...current, month: "" }));
    try {
      const allocations = monthRows.map((row) => ({ projectId: row.projectId, minutes: toMinutes(monthValues[row.projectId] ?? "") ?? 0 }));
      const plan = await request<MonthPlanDto>("/api/planning/month", { method: "PUT", body: JSON.stringify({ month: month.month, allocations }) });
      setMonth(plan); setMonthValues(valuesOf(rowsOf(plan.proposal.lines, plan.saved), plan.saved !== null));
      setSaved((current) => ({ ...current, month: true }));
      notify.success("Month saved", monthLabel(plan.month));
      // The week's suggestion is divided from the month: read it again when the week touches this month.
      if (weekTouches(week.weekStart, plan.month)) void loadWeek(week.weekStart);
    } catch (cause) { setErrors((current) => ({ ...current, month: `${cause instanceof Error ? cause.message : "We couldn't save your month."} Nothing was saved.` })); }
    finally { setBusy(null); }
  }

  async function saveWeek() {
    setBusy("week"); setErrors((current) => ({ ...current, week: "" }));
    try {
      const allocations = weekRows.map((row) => ({ projectId: row.projectId, minutes: toMinutes(weekValues[row.projectId] ?? "") ?? 0 }));
      const plan = await request<WeekPlanDto>("/api/planning/week", { method: "PUT", body: JSON.stringify({ weekStart: week.weekStart, allocations }) });
      setWeek(plan); setWeekValues(valuesOf(rowsOf(plan.proposal.lines, plan.saved), plan.saved !== null));
      setSaved((current) => ({ ...current, week: true }));
      notify.success("Week saved", weekLabel(plan.weekStart));
    } catch (cause) { setErrors((current) => ({ ...current, week: `${cause instanceof Error ? cause.message : "We couldn't save your week."} Nothing was saved.` })); }
    finally { setBusy(null); }
  }

  const monthSummary = month.proposal;
  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy"><div className="m-eyebrow"><CalendarRange size={13} aria-hidden="true" /> Plan ahead</div><h1 className="m-display">Your month and week</h1>
        <p className="m-muted">Give each project its time for the month, then for the week. When Michael drafts your days, each project stays within what is left of its week. Suggestions come from your project estimates, target dates and availability; nothing is saved until you press Save.</p></div>
    </header>

    <div className="m-life-columns">
      <section className="m-card m-life-section" aria-labelledby="plan-month-title">
        <header><h2 id="plan-month-title">{monthLabel(month.month)}</h2>
          <label className="m-plan-pick"><span className="m-sr-only">Month</span>
            <select className="m-field" value={month.month} disabled={busy !== null} onChange={(event) => void loadMonth(event.target.value)}>
              {months.map((value) => <option key={value} value={value}>{monthLabel(value)}</option>)}
            </select></label>
        </header>
        <p className="m-muted m-plan-summary">
          {month.availabilityConfigured ? `${formatMinutes(monthSummary.capacityMinutes)} of availability left this month. ` : ""}
          Suggested {formatMinutes(monthSummary.allocatedMinutes)} of the {formatMinutes(monthSummary.neededMinutes)} your projects need.
          {monthSummary.overcommitted ? " Your projects need more time than your availability holds, so the most pressing ones come first." : ""}
        </p>
        {!month.availabilityConfigured && <p className="m-muted m-plan-summary">Your weekly availability is not set, so there is no capacity to plan into. <Link href="/calendar">Set it on the calendar</Link>.</p>}
        {busy === "load-month" ? <p className="m-muted">Loading…</p> : <AllocationTable title="Month" rows={monthRows} values={monthValues} used={false}
          onChange={(projectId, value) => { setMonthValues((current) => ({ ...current, [projectId]: value })); setSaved((current) => ({ ...current, month: false })); }}
          saving={busy === "month"} onSave={() => void saveMonth()} onReset={() => setMonthValues(valuesOf(monthRows, false))}
          error={errors.month} saved={saved.month}
          empty={<p className="m-muted">No active project to plan this month. <Link href="/projects">Create a project</Link> with an estimate or estimated tasks.</p>} />}
      </section>

      <section className="m-card m-life-section" aria-labelledby="plan-week-title">
        <header><h2 id="plan-week-title">Week of {weekLabel(week.weekStart)}</h2>
          <label className="m-plan-pick"><span className="m-sr-only">Week</span>
            <select className="m-field" value={week.weekStart} disabled={busy !== null} onChange={(event) => void loadWeek(event.target.value)}>
              {weeks.map((value) => <option key={value} value={value}>{weekLabel(value)}</option>)}
            </select></label>
        </header>
        {week.monthsWithoutPlan.length > 0 && <p className="m-muted m-plan-summary">{week.monthsWithoutPlan.map((value) => monthLabel(value.slice(0, 7))).join(" and ")} {week.monthsWithoutPlan.length === 1 ? "has" : "have"} no saved month yet, so {week.monthsWithoutPlan.length === 1 ? "it adds" : "they add"} nothing to this week. Save the month first.</p>}
        <p className="m-muted m-plan-summary">Suggested {formatMinutes(week.proposal.allocatedMinutes)} for this week, divided from what is left of each project&apos;s month.</p>
        {busy === "load-week" ? <p className="m-muted">Loading…</p> : <AllocationTable title="Week" rows={weekRows} values={weekValues} used
          onChange={(projectId, value) => { setWeekValues((current) => ({ ...current, [projectId]: value })); setSaved((current) => ({ ...current, week: false })); }}
          saving={busy === "week"} onSave={() => void saveWeek()} onReset={() => setWeekValues(valuesOf(weekRows, false))}
          error={errors.week} saved={saved.week}
          empty={<p className="m-muted">Nothing to divide yet: save a month with time for your projects first.</p>} />}
      </section>
    </div>
  </main>;
}
