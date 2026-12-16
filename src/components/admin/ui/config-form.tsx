"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { Badge, SettingRow } from "@/components/admin/ui/primitives";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Guarded } from "@/components/admin/ui/locked";
import { Switch } from "@/components/admin/ui/switch";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { printConfigValue, type ConfigChange } from "@/lib/admin/config-diff";
import { formatDateTime } from "@/lib/admin/format";
import type { AdminPermission } from "@/lib/admin/permissions";

export type ConfigValue = string | number | boolean;
export type ConfigField = { key: string; title: string; description: string; badge?: ReactNode } & (
  | { type: "text" | "email" | "time"; maxLength?: number }
  | { type: "textarea"; maxLength: number; minLength?: number }
  | { type: "number"; min: number; max: number; suffix?: string }
  /** A slider with the exact number beside it, for thresholds. */
  | { type: "range"; min: number; max: number; step: number; suffix: string }
  | { type: "switch" }
  | { type: "select"; options: ReadonlyArray<{ value: string; label: string }> });

/**
 * Settings edited together and published as one version. Edits stay in the
 * page until Publish; the bar at the bottom says how many there are and lets
 * them be discarded. The server re-validates everything.
 */
export function ConfigForm({ fields, values, version, endpoint, allowed, permission, children, note }: {
  fields: readonly ConfigField[]; values: Record<string, ConfigValue>; version: number; endpoint: string; allowed: boolean; permission: AdminPermission; children?: ReactNode; note?: string;
}) {
  const [draft, setDraft] = useState<Record<string, ConfigValue>>({});
  const [confirming, setConfirming] = useState(false);
  const { run } = useAdminAction();
  const changed = Object.keys(draft).filter((key) => draft[key] !== values[key]);
  const dirty = changed.length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return <>
    {fields.map((field) => <SettingRow key={field.key} title={field.title} description={field.description} badge={field.badge}>
      <FieldControl field={field} value={draft[field.key] ?? values[field.key]!} disabled={!allowed} onChange={(value) => setDraft((was) => ({ ...was, [field.key]: value }))} />
    </SettingRow>)}
    {children}
    {!allowed && <div className="adm-setting"><p className="adm-muted">You can read these settings. Changing them needs {permission}.</p><Guarded allowed={false} permission={permission} label="Publish settings"><span /></Guarded></div>}
    {dirty && <div className="adm-savebar" role="region" aria-label="Unsaved changes">
      <span aria-live="polite">{changed.length} unsaved {changed.length === 1 ? "change" : "changes"}</span>
      <button type="button" className="adm-btn" onClick={() => setDraft({})}>Discard</button>
      <button type="button" className="adm-btn adm-btn-primary" onClick={() => setConfirming(true)}>Review and publish</button>
    </div>}
    <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={`Publish as version ${version + 1}`} description={note ?? "Every user gets the new values within seconds. You can roll back from Versions."} confirmLabel="Publish"
      consequences={changed.map((key) => `${fields.find((field) => field.key === key)?.title ?? key}: ${printConfigValue(values[key])} → ${printConfigValue(draft[key])}`)}
      onConfirm={async ({ reason }) => {
        const result = await run(endpoint, { body: { changes: Object.fromEntries(changed.map((key) => [key, draft[key]])), reason, expectedVersion: version }, success: "Published." });
        if (!result.ok) return result.error;
        setDraft({});
        return null;
      }} />
  </>;
}

function FieldControl({ field, value, onChange, disabled }: { field: ConfigField; value: ConfigValue; onChange: (value: ConfigValue) => void; disabled: boolean }) {
  const id = useId();
  if (field.type === "switch") return <Switch checked={value === true} onChange={onChange} label={field.title} disabled={disabled} />;
  const label = <label htmlFor={id} className="adm-sr">{field.title}</label>;
  if (field.type === "select") return <>{label}<select id={id} className="adm-select" value={String(value)} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
    {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select></>;
  if (field.type === "textarea") return <>{label}<textarea id={id} className="adm-textarea" style={{ width: "min(420px, 100%)" }} value={String(value)} maxLength={field.maxLength} minLength={field.minLength} disabled={disabled} onChange={(event) => onChange(event.target.value)} /></>;
  if (field.type === "number") return <>{label}<input id={id} type="number" className="adm-input" min={field.min} max={field.max} step={1} value={String(value)} disabled={disabled}
    onChange={(event) => { const next = event.target.valueAsNumber; if (Number.isFinite(next)) onChange(Math.round(next)); }}
    aria-invalid={Number(value) < field.min || Number(value) > field.max} />{field.suffix && <span className="adm-muted">{field.suffix}</span>}</>;
  if (field.type === "range") return <>{label}
    <input type="range" className="adm-range" min={field.min} max={field.max} step={field.step} value={Number(value)} disabled={disabled} aria-label={`${field.title}, slider`} aria-valuetext={`${value} ${field.suffix}`} onChange={(event) => onChange(event.target.valueAsNumber)} />
    <input id={id} type="number" className="adm-input adm-num" min={field.min} max={field.max} value={String(value)} disabled={disabled} onChange={(event) => { const next = event.target.valueAsNumber; if (Number.isFinite(next)) onChange(Math.min(field.max, Math.max(field.min, Math.round(next)))); }} />
    <span className="adm-muted">{field.suffix}</span></>;
  return <>{label}<input id={id} type={field.type} className="adm-input" maxLength={field.maxLength ?? 320} value={String(value)} disabled={disabled} onChange={(event) => onChange(event.target.value)} /></>;
}

/**
 * A switch whose effect reaches every user at once. It never moves until the
 * server has published the change: turning it asks for a reason and the exact
 * phrase first.
 */
export function GuardedSwitch({ title, description, checked, change, phrase, consequences, confirmTitle, confirmLabel, danger, endpoint = "/api/admin/settings", allowed, permission, badge }: {
  title: string; description: ReactNode; checked: boolean; change: Record<string, unknown>; phrase: string; consequences: readonly string[]; confirmTitle: string; confirmLabel: string;
  danger: boolean; endpoint?: string; allowed: boolean; permission: AdminPermission; badge?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { run } = useAdminAction();
  return <SettingRow title={title} description={description} badge={badge}>
    <Guarded allowed={allowed} permission={permission} label={`Change ${title}`}><Switch checked={checked} onChange={() => setOpen(true)} label={title} /></Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} title={confirmTitle} tone={danger ? "danger" : "primary"} consequences={consequences} phrase={phrase} confirmLabel={confirmLabel}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(endpoint, { body: { changes: change, reason, confirmation }, success: "Published." });
        return result.ok ? null : result.error;
      }} />
  </SettingRow>;
}

export type ConfigVersionRow = { version: number; reason: string; publishedAt: string; publishedBy: string; changes: ConfigChange[]; live: boolean };

/** Every published version, newest first: what changed, who, why — and a rollback, which publishes the old values as a new version. */
export function VersionHistory({ rows, endpoint, allowed, permission }: { rows: readonly ConfigVersionRow[]; endpoint: string; allowed: boolean; permission: AdminPermission }) {
  const [target, setTarget] = useState<ConfigVersionRow | null>(null);
  const { run } = useAdminAction();
  return <>
    <ol className="adm-timeline" style={{ paddingTop: 14 }}>
      {rows.map((row) => <li key={row.version} data-tone={row.live ? "ok" : undefined}>
        <div className="adm-between" style={{ alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <p><strong>Version {row.version}</strong> {row.live && <Badge tone="ok" dot>Live</Badge>}</p>
            <p>{row.reason}</p>
            <ul className="adm-ink2" style={{ margin: "4px 0", padding: 0, listStyle: "none", fontSize: 12.5 }}>
              {row.changes.map((change) => <li key={change.key} style={{ all: "unset", display: "block" }}><span className="adm-mono">{change.key}</span>: <s className="adm-muted">{change.before}</s> → {change.after}</li>)}
            </ul>
            <time dateTime={row.publishedAt}>{formatDateTime(row.publishedAt)} · {row.publishedBy}</time>
          </div>
          {!row.live && <Guarded allowed={allowed} permission={permission} label="Roll back">
            <button type="button" className="adm-btn adm-btn-sm" onClick={() => setTarget(row)} aria-label={`Roll back to version ${row.version}`}><RotateCcw aria-hidden="true" />Roll back</button>
          </Guarded>}
        </div>
      </li>)}
    </ol>
    {target && <ConfirmDialog open onOpenChange={(open) => { if (!open) setTarget(null); }} title={`Roll back to version ${target.version}`} tone="danger" phrase={confirmPhrases.rollback(target.version)} confirmLabel="Roll back"
      description={`Publishes the values of version ${target.version} as a new version. Nothing in the history is changed.`}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(endpoint, { body: { version: target.version, reason, confirmation }, success: `Rolled back to version ${target.version}.` });
        return result.ok ? null : result.error;
      }} />}
  </>;
}
