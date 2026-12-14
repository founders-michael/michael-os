"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, FilePlus2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { Badge, type Tone } from "@/components/admin/ui/primitives";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Guarded } from "@/components/admin/ui/locked";
import { UrlSearch, UrlSelect } from "@/components/admin/ui/filters";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { AUDIT_CATEGORIES } from "@/lib/admin/audit-categories";
import { formatDate, formatDateTime, formatRelative } from "@/lib/admin/format";

const RESULT_TONE: Record<string, Tone> = { SUCCESS: "ok", DENIED: "warn", FAILED: "bad" };

export type AuditTableRow = {
  id: string; occurredAt: string; actorEmail: string | null; actorRole: string | null; action: string; category: string;
  targetType: string | null; targetId: string | null; result: "SUCCESS" | "DENIED" | "FAILED"; reason: string | null; details: unknown; ipAddress: string | null; hash: string;
};

/** The audit log: filters in the URL, the header's date range, chain verification and CSV export of the filtered page. */
export function AuditTable({ rows, pagination, exportHref }: { rows: AuditTableRow[]; pagination: DataTablePagination; exportHref: string }) {
  const columns = useMemo<ColumnDef<AuditTableRow, unknown>[]>(() => [
    { id: "at", header: "When", cell: ({ row }) => <span className="adm-num" title={row.original.occurredAt}>{formatDateTime(row.original.occurredAt)}</span> },
    { id: "actor", header: "Actor", cell: ({ row }) => <span className="adm-cell-main"><strong>{row.original.actorEmail ?? "System / CLI"}</strong><span>{row.original.actorRole ?? "—"}</span></span> },
    {
      id: "action", header: "Action",
      cell: ({ row }) => {
        const details = row.original.details && typeof row.original.details === "object" && Object.keys(row.original.details).length ? row.original.details : null;
        return <span className="adm-cell-main">
          <strong className="adm-mono">{row.original.action}</strong>
          <span>{row.original.category}</span>
          {details !== null && <details className="adm-details"><summary>Details</summary><pre className="adm-mono">{JSON.stringify(details, null, 2)}</pre></details>}
        </span>;
      },
    },
    { id: "target", header: "Target", meta: { hideSm: true }, cell: ({ row }) => row.original.targetId ? <span className="adm-cell-main"><strong>{row.original.targetType}</strong><span className="adm-mono">{row.original.targetId}</span></span> : <span className="adm-muted">—</span> },
    { id: "result", header: "Result", cell: ({ row }) => <Badge tone={RESULT_TONE[row.original.result]} dot>{row.original.result.toLowerCase()}</Badge> },
    { id: "reason", header: "Reason", meta: { hideSm: true }, cell: ({ row }) => <span className="adm-clamp">{row.original.reason ?? <span className="adm-muted">—</span>}</span> },
    { id: "ip", header: "Network", meta: { hideSm: true }, cell: ({ row }) => <span className="adm-mono">{row.original.ipAddress ?? "—"}</span> },
  ], []);

  return <DataTable label="Audit log" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination} dense
    empty={{ title: "No audit records match", body: "Widen the date range in the header or clear a filter." }}
    toolbar={<>
      <UrlSelect param="category" label="Category" options={AUDIT_CATEGORIES.map((value) => ({ value, label: value }))} />
      <UrlSelect param="result" label="Result" options={[{ value: "SUCCESS", label: "Success" }, { value: "DENIED", label: "Denied" }, { value: "FAILED", label: "Failed" }]} />
      <UrlSearch param="action" label="Action" placeholder="Exact action, e.g. users.suspend" />
      <UrlSearch param="targetId" label="Target id" placeholder="Target id" />
      <span className="adm-spacer" />
      <VerifyChainButton />
      <a className="adm-btn adm-btn-sm" href={exportHref} download><Download aria-hidden="true" />Export page</a>
    </>} />;
}

/** Re-hashes the newest 5,000 rows and checks each link. The check is itself recorded. */
function VerifyChainButton() {
  const { run, pending } = useAdminAction();
  const [result, setResult] = useState<{ intact: boolean; checked: number } | null>(null);
  return <span className="adm-row" style={{ gap: 6 }}>
    {result && <Badge tone={result.intact ? "ok" : "bad"} dot>{result.intact ? `Intact · ${result.checked.toLocaleString("en-IN")} rows` : "Chain broken"}</Badge>}
    <button type="button" className="adm-btn adm-btn-sm" disabled={pending} onClick={async () => {
      const response = await run<{ intact: boolean; checked: number; brokenAt: string | null }>("/api/admin/audit/verify", { refresh: false });
      if (!response.ok) { toast.error(response.error); return; }
      setResult(response.data);
      if (response.data.intact) toast.success(`Audit chain intact across ${response.data.checked.toLocaleString("en-IN")} records.`);
      else toast.error(`Audit chain broken at record ${response.data.brokenAt}. Treat the log after it as untrusted and open an incident.`);
    }}><ShieldCheck aria-hidden="true" />{pending ? "Verifying…" : "Verify chain"}</button>
  </span>;
}

/** Ends another admin's console session: their sign-in ends, so they sign in and pass MFA again. */
export function EndAdminSessionButton({ sessionId, label, allowed, own }: { sessionId: string; label: string; allowed: boolean; own: boolean }) {
  const { run } = useAdminAction();
  const [open, setOpen] = useState(false);
  if (own) return <Badge tone="brand">You</Badge>;
  return <>
    <Guarded allowed={allowed} permission="sessions.revoke" label="End session">
      <button type="button" className="adm-btn adm-btn-sm" onClick={() => setOpen(true)} aria-label={`End the console session of ${label}`}>End session</button>
    </Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} tone="danger" title="End this console session"
      description={<>{label} is signed out and must sign in and pass MFA again.</>} confirmLabel="End session"
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/admin-sessions/${sessionId}`, { method: "DELETE", body: { reason }, success: "Session ended." });
        return result.ok ? null : result.error;
      }} />
  </>;
}

export type PrivacyRow = {
  id: string; kind: "EXPORT" | "DELETION" | "RECTIFICATION"; status: "RECEIVED" | "VERIFIED" | "APPROVED" | "SCHEDULED" | "COMPLETED" | "REJECTED";
  reason: string; user: { id: string; email: string; name: string | null } | null; requestedAt: string; dueAt: string;
  scheduledFor: string | null; completedAt: string | null; createdById: string | null;
};

type Step = { action: "verify" | "approve" | "complete" | "reject"; row: PrivacyRow };
const STATUS_TONE: Record<PrivacyRow["status"], Tone> = { RECEIVED: "info", VERIFIED: "brand", APPROVED: "brand", SCHEDULED: "warn", COMPLETED: "ok", REJECTED: "neutral" };

function stepCopy({ action, row }: Step) {
  const who = row.user?.email ?? "a deleted account";
  if (action === "verify") return { title: "Mark identity verified", description: <>Confirm the request came from the holder of {who}, through a channel the account controls.</>, confirm: "Mark verified" };
  if (action === "approve") return row.kind === "DELETION"
    ? { title: "Approve and schedule deletion", description: <>Schedules the deletion of {who} after the grace period. The account holder can still cancel until then.</>, confirm: "Approve and schedule" }
    : { title: `Approve ${row.kind.toLowerCase()}`, description: <>Approves the {row.kind.toLowerCase()} request for {who}.</>, confirm: "Approve" };
  if (action === "complete") return row.kind === "DELETION"
    ? { title: "Delete the account now", description: <>Permanently deletes {who} and everything it owns, through the same path as self-service deletion. This cannot be undone.</>, confirm: "Delete account" }
    : { title: `Mark ${row.kind.toLowerCase()} done`, description: <>Records that the {row.kind.toLowerCase()} for {who} was delivered. The console does not generate the export file itself.</>, confirm: "Mark done" };
  return { title: "Reject this request", description: <>Closes the request for {who}. Give the reason you will send the account holder.</>, confirm: "Reject" };
}

/** The DPDP Act 2023 / GDPR queue: verify, approve (a second admin), complete, reject. */
export function PrivacyQueue({ rows, pagination, actorId, canAdvance, now }: { rows: PrivacyRow[]; pagination: DataTablePagination; actorId: string; canAdvance: boolean; now: string }) {
  const { run } = useAdminAction();
  const [step, setStep] = useState<Step | null>(null);
  const nowMs = Date.parse(now);

  const columns = useMemo<ColumnDef<PrivacyRow, unknown>[]>(() => [
    { id: "account", header: "Account", cell: ({ row }) => row.original.user ? <Link href={`/admin/users/${row.original.user.id}?tab=support`} className="adm-cell-main"><strong>{row.original.user.name || row.original.user.email}</strong><span>{row.original.user.email}</span></Link> : <span className="adm-muted">Deleted account</span> },
    { id: "kind", header: "Request", cell: ({ row }) => <span className="adm-cell-main"><strong>{row.original.kind.toLowerCase()}</strong><span className="adm-clamp">{row.original.reason}</span></span> },
    { id: "status", header: "Status", cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]} dot>{row.original.status.toLowerCase()}</Badge> },
    { id: "received", header: "Received", meta: { hideSm: true }, cell: ({ row }) => <span className="adm-num">{formatDate(row.original.requestedAt)}</span> },
    {
      id: "due", header: "Due",
      cell: ({ row }) => {
        if (row.original.completedAt) return <span className="adm-muted">Closed {formatDate(row.original.completedAt)}</span>;
        if (row.original.scheduledFor) return <span className="adm-cell-main"><strong className="adm-num">Runs {formatDate(row.original.scheduledFor)}</strong><span>{formatRelative(row.original.scheduledFor, new Date(nowMs))}</span></span>;
        const late = Date.parse(row.original.dueAt) < nowMs;
        return <span className="adm-cell-main"><strong className="adm-num">{formatDate(row.original.dueAt)}</strong><span>{late ? <Badge tone="bad">overdue</Badge> : formatRelative(row.original.dueAt, new Date(nowMs))}</span></span>;
      },
    },
    {
      id: "actions", header: () => <span className="adm-sr">Actions</span>, meta: { align: "right" },
      cell: ({ row }) => {
        const request = row.original;
        if (request.status === "COMPLETED" || request.status === "REJECTED") return null;
        const next = request.status === "RECEIVED" ? "verify" : request.status === "VERIFIED" ? "approve" : "complete";
        const ownRequest = next === "approve" && request.createdById === actorId;
        const notYet = request.status === "SCHEDULED" && request.scheduledFor !== null && Date.parse(request.scheduledFor) > nowMs;
        const label = next === "verify" ? "Verify" : next === "approve" ? "Approve" : request.kind === "DELETION" ? "Delete now" : "Mark done";
        return <span className="adm-row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
          <Guarded allowed={canAdvance} permission="privacy.requests" label={label}>
            <button type="button" className={`adm-btn adm-btn-sm${next === "complete" && request.kind === "DELETION" ? " adm-btn-danger" : ""}`}
              disabled={ownRequest || notYet} title={ownRequest ? "Another admin must approve a request you logged." : notYet ? "The grace period has not ended." : undefined}
              onClick={() => setStep({ action: next, row: request })}>{label}</button>
          </Guarded>
          {canAdvance && <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" onClick={() => setStep({ action: "reject", row: request })}>Reject</button>}
        </span>;
      },
    },
  ], [actorId, canAdvance, nowMs]);

  const copy = step ? stepCopy(step) : null;
  const deleting = step?.action === "complete" && step.row.kind === "DELETION";
  return <>
    <DataTable label="Data requests" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
      empty={{ title: "No requests here", body: "Requests the account holders make by email or in-app are logged here and must be answered within 30 days." }}
      toolbar={<>
        <UrlSelect param="status" label="Status" allLabel="Open" options={["RECEIVED", "VERIFIED", "APPROVED", "SCHEDULED", "COMPLETED", "REJECTED"].map((value) => ({ value, label: value.toLowerCase() }))} />
        <span className="adm-spacer" />
        <LogDataRequestButton />
      </>} />
    {step && copy && <ConfirmDialog open onOpenChange={(open) => { if (!open) setStep(null); }} tone={deleting || step.action === "reject" ? "danger" : "primary"}
      title={copy.title} description={copy.description} confirmLabel={copy.confirm} phrase={deleting ? confirmPhrases.deleteAccount() : undefined}
      consequences={deleting ? ["Every task, goal, habit, conversation and memory of the account is deleted", "Sessions, sign-in methods and cached data are removed", "Recorded in the audit log with your reason"] : undefined}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/privacy-requests/${step.row.id}`, { body: { action: step.action, reason, confirmation }, success: "Request updated." });
        return result.ok ? null : result.error;
      }} />}
  </>;
}

/** Logs a request the account holder made outside the app (email, support ticket). */
export function LogDataRequestButton({ email: initialEmail = "" }: { email?: string }) {
  const { run } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(initialEmail);
  const [kind, setKind] = useState<PrivacyRow["kind"]>("EXPORT");
  return <>
    <button type="button" className="adm-btn adm-btn-sm" onClick={() => { setEmail(initialEmail); setKind("EXPORT"); setOpen(true); }}><FilePlus2 aria-hidden="true" />Log a request</button>
    <ConfirmDialog open={open} onOpenChange={setOpen} title="Log a data request"
      description="Record a request the account holder made. It is due in 30 days and needs verification and a second admin's approval."
      confirmLabel="Log request"
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/privacy-requests", { body: { email: email.trim(), kind, reason }, success: "Request logged." });
        return result.ok ? null : result.error;
      }}>
      <div className="adm-field">
        <label htmlFor="adm-dsr-email">Account email</label>
        <input id="adm-dsr-email" className="adm-input" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} maxLength={320} autoComplete="off" />
      </div>
      <div className="adm-field">
        <label htmlFor="adm-dsr-kind">Request</label>
        <select id="adm-dsr-kind" className="adm-select" value={kind} onChange={(event) => setKind(event.target.value as PrivacyRow["kind"])}>
          <option value="EXPORT">Export (access to their data)</option>
          <option value="DELETION">Deletion (erasure)</option>
          <option value="RECTIFICATION">Rectification (correction)</option>
        </select>
      </div>
    </ConfirmDialog>
  </>;
}
