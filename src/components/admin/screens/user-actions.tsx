"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, Eye, LogOut, RotateCcw } from "lucide-react";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Guarded } from "@/components/admin/ui/locked";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";

type Dialog = "suspend" | "unsuspend" | "revoke" | "impersonate" | null;

/**
 * The account page's actions. Each opens the confirmation with a reason; the
 * destructive ones ask for the typed phrase. What the role lacks is shown
 * locked with the request-access path, and the server refuses it regardless.
 */
export function UserActions({ user, allowed }: {
  user: { id: string; email: string; status: "active" | "suspended" | "unverified"; isAdmin: boolean; activeSessions: number };
  allowed: { suspend: boolean; revoke: boolean; impersonate: boolean };
}) {
  const router = useRouter();
  const { run } = useAdminAction();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [ticketId, setTicketId] = useState("");
  const close = (open: boolean) => { if (!open) setDialog(null); };

  return <>
    {!user.isAdmin && <Guarded allowed={allowed.impersonate} permission="users.impersonate" label="View as user">
      <button type="button" className="adm-btn" onClick={() => setDialog("impersonate")}><Eye aria-hidden="true" />View as user</button>
    </Guarded>}
    <Guarded allowed={allowed.revoke} permission="sessions.revoke" label="Sign out everywhere">
      <button type="button" className="adm-btn" onClick={() => setDialog("revoke")} disabled={user.activeSessions === 0}><LogOut aria-hidden="true" />Sign out everywhere</button>
    </Guarded>
    {!user.isAdmin && <Guarded allowed={allowed.suspend} permission="users.suspend" label={user.status === "suspended" ? "Restore" : "Suspend"}>
      {user.status === "suspended"
        ? <button type="button" className="adm-btn adm-btn-primary" onClick={() => setDialog("unsuspend")}><RotateCcw aria-hidden="true" />Restore account</button>
        : <button type="button" className="adm-btn adm-btn-danger" onClick={() => setDialog("suspend")}><Ban aria-hidden="true" />Suspend</button>}
    </Guarded>}

    <ConfirmDialog open={dialog === "suspend"} onOpenChange={close} tone="danger" title="Suspend this account"
      description={<>{user.email} is signed out everywhere and cannot sign in until restored. Their data is kept.</>}
      consequences={["All web and app sessions end now", "New sign-ins are refused, by any method", "Recorded in the audit log with your reason"]}
      phrase={confirmPhrases.suspend()} confirmLabel="Suspend account"
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run("/api/admin/users/suspend", { body: { userIds: [user.id], reason, confirmation }, success: "Account suspended." });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={dialog === "unsuspend"} onOpenChange={close} title="Restore this account" description={<>{user.email} can sign in again.</>} confirmLabel="Restore"
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/users/${user.id}/unsuspend`, { body: { reason }, success: "Account restored." });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={dialog === "revoke"} onOpenChange={close} tone="danger" title="Sign out everywhere"
      description={<>Ends all {user.activeSessions} active sessions of {user.email}. They can sign in again straight away.</>}
      phrase={confirmPhrases.revokeSessions()} confirmLabel="Sign out everywhere"
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/users/${user.id}/sessions`, { method: "DELETE", body: { reason, confirmation }, success: "Sessions revoked." });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={dialog === "impersonate"} onOpenChange={close} title="View as this user"
      description="Opens a read-only view of what this account sees, for at most 15 minutes. Titles, notes, conversations and memories stay hidden. No session is created for the user."
      consequences={["You cannot change anything while viewing", "A banner stays on screen until the window ends", "Start, each view and end are recorded in the audit log"]}
      confirmLabel="Start viewing"
      onConfirm={async ({ reason }) => {
        const result = await run<{ id: string }>(`/api/admin/users/${user.id}/impersonate`, { body: { reason, ticketId: ticketId.trim() || undefined }, refresh: false });
        if (!result.ok) return result.error;
        router.push(`/admin/users/view-as/${result.data.id}`);
        return null;
      }}>
      <div className="adm-field">
        <label htmlFor="adm-ticket">Ticket <span className="adm-muted">(optional)</span></label>
        <input id="adm-ticket" className="adm-input" value={ticketId} onChange={(event) => setTicketId(event.target.value)} maxLength={64} placeholder="#1042" />
      </div>
    </ConfirmDialog>
  </>;
}

/** Revokes one session from the account page's session list. */
export function RevokeSessionButton({ userId, sessionId, label, allowed }: { userId: string; sessionId: string; label: string; allowed: boolean }) {
  const { run } = useAdminAction();
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  return <>
    <button type="button" className="adm-btn adm-btn-sm" onClick={() => setOpen(true)} aria-label={`Sign out ${label}`}>Sign out</button>
    <ConfirmDialog open={open} onOpenChange={setOpen} title="Sign out this session" description={<>Ends the session on {label}.</>} confirmLabel="Sign out"
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/users/${userId}/sessions`, { method: "DELETE", body: { reason, confirmation: "", sessionId }, success: "Session ended." });
        return result.ok ? null : result.error;
      }} />
  </>;
}
