"use client";

/**
 * Settings → Notifications → Product news: announcements about MichaelOS
 * itself, which are not reminders and have their own switches. Email is off
 * until the person turns it on. Each change waits for the server.
 */
import { useId, useState } from "react";
import { Bell, LoaderCircle, Mail, Megaphone } from "lucide-react";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";
import type { NewsPreference } from "@/lib/notification-service";

const ROWS = [
  { key: "inApp", icon: Bell, label: "In the app", detail: "Announcements appear under the bell." },
  { key: "email", icon: Mail, label: "By email", detail: "Off unless you turn it on here." },
] as const;

export default function NewsSettings({ initial }: { initial: NewsPreference }) {
  const id = useId();
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState<keyof NewsPreference | null>(null);
  const [error, setError] = useState("");

  async function toggle(key: keyof NewsPreference) {
    setBusy(key); setError("");
    const result = await requestJson<{ news: NewsPreference }>("/api/account/notifications/news", { method: "PUT", body: JSON.stringify({ ...saved, [key]: !saved[key] }) });
    setBusy(null);
    if (!result.ok) { setError(result.error); return; }
    setSaved(result.data.news);
    notify.success("Notification settings saved");
  }

  return <section className="settings-section" aria-labelledby={`${id}-heading`}>
    <div className="settings-section-heading">
      <span className="settings-section-icon"><Megaphone size={17} aria-hidden="true" /></span>
      <div><h2 id={`${id}-heading`}>Product news</h2><p>New features and changes to MichaelOS. Separate from your reminders.</p></div>
    </div>
    <div className="m-notify-channel"><ul className="m-notify-list" aria-label="Product news by channel">
      {ROWS.map(({ key, icon: Icon, label, detail }) => <li key={key} className="m-notify-row m-notify-main">
        <span className="m-notify-icon"><Icon size={16} aria-hidden="true" /></span>
        <div><strong id={`${id}-${key}`}>{label}</strong><small>{detail}</small></div>
        <button type="button" role="switch" aria-checked={saved[key]} aria-labelledby={`${id}-${key}`} className={`m-switch${saved[key] ? " m-on" : ""}`} disabled={busy !== null} onClick={() => void toggle(key)}>
          {busy === key ? <LoaderCircle className="spin" size={14} aria-hidden="true" /> : <span className="m-switch-knob" aria-hidden="true" />}
        </button>
      </li>)}
    </ul></div>
    {error && <p className="settings-error" role="alert">{error}</p>}
  </section>;
}
