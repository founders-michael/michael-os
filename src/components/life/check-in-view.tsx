"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, Check, ClipboardCheck, LoaderCircle } from "lucide-react";
import type { CheckIn } from "@/lib/accountability-model";
import { CHECK_IN_MODE_LABELS, CHECK_IN_MODES, MAX_PAUSE_DAYS, type CheckInMode, type CheckInSettings } from "@/lib/check-in-schedule";
import { WEEKDAY_NAMES } from "@/lib/digest-schedule";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";

/**
 * The accountability check-in (PR 3, Feature E): what happened — facts from your reviews — and, apart from it,
 * what might come next. The settings beside it decide whether and when the bell brings one: off, daily, weekly or
 * both, paused until a date, or hidden from the bell. Saving waits for the server, which computes the next time.
 */
type SettingsReply = { settings: CheckInSettings; next: { at: string; period: "daily" | "weekly"; day: string } | null; timeZone: string };

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export default function CheckInView({ checkIn, today, initialSettings }: { checkIn: CheckIn; today: string; initialSettings: SettingsReply }) {
  const [settings, setSettings] = useState(initialSettings.settings);
  const [next, setNext] = useState(initialSettings.next);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(change: Partial<CheckInSettings>) {
    const body = { ...settings, ...change };
    setSaving(true); setError("");
    const result = await requestJson<SettingsReply>("/api/check-ins/settings", { method: "PUT", body: JSON.stringify(body) });
    setSaving(false);
    if (!result.ok) { setError(result.error); return; }
    setSettings(result.data.settings); setNext(result.data.next);
    notify.success("Check-in settings saved");
  }

  const nextLabel = next ? new Intl.DateTimeFormat("en-US", { timeZone: initialSettings.timeZone, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(next.at)) : null;
  const other = checkIn.period === "daily" ? { label: "This week", href: `/check-in?period=weekly&date=${today}` } : { label: "Today", href: `/check-in?period=daily&date=${today}` };

  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy"><div className="m-eyebrow"><ClipboardCheck size={13} aria-hidden="true" /> Check-in</div><h1 className="m-display">{checkIn.title}</h1>
        <p className="m-muted">What happened, from your tasks, habits, goals and focus sessions — then, separately, what might come next. Nothing here changes anything on its own.</p></div>
      <Link className="m-btn" href={other.href}>{other.label}</Link>
    </header>

    <div className="m-life-columns">
      <div className="m-checkin-main">
        <section className="m-card m-life-section" aria-labelledby="checkin-facts-title">
          <header><h2 id="checkin-facts-title">What happened</h2><span className="m-chip">Facts</span></header>
          <dl className="m-forecast-evidence">{checkIn.facts.map((fact) => <div key={fact.key}><dt>{fact.label}</dt><dd>{fact.value}{fact.detail ? <small className="m-muted"> {fact.detail}</small> : null}</dd></div>)}</dl>
          {checkIn.stillOpen.length > 0 && <div><h3 className="m-forecast-h">Still open</h3><ul className="m-forecast-list">{checkIn.stillOpen.map((task, index) => <li key={`${task.title}-${index}`}>{task.title}{task.dueDate ? <small className="m-muted"> · due {task.dueDate}</small> : null}</li>)}</ul></div>}
          {checkIn.changes.length > 0 && <div><h3 className="m-forecast-h">Changes</h3><ul className="m-forecast-list">{checkIn.changes.map((item) => <li key={item}>{item}</li>)}</ul></div>}
          {checkIn.blockers.length > 0 && <div><h3 className="m-forecast-h">Blockers</h3><ul className="m-forecast-list">{checkIn.blockers.map((item) => <li key={item}>{item}</li>)}</ul></div>}
          {(checkIn.progress.goals.length > 0 || checkIn.progress.projects.length > 0) && <div><h3 className="m-forecast-h">Progress</h3><ul className="m-forecast-list">
            {checkIn.progress.goals.map((goal) => <li key={`goal-${goal.title}`}>Goal: {goal.title} — {goal.progress}%{goal.targetDate ? <small className="m-muted"> · target {goal.targetDate}</small> : null}</li>)}
            {checkIn.progress.projects.map((project) => <li key={project.id}>Project: <Link href={`/projects/${project.id}`}>{project.name}</Link> — {project.percent === null ? "no measure yet" : `${project.percent}%`}{project.overdue ? <small className="m-muted"> · past its target date</small> : null}</li>)}
          </ul></div>}
        </section>

        <section className="m-card m-life-section" aria-labelledby="checkin-next-title">
          <header><h2 id="checkin-next-title">What might come next</h2><span className="m-chip m-chip-ai">Suggestions</span></header>
          {checkIn.suggestions.length ? <ul className="m-whatif-alternatives">{checkIn.suggestions.map((item) => <li key={item.text}><div className="m-life-grow"><span>{item.text}</span></div><Link className="m-btn m-btn-sm" href={item.href} aria-label={`Open: ${item.text}`}><ArrowRight size={14} aria-hidden="true" /></Link></li>)}</ul>
            : <p className="m-muted">Nothing to suggest right now.</p>}
          <p className="m-muted m-forecast-small">{checkIn.suggestionsNote}</p>
        </section>
      </div>

      <section className="m-card m-life-section" aria-labelledby="checkin-settings-title">
        <header><h2 id="checkin-settings-title">Check-ins</h2></header>
        <p className="m-muted m-forecast-small">{settings.mode === "OFF" ? "Off: no check-in arrives. You can still open this page." : settings.pausedUntil ? `Paused through ${settings.pausedUntil}.` : nextLabel ? `Next one ${nextLabel}.` : ""}</p>
        <form className="m-life-form" onSubmit={(event) => { event.preventDefault(); void save({}); }}>
          <label className="m-life-wide">How often<select className="m-field" value={settings.mode} onChange={(event) => setSettings({ ...settings, mode: event.target.value as CheckInMode })}>
            {CHECK_IN_MODES.map((mode) => <option key={mode} value={mode}>{CHECK_IN_MODE_LABELS[mode]}</option>)}</select></label>
          {(settings.mode === "DAILY" || settings.mode === "BOTH") && <label>Daily at<input className="m-field" type="time" value={settings.dailyTime} onChange={(event) => setSettings({ ...settings, dailyTime: event.target.value })} /></label>}
          {(settings.mode === "WEEKLY" || settings.mode === "BOTH") && <>
            <label>Weekly on<select className="m-field" value={settings.weekday} onChange={(event) => setSettings({ ...settings, weekday: Number(event.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7].map((day) => <option key={day} value={day}>{WEEKDAY_NAMES[day]}</option>)}</select></label>
            <label>at<input className="m-field" type="time" value={settings.weeklyTime} onChange={(event) => setSettings({ ...settings, weeklyTime: event.target.value })} /></label>
          </>}
          <label className="m-knowledge-check m-life-wide"><input type="checkbox" checked={settings.inApp} onChange={(event) => setSettings({ ...settings, inApp: event.target.checked })} />Show check-ins in the bell</label>
          <div className="m-life-wide m-whatif-actions">
            <button className="m-btn m-btn-p" type="submit" disabled={saving}>{saving ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}Save</button>
          </div>
        </form>
        {settings.mode !== "OFF" && <div className="m-whatif-actions">
          {settings.pausedUntil
            ? <button className="m-btn m-btn-sm" type="button" disabled={saving} onClick={() => void save({ pausedUntil: null })}>Resume check-ins</button>
            : <>
              <button className="m-btn m-btn-sm" type="button" disabled={saving} onClick={() => void save({ pausedUntil: addDays(today, 6) })}>Pause for a week</button>
              <label className="m-forecast-small m-muted">or until <input className="m-field" type="date" min={today} max={addDays(today, MAX_PAUSE_DAYS)} onChange={(event) => { if (event.target.value) void save({ pausedUntil: event.target.value }); }} /></label>
            </>}
        </div>}
        <small className="m-muted">Check-ins arrive in the app only. Times are on your clock ({initialSettings.timeZone}).</small>
        {error && <p className="m-life-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {error}</p>}
      </section>
    </div>
  </main>;
}
