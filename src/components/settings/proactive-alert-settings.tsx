"use client";

/**
 * Settings → Notifications → Alerts (PR 3, Feature H): whether proactive alerts run, when, which triggers are
 * muted, and whether the bell shows them. Below the settings, "Right now" lists what the rules find on the
 * user's records at this moment — each with the figures it fired on and its action — and what the job would do
 * with it. The rules are deterministic (proactive-model.ts); nothing here asks a model. Saving waits for the
 * server, which works out the next evaluation on the user's clock, outside their sleep hours.
 */
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { BellRing, LoaderCircle, RefreshCw } from "lucide-react";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";
import { inQuietHours, PROACTIVE_TRIGGER_LABELS, PROACTIVE_TRIGGERS, type AlertSettings, type ProactiveAlert, type ProactiveTrigger, type SleepHours } from "@/lib/proactive-model";

type SettingsResponse = { settings: AlertSettings; sleep: SleepHours; timeZone: string; next: string | null };
type PreviewAlert = ProactiveAlert & { status: "muted" | "sent" | "would_send" | "over_limit" };
type PreviewResponse = SettingsResponse & { alerts: PreviewAlert[]; sentToday: number; maxPerDay: number };

const statusWords = (maxPerDay: number): Record<PreviewAlert["status"], string> => ({
  muted: "Muted — won't be sent",
  sent: "Already sent",
  would_send: "Will be sent at the next check",
  over_limit: `Held back: at most ${maxPerDay} ${maxPerDay === 1 ? "alert" : "alerts"} a day`,
});

function nextWords(next: string | null, timeZone: string) {
  if (!next) return "No alert checks are scheduled.";
  const when = new Intl.DateTimeFormat(undefined, { timeZone, weekday: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(next));
  return `Next check: ${when}.`;
}

export default function ProactiveAlertSettings({ initial }: { initial: PreviewResponse }) {
  const id = useId();
  const [saved, setSaved] = useState<SettingsResponse>(initial);
  const [draft, setDraft] = useState(initial.settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(initial);
  const [previewError, setPreviewError] = useState("");
  const [checking, setChecking] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved.settings);
  const set = (patch: Partial<AlertSettings>) => { setDraft((current) => ({ ...current, ...patch })); setError(""); };
  const toggleMute = (trigger: ProactiveTrigger, on: boolean) => set({ muted: on ? draft.muted.filter((item) => item !== trigger) : [...draft.muted, trigger] });

  const check = useCallback(async () => {
    setChecking(true); setPreviewError("");
    const result = await requestJson<PreviewResponse>("/api/alerts");
    setChecking(false);
    if (!result.ok) { setPreviewError(result.error); return; }
    setPreview(result.data);
  }, []);

  async function save() {
    setBusy(true); setError("");
    const result = await requestJson<SettingsResponse>("/api/alerts/settings", { method: "PUT", body: JSON.stringify(draft) });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setSaved(result.data); setDraft(result.data.settings);
    notify.success("Alert settings saved");
    void check();
  }

  const { sleep, timeZone } = saved;
  return <section className="settings-section m-digest" aria-labelledby={`${id}-heading`}>
    <div className="settings-section-heading">
      <span className="settings-section-icon"><BellRing size={17} aria-hidden="true" /></span>
      <div>
        <h2 id={`${id}-heading`}>Alerts</h2>
        <p>Heads-ups worked out from your own tasks, calendar, habits and goals: once a day, at most {initial.maxPerDay}, never between {sleep.bedtime} and {sleep.wakeUpTime} (your sleep hours in your profile). In the app only. Times are in {timeZone}.</p>
      </div>
    </div>

    <div className="m-digest-block">
      <div className="m-digest-fields">
        <label className="m-knowledge-check"><input type="checkbox" checked={draft.enabled} disabled={busy} onChange={(event) => set({ enabled: event.target.checked })} /> Alerts on</label>
        {draft.enabled && <label>Check at<input className="m-field" type="time" value={draft.time} disabled={busy} onChange={(event) => set({ time: event.target.value })} /></label>}
        {draft.enabled && <label className="m-knowledge-check"><input type="checkbox" checked={draft.inApp} disabled={busy} onChange={(event) => set({ inApp: event.target.checked })} /> Show in the bell</label>}
      </div>
      {draft.enabled && <small className="m-muted">{nextWords(saved.next, timeZone)}{inQuietHours(draft.time, sleep) ? " That time falls in your sleep hours, so the check runs at wake-up instead." : ""}</small>}
    </div>

    {draft.enabled && <div className="m-digest-block">
      <h3>What to watch</h3>
      <ul className="m-alert-triggers">
        {PROACTIVE_TRIGGERS.map((trigger) => <li key={trigger}>
          <label className="m-knowledge-check">
            <input type="checkbox" checked={!draft.muted.includes(trigger)} disabled={busy} onChange={(event) => toggleMute(trigger, event.target.checked)} />
            <span><strong>{PROACTIVE_TRIGGER_LABELS[trigger].label}</strong><small className="m-muted">{PROACTIVE_TRIGGER_LABELS[trigger].description}</small></span>
          </label>
        </li>)}
      </ul>
    </div>}

    {error && <p className="settings-error" role="alert">{error}</p>}
    <div className="settings-save-row">
      <button type="button" className="m-btn m-btn-g" disabled={!dirty || busy} onClick={() => { setDraft(saved.settings); setError(""); }}>Cancel</button>
      <button type="button" className="settings-save-button" disabled={!dirty || busy} onClick={() => void save()}>{busy ? <><LoaderCircle className="spin" size={16} aria-hidden="true" />Saving…</> : "Save alerts"}</button>
    </div>

    <div className="m-digest-block" aria-live="polite">
      <div className="m-alert-now-head">
        <h3>Right now</h3>
        <button type="button" className="m-btn m-btn-g" disabled={checking} onClick={() => void check()}>
          {checking ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />} Check again
        </button>
      </div>
      {previewError && <p className="settings-error" role="alert">{previewError}</p>}
      {preview && preview.alerts.length === 0 && <p className="m-muted">Nothing to flag on your records at the moment.</p>}
      {preview && preview.alerts.length > 0 && <ul className="m-alert-list">
        {preview.alerts.map((alert) => <li key={alert.key} className="m-card m-alert-item">
          <strong>{alert.title}</strong>
          <p>{alert.body}</p>
          <dl className="m-alert-why">
            {alert.why.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value} <span className="m-muted">({item.kind})</span></dd></div>)}
          </dl>
          <div className="m-alert-foot">
            <Link className="m-btn m-btn-g" href={alert.action.href}>{alert.action.label}</Link>
            <small className="m-muted">{statusWords(initial.maxPerDay)[alert.status]}</small>
          </div>
        </li>)}
      </ul>}
    </div>
  </section>;
}
