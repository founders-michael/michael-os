"use client";

import { useState } from "react";
import { ChevronDown, LineChart } from "lucide-react";
import { FORECAST_STATUS_LABELS, type GoalForecast } from "@/lib/goal-forecast-model";

/**
 * A goal's forecast (PR 3, Feature A), loaded only when the user opens it — never on page load. Every figure
 * carries its kind (measured, estimated, assumed, stated), and the assumptions form changes only this answer:
 * nothing is saved.
 */
const KIND_LABELS = { measured: "Measured", estimated: "Estimate", assumed: "Your assumption", stated: "You set" } as const;

export function GoalForecastPanel({ goalId, goalTitle }: { goalId: string; goalTitle: string }) {
  const [open, setOpen] = useState(false);
  const [forecast, setForecast] = useState<GoalForecast | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pace, setPace] = useState("");
  const [target, setTarget] = useState("");

  async function load(assumptions?: { weeklyPace?: string; targetDate?: string }) {
    setLoading(true); setError("");
    const query = new URLSearchParams();
    if (assumptions?.weeklyPace) query.set("weeklyPace", assumptions.weeklyPace);
    if (assumptions?.targetDate) query.set("targetDate", assumptions.targetDate);
    try {
      const response = await fetch(`/api/goals/${encodeURIComponent(goalId)}/forecast${query.size ? `?${query}` : ""}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({})) as { forecast?: GoalForecast; error?: string };
      if (!response.ok || !data.forecast) throw new Error(data.error || "We couldn't forecast this goal.");
      setForecast(data.forecast);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "We couldn't forecast this goal."); }
    finally { setLoading(false); }
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !forecast && !loading) void load();
  }

  const assumed = Boolean(pace || target);
  return <section className="m-forecast" aria-label={`Forecast for ${goalTitle}`}>
    <button type="button" className="m-forecast-toggle" aria-expanded={open} onClick={toggle}>
      <LineChart size={14} aria-hidden="true" /><span>Forecast</span>
      {forecast && <span className={`m-chip m-forecast-status m-forecast-${forecast.status}`}>{FORECAST_STATUS_LABELS[forecast.status]}</span>}
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div className="m-forecast-body">
      {loading && !forecast && <p className="m-muted" role="status">Reading your progress…</p>}
      {error && <p className="m-life-error" role="alert">{error}</p>}
      {forecast && <>
        <dl className="m-forecast-evidence">
          {forecast.evidence.map((item) => <div key={item.label}>
            <dt>{item.label} <span className={`m-forecast-kind m-forecast-kind-${item.kind}`}>{KIND_LABELS[item.kind]}</span></dt>
            <dd>{item.value}</dd>
          </div>)}
        </dl>
        {forecast.range && <p className="m-forecast-range"><strong>Likely between {forecast.range.earliest} and {forecast.range.latest ?? "no later bound yet"}.</strong> <span className="m-muted">{forecast.range.basis}</span></p>}
        {forecast.insufficient.length > 0 && <div className="m-forecast-note"><strong>Not enough data for every figure</strong><ul>{forecast.insufficient.map((line) => <li key={line}>{line}</li>)}</ul></div>}
        {forecast.risks.length > 0 && <div><h3 className="m-forecast-h">Risks</h3><ul className="m-forecast-list">{forecast.risks.map((risk) => <li key={risk.code}>{risk.text}</li>)}</ul></div>}
        {forecast.adjustments.length > 0 && <div><h3 className="m-forecast-h">Suggested adjustments</h3><ul className="m-forecast-list">{forecast.adjustments.map((item) => <li key={item.code}>{item.text}</li>)}</ul></div>}
        <p className="m-muted m-forecast-small">{forecast.habitAdherence.reason}</p>
        <form className="m-forecast-assume" onSubmit={(event) => { event.preventDefault(); void load({ weeklyPace: pace, targetDate: target }); }}>
          <span className="m-muted">Try different assumptions (nothing is saved):</span>
          {forecast.basis !== "manual" && <label>{forecast.basis === "tasks" ? "Tasks" : "Milestones"} a week
            <input className="m-field" type="number" inputMode="decimal" min={0.1} max={100} step={0.5} value={pace} onChange={(event) => setPace(event.target.value)} /></label>}
          <label>Target date<input className="m-field" type="date" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
          <button type="submit" className="m-btn" disabled={loading}>Recalculate</button>
          {assumed && <button type="button" className="m-btn m-btn-g" disabled={loading} onClick={() => { setPace(""); setTarget(""); void load(); }}>Use my data only</button>}
        </form>
      </>}
    </div>}
  </section>;
}
