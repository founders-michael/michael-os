"use client";

import { useId, useState, type ReactNode } from "react";
import { Dialog } from "radix-ui";
import { OctagonAlert, ShieldAlert, X } from "lucide-react";
import { phraseMatches } from "@/lib/admin/confirmations";

export type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  /** What will happen, one line each. */
  consequences?: readonly string[];
  confirmLabel: string;
  tone?: "primary" | "danger";
  /** A sensitive action needs a reason; it is sent to the server and stored in the audit row. */
  requireReason?: boolean;
  /** When the required text is not a reason but part of the record (an incident's impact). */
  reasonLabel?: string;
  reasonHint?: string;
  reasonPlaceholder?: string;
  /** A destructive action also needs this phrase typed exactly. */
  phrase?: string;
  /** Extra fields (a duration, a ticket id); rendered above the reason. */
  children?: ReactNode;
  /** A wider dialog, for a form (a permission list). */
  wide?: boolean;
  /** Resolves to an error message to show, or null when done (the dialog then closes). */
  onConfirm: (input: { reason: string; confirmation: string }) => Promise<string | null>;
};

/**
 * The console's one confirmation: a required reason for every sensitive
 * action, and a typed phrase for destructive ones. Confirm stays disabled
 * until both are valid; the server re-checks both, so this is guidance, not
 * the guard. Radix supplies the focus trap, Escape and focus return.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const { open, onOpenChange, tone = "primary", wide = false } = props;
  return <Dialog.Root open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="adm-overlay adm-layer" />
      <Dialog.Content className={`adm-dialog adm-layer${wide ? " adm-dialog-wide" : ""}`}>
        {/* Mounted only while open, so every opening starts with an empty reason and phrase. */}
        <ConfirmForm {...props} tone={tone} busy={busy} setBusy={setBusy} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function ConfirmForm({ onOpenChange, title, description, consequences, confirmLabel, tone, requireReason = true, reasonLabel, reasonHint, reasonPlaceholder, phrase, children, onConfirm, busy, setBusy }: ConfirmDialogProps & { busy: boolean; setBusy: (busy: boolean) => void }) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();
  const phraseId = useId();
  const errorId = useId();

  const reasonValid = !requireReason || reason.trim().length >= 8;
  const phraseValid = !phrase || phraseMatches(typed, phrase);
  const canConfirm = reasonValid && phraseValid && !busy;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    const message = await onConfirm({ reason: reason.trim(), confirmation: typed.trim() });
    setBusy(false);
    if (message) setError(message);
    else onOpenChange(false);
  }

  const Icon = tone === "danger" ? OctagonAlert : ShieldAlert;
  return <form onSubmit={submit} noValidate>
    <div className="adm-dialog-head">
      <span className="adm-icon-tile" style={tone === "danger" ? { background: "rgb(var(--adm-bad) / .12)", color: "rgb(var(--adm-bad-ink))" } : undefined}><Icon aria-hidden="true" /></span>
      <div style={{ flex: 1 }}>
        <Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
        {description ? <Dialog.Description asChild><p>{description}</p></Dialog.Description> : <Dialog.Description className="adm-sr">Confirm this action.</Dialog.Description>}
      </div>
      <Dialog.Close asChild><button type="button" className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon" aria-label="Close" disabled={busy}><X aria-hidden="true" /></button></Dialog.Close>
    </div>
    <div className="adm-dialog-body">
      {consequences && consequences.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4, fontSize: 13, listStyle: "disc" }} className="adm-ink2">
        {consequences.map((line) => <li key={line}>{line}</li>)}
      </ul>}
      {children}
      {requireReason && <div className="adm-field">
        <label htmlFor={reasonId}>{reasonLabel ?? "Reason"} {!reasonLabel && <span className="adm-muted">(recorded in the audit log)</span>}</label>
        <textarea id={reasonId} className="adm-textarea" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required aria-invalid={reason.length > 0 && !reasonValid} placeholder={reasonPlaceholder ?? "Why is this needed? Include a ticket number if there is one."} />
        <span className="adm-help">{reasonHint && `${reasonHint} `}At least 8 characters. {reason.trim().length}/500</span>
      </div>}
      {phrase && <div className="adm-field">
        <label htmlFor={phraseId}>Type <strong className="adm-mono">{phrase}</strong> to confirm</label>
        <input id={phraseId} className="adm-input adm-mono" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} aria-invalid={typed.length > 0 && !phraseValid} />
      </div>}
      {error && <p id={errorId} className="adm-error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
    </div>
    <div className="adm-dialog-foot">
      <Dialog.Close asChild><button type="button" className="adm-btn" disabled={busy}>Cancel</button></Dialog.Close>
      <button type="submit" className={`adm-btn ${tone === "danger" ? "adm-btn-danger" : "adm-btn-primary"}`} disabled={!canConfirm} aria-describedby={error ? errorId : undefined}>
        {busy ? "Working…" : confirmLabel}
      </button>
    </div>
  </form>;
}
