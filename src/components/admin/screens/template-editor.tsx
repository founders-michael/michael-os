"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Monitor, Save, Send, Smartphone, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Segmented, SelectField } from "@/components/admin/ui/fields";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, Callout, Card } from "@/components/admin/ui/primitives";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { formatDateTime } from "@/lib/admin/format";
import { brokenBraces, EMAIL_COPY_LIMITS, unknownVariables, type EmailCopy } from "@/emails/template-copy";
import type { TemplateDetail } from "@/lib/admin/templates-service";

type Field = keyof EmailCopy;
const FIELDS: ReadonlyArray<{ key: Field; label: string; help?: string; rows?: number }> = [
  { key: "subject", label: "Subject" },
  { key: "preheader", label: "Preheader", help: "The grey text an inbox shows after the subject." },
  { key: "heading", label: "Heading" },
  { key: "body", label: "Body", rows: 8, help: "A blank line starts a new paragraph. Plain text: no HTML." },
  { key: "ctaLabel", label: "Button", help: "Where it leads is set by the app, not here." },
];
export const FIELD_LABEL = Object.fromEntries(FIELDS.map((field) => [field.key, field.label])) as Record<Field, string>;
const same = (a: EmailCopy, b: EmailCopy) => FIELDS.every(({ key }) => a[key] === b[key]);

type Preview = { subject: string; preheader: string; html: string };

/** Asks the server to draw an email, 400 ms after the last change. The newest answer wins. */
export function useEmailPreview(key: string, body: { copy?: EmailCopy; values?: Record<string, string> }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const payload = JSON.stringify(body);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/admin/templates/${key}/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: payload, credentials: "same-origin", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) { setFailed(typeof data?.error === "string" ? data.error : "The preview could not be drawn."); return; }
        setPreview(data as Preview); setFailed(null);
      } catch { if (!controller.signal.aborted) setFailed("The preview could not be drawn. Check your connection."); }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, payload]);
  return { preview, failed };
}

/** An email as an inbox shows it. Sandboxed: no scripts, no navigation, whatever the words are. */
export function EmailPreview({ preview, failed, height = 560 }: { preview: Preview | null; failed: string | null; height?: number }) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  return <div className="adm-stack" style={{ gap: 12 }}>
    <div className="adm-between" style={{ alignItems: "flex-start" }}>
      <div className="adm-mailline" aria-live="polite">{preview ? <><strong>{preview.subject}</strong><span>{preview.preheader}</span></> : <span>Drawing the preview…</span>}</div>
      <Segmented label="Preview size" value={device} onChange={setDevice} options={[{ value: "desktop", label: <><Monitor size={14} aria-hidden="true" /><span className="adm-sr">Desktop</span></> }, { value: "mobile", label: <><Smartphone size={14} aria-hidden="true" /><span className="adm-sr">Mobile</span></> }]} />
    </div>
    {failed && <p className="adm-error-text" role="alert" style={{ margin: 0 }}>{failed}</p>}
    <div className="adm-mailframe" data-device={device}>{preview && <iframe title="Email preview" sandbox="" srcDoc={preview.html} style={{ height }} />}</div>
  </div>;
}

export function TemplateEditor({ template, admins, selfId, canPublish }: { template: TemplateDetail; admins: ReadonlyArray<{ id: string; email: string }>; selfId: string; canPublish: boolean }) {
  const id = useId();
  const { run, pending } = useAdminAction();
  const [saved, setSaved] = useState<EmailCopy>(template.draft?.copy ?? template.live);
  const [copy, setCopy] = useState<EmailCopy>(saved);
  const [hasDraft, setHasDraft] = useState(Boolean(template.draft));
  const [dialog, setDialog] = useState<"publish" | "test" | null>(null);
  const [adminId, setAdminId] = useState(selfId);
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  const last = useRef<Field>("body");
  const { preview, failed } = useEmailPreview(template.key, { copy });
  const dirty = !same(copy, saved);
  const changed = FIELDS.filter(({ key }) => copy[key] !== template.live[key]);
  const problems = useMemo(() => [
    ...FIELDS.filter(({ key }) => !copy[key].trim()).map(({ label }) => `${label} is empty.`),
    ...unknownVariables(copy, template.spec).map((name) => `This email does not have {{${name}}}.`),
    ...(brokenBraces(copy) ? ["There are braces that are not a variable. Write one as {{firstName}}."] : []),
  ], [copy, template.spec]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Puts a variable where the cursor was last, and leaves the cursor after it. */
  function insert(name: string) {
    const field = last.current;
    const input = inputs.current[field];
    const token = `{{${name}}}`;
    const start = input?.selectionStart ?? copy[field].length;
    const end = input?.selectionEnd ?? start;
    const next = copy[field].slice(0, start) + token + copy[field].slice(end);
    if (next.length > EMAIL_COPY_LIMITS[field]) { toast.error(`${FIELD_LABEL[field]} is full.`); return; }
    setCopy({ ...copy, [field]: next });
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(start + token.length, start + token.length); });
  }

  return <div className="adm-grid adm-grid-2 adm-editor">
    <Card title="Words" description={hasDraft ? "You are editing the shared draft. People get the published words until you publish." : `Started from ${template.version ? `version ${template.version}` : "the built-in words"}.`}>
      <div className="adm-stack" style={{ gap: 14 }}>
        {template.draft && hasDraft && <p className="adm-muted" style={{ margin: 0, fontSize: 12.5 }}>Draft saved by {template.draft.by}, {formatDateTime(template.draft.at)}.</p>}
        {FIELDS.map(({ key, label, help, rows }) => {
          const common = {
            id: `${id}-${key}`, value: copy[key], maxLength: EMAIL_COPY_LIMITS[key], disabled: !canPublish, "aria-describedby": `${id}-${key}-note`,
            onFocus: () => { last.current = key; },
            onChange: (event: { target: { value: string } }) => setCopy({ ...copy, [key]: event.target.value }),
          };
          return <div className="adm-field" key={key}>
            <label htmlFor={common.id}>{label}</label>
            {rows ? <textarea {...common} rows={rows} className="adm-textarea" ref={(node) => { inputs.current[key] = node; }} /> : <input {...common} type="text" className="adm-input" ref={(node) => { inputs.current[key] = node; }} />}
            <span className="adm-help" id={`${id}-${key}-note`}>{help ? `${help} ` : ""}{copy[key].length}/{EMAIL_COPY_LIMITS[key]}</span>
          </div>;
        })}
        {problems.length > 0 && <Callout tone="warn" title="Fix before publishing"><ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></Callout>}
        <div className="adm-row">
          <Guarded allowed={canPublish} permission="templates.publish" label="Save draft">
            <button type="button" className="adm-btn" disabled={pending || !dirty} onClick={async () => {
              const result = await run(`/api/admin/templates/${template.key}/draft`, { method: "PUT", body: copy, success: "Draft saved." });
              if (!result.ok) { toast.error(result.error); return; }
              setSaved(copy); setHasDraft(true);
            }}><Save aria-hidden="true" />Save draft</button>
          </Guarded>
          <Guarded allowed={canPublish} permission="templates.publish" label="Publish">
            <button type="button" className="adm-btn adm-btn-primary" disabled={pending || changed.length === 0 || problems.length > 0} onClick={() => setDialog("publish")}><Upload aria-hidden="true" />Publish</button>
          </Guarded>
          <button type="button" className="adm-btn" disabled={pending || problems.length > 0} onClick={() => setDialog("test")}><Send aria-hidden="true" />Send a test</button>
          {canPublish && (dirty || hasDraft) && <button type="button" className="adm-btn adm-btn-ghost" disabled={pending} onClick={async () => {
            if (hasDraft) {
              const result = await run(`/api/admin/templates/${template.key}/draft`, { method: "DELETE", success: "Draft discarded." });
              if (!result.ok && result.status !== 404) { toast.error(result.error); return; }
            }
            setSaved(template.live); setCopy(template.live); setHasDraft(false);
          }}><Trash2 aria-hidden="true" />Discard</button>}
        </div>
      </div>
    </Card>

    <div className="adm-stack">
      <Card title="Variables" description={canPublish ? "Click one to insert it where your cursor was." : "What this email can fill in."}>
        <ul className="adm-variables">{template.spec.variables.map((variable) => <li key={variable.name}>
          <button type="button" className="adm-btn adm-btn-sm adm-mono" disabled={!canPublish} onMouseDown={(event) => event.preventDefault()} onClick={() => insert(variable.name)}>{`{{${variable.name}}}`}</button>
          <span>{variable.description}<small>For example: {variable.sample}</small></span>
        </li>)}</ul>
        {template.spec.adds && <p className="adm-muted" style={{ margin: "12px 0 0", fontSize: 12.5 }}>Always added by the app: {template.spec.adds}.</p>}
      </Card>
      <Card title="Preview" description="With made-up details."><EmailPreview preview={preview} failed={failed} /></Card>
    </div>

    <ConfirmDialog open={dialog === "publish"} onOpenChange={(open) => { if (!open) setDialog(null); }} title={`Publish ${template.spec.name}, version ${template.version + 1}`} confirmLabel="Publish"
      description={template.spec.live ? "Every email of this kind sent from now on uses these words." : "Nothing sends this email yet. The words are ready for when something does."}
      consequences={changed.map(({ label }) => `${label} changes`)}
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/templates/${template.key}/publish`, { body: { copy, reason, expectedVersion: template.version }, success: "Published." });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={dialog === "test"} onOpenChange={(open) => { if (!open) setDialog(null); }} title="Send a test" confirmLabel="Send" requireReason={false}
      description="Sends the words in the editor, with made-up details. A test goes to administrators only."
      onConfirm={async () => {
        const result = await run<{ accepted: boolean }>(`/api/admin/templates/${template.key}/test`, { body: { adminId, copy }, refresh: false });
        if (!result.ok) return result.error;
        if (!result.data.accepted) return "The email was not accepted. Check Integrations → Resend, and that the address can receive mail.";
        toast.success("Test sent.");
        return null;
      }}>
      <SelectField label="To" value={adminId} onChange={setAdminId} options={admins.map((admin) => ({ value: admin.id, label: admin.id === selfId ? `${admin.email} (you)` : admin.email }))} />
    </ConfirmDialog>
  </div>;
}

export function TemplateHistory({ template, canPublish }: { template: TemplateDetail; canPublish: boolean }) {
  const { run } = useAdminAction();
  const [target, setTarget] = useState<number | null>(null);
  const restore = (version: number, label: string) => <Guarded allowed={canPublish} permission="templates.publish" label="Restore"><button type="button" className="adm-btn adm-btn-sm" aria-label={`Restore ${label}`} onClick={() => setTarget(version)}>Restore</button></Guarded>;
  return <>
    <ol className="adm-timeline" style={{ paddingTop: 14 }}>
      {template.history.map((row) => <li key={row.version} data-tone={row.live ? "ok" : undefined}>
        <div className="adm-between" style={{ alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <p><strong>Version {row.version}</strong> {row.live && <Badge tone="ok" dot>Live</Badge>}</p>
            <p>{row.reason}</p>
            <p className="adm-ink2" style={{ fontSize: 12.5 }}>Changed: {row.changed.map((field) => FIELD_LABEL[field].toLowerCase()).join(", ") || "nothing"}</p>
            <details className="adm-ink2" style={{ fontSize: 12.5, margin: "4px 0" }}><summary>Read these words</summary><p style={{ whiteSpace: "pre-wrap", margin: "6px 0" }}><strong>{row.copy.subject}</strong>{`\n${row.copy.heading}\n\n${row.copy.body}\n\n[${row.copy.ctaLabel}]`}</p></details>
            <time dateTime={row.at}>{formatDateTime(row.at)} · {row.by}</time>
          </div>
          {!row.live && restore(row.version, `version ${row.version}`)}
        </div>
      </li>)}
      <li><div className="adm-between" style={{ alignItems: "flex-start" }}><div><p><strong>Built-in words</strong> {template.version === 0 && <Badge tone="ok" dot>Live</Badge>}</p><p>What MichaelOS came with.</p></div>{template.version > 0 && restore(0, "the built-in words")}</div></li>
    </ol>
    {target !== null && <ConfirmDialog open onOpenChange={(open) => { if (!open) setTarget(null); }} title={target === 0 ? "Restore the built-in words" : `Restore version ${target}`} tone="danger" phrase={confirmPhrases.rollback(target)} confirmLabel="Restore"
      description="Publishes those words as a new version. Nothing in the history is changed, and the shared draft is discarded."
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/templates/${template.key}/restore`, { body: { version: target, reason, confirmation }, success: "Restored." });
        return result.ok ? null : result.error;
      }} />}
  </>;
}
