"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, Eye, Plus, RotateCcw, Send } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { DataTable, type DataTablePagination } from "@/components/admin/ui/data-table";
import { UrlDrawer } from "@/components/admin/ui/drawer";
import { CheckField, Segmented, SelectField, TextArea, TextField } from "@/components/admin/ui/fields";
import { UrlSearch, UrlSelect } from "@/components/admin/ui/filters";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, KeyValue, type Tone } from "@/components/admin/ui/primitives";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { formatDateTime, formatDuration, formatNumber, formatRelative } from "@/lib/admin/format";
import { SLA_HOURS, TICKET_CATEGORIES, TICKET_CATEGORY_LABEL, TICKET_PRIORITIES, TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL, type SlaState, type TicketCategory, type TicketPriority, type TicketStatus } from "@/lib/admin/support-model";
import type { TicketDetail, TicketRow } from "@/lib/admin/support-service";

type Agent = { id: string; email: string };
const PRIORITY_TONE: Record<TicketPriority, Tone> = { URGENT: "bad", HIGH: "warn", MEDIUM: "neutral", LOW: "neutral" };
const STATUS_TONE: Record<TicketStatus, Tone> = { OPEN: "info", IN_PROGRESS: "brand", WAITING: "warn", RESOLVED: "ok", CLOSED: "neutral" };
const categoryOptions = TICKET_CATEGORIES.map((value) => ({ value, label: TICKET_CATEGORY_LABEL[value] }));
const priorityOptions = TICKET_PRIORITIES.map((value) => ({ value, label: TICKET_PRIORITY_LABEL[value] }));

function Sla({ sla, due, now }: { sla: { state: SlaState; met: boolean | null }; due: string; now: string }) {
  if (sla.state === "done") return <span className={sla.met ? "adm-muted" : ""}>{sla.met ? "Solved in time" : "Solved late"}</span>;
  if (sla.state === "waiting") return <span className="adm-muted">Clock stopped</span>;
  const left = new Date(due).getTime() - new Date(now).getTime();
  return <span title={formatDateTime(due)}>{sla.state === "late" ? <Badge tone="bad" dot>Late by {formatDuration(-left)}</Badge> : sla.state === "soon" ? <Badge tone="warn" dot>{formatDuration(left)} left</Badge> : `${formatDuration(left)} left`}</span>;
}

/** Logs what someone wrote to support. There is no inbound mailbox, so this is how a ticket begins. */
export function NewTicketButton({ allowed, agents }: { allowed: boolean; agents: Agent[] }) {
  const router = useRouter();
  const { run } = useAdminAction();
  const [open, setOpen] = useState(false);
  const empty = { requesterEmail: "", subject: "", category: "BUG" as TicketCategory, priority: "MEDIUM" as TicketPriority, assigneeId: "" };
  const [form, setForm] = useState(empty);
  return <>
    <Guarded allowed={allowed} permission="support.manage" label="New ticket">
      <button type="button" className="adm-btn adm-btn-primary" onClick={() => setOpen(true)}><Plus aria-hidden="true" />New ticket</button>
    </Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} wide title="New ticket" confirmLabel="Create ticket" reasonLabel="What they wrote" reasonHint="Paste the message. It is linked to their account when the address has one." reasonPlaceholder="Since yesterday my reminders arrive twice."
      description="Nothing is sent to the person until you answer."
      onConfirm={async ({ reason }) => {
        if (form.subject.trim().length < 4) return "Give a subject of at least 4 characters.";
        const result = await run<{ id: string; number: number }>("/api/admin/support", { body: { ...form, requesterEmail: form.requesterEmail.trim(), subject: form.subject.trim(), assigneeId: form.assigneeId || null, message: reason }, refresh: false });
        if (!result.ok) return result.code === "ADMIN_INVALID_REQUEST" ? "Check the email address." : result.error;
        toast.success(`Ticket #${result.data.number} created.`);
        setForm(empty);
        router.push(`/admin/support?ticket=${result.data.id}`);
        return null;
      }}>
      <TextField label="From" type="email" value={form.requesterEmail} onChange={(requesterEmail) => setForm({ ...form, requesterEmail })} maxLength={320} placeholder="person@example.com" autoComplete="off" />
      <TextField label="Subject" value={form.subject} onChange={(subject) => setForm({ ...form, subject })} maxLength={200} placeholder="Reminders arrive twice" />
      <div className="adm-grid adm-grid-3" style={{ gap: 12 }}>
        <SelectField label="Category" value={form.category} onChange={(value) => setForm({ ...form, category: value as TicketCategory })} options={categoryOptions} />
        <SelectField label="Priority" value={form.priority} onChange={(value) => setForm({ ...form, priority: value as TicketPriority })} options={priorityOptions} help={`Solve within ${SLA_HOURS[form.priority]} hours`} />
        <SelectField label="Assignee" value={form.assigneeId} onChange={(assigneeId) => setForm({ ...form, assigneeId })} options={[{ value: "", label: "Nobody yet" }, ...agents.map((agent) => ({ value: agent.id, label: agent.email }))]} />
      </div>
    </ConfirmDialog>
  </>;
}

export function TicketsTable({ rows, pagination, now, searching }: { rows: TicketRow[]; pagination: DataTablePagination; now: string; searching: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const columns = useMemo<ColumnDef<TicketRow, unknown>[]>(() => [
    { id: "ticket", header: "Ticket", enableSorting: false, cell: ({ row }) => {
      const next = new URLSearchParams(params.toString()); next.set("ticket", row.original.id);
      return <Link href={`${pathname}?${next.toString()}`} scroll={false} className="adm-cell-main"><strong>#{row.original.number} {row.original.subject}</strong><span>{row.original.requesterEmail}</span></Link>;
    } },
    { id: "category", header: "Category", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => TICKET_CATEGORY_LABEL[row.original.category] },
    { id: "priority", header: "Priority", enableSorting: false, cell: ({ row }) => <Badge tone={PRIORITY_TONE[row.original.priority]}>{TICKET_PRIORITY_LABEL[row.original.priority]}</Badge> },
    { id: "status", header: "Status", enableSorting: false, cell: ({ row }) => <Badge tone={STATUS_TONE[row.original.status]} dot>{TICKET_STATUS_LABEL[row.original.status]}</Badge> },
    { id: "sla", header: "Time limit", enableSorting: false, cell: ({ row }) => <Sla sla={row.original.sla} due={row.original.slaDueAt} now={now} /> },
    { id: "assignee", header: "Assignee", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => row.original.assignee ?? <span className="adm-muted">Nobody</span> },
    { id: "created", header: "Created", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt, new Date(now))}</span> },
  ], [now, params, pathname]);
  return <DataTable label="Tickets" columns={columns} data={rows} getRowId={(row) => row.id} pagination={pagination}
    empty={searching ? { title: "No ticket matches", body: "Search by ticket number, email address or words in the subject." } : { title: "Nothing here", body: "Tickets an admin logs from a person's message appear here." }}
    toolbar={<>
      <UrlSearch param="q" label="Search tickets" placeholder="#1042, an address or a subject" />
      <UrlSelect param="priority" label="Priority" options={priorityOptions} />
      <UrlSelect param="category" label="Category" options={categoryOptions} />
    </>} />;
}

type Composer = "AGENT_REPLY" | "INTERNAL_NOTE" | "USER_MESSAGE";
const COMPOSER: Record<Composer, { label: string; placeholder: string; button: string; help: string }> = {
  AGENT_REPLY: { label: "Answer", placeholder: "What you found, and what they can do now.", button: "Send answer", help: "Emailed to the person, in the Support reply template." },
  INTERNAL_NOTE: { label: "Internal note", placeholder: "For other admins. The person never sees it.", button: "Add note", help: "Only admins can read it." },
  USER_MESSAGE: { label: "Their message", placeholder: "Paste what they wrote back.", button: "Add message", help: "No inbound mailbox is connected, so paste their reply here. It starts the clock again." },
};

/** One ticket: the conversation, its controls, and what may be said about the account. */
export function TicketDrawer({ ticket, agents, canManage, canViewAs, now }: { ticket: TicketDetail; agents: Agent[]; canManage: boolean; canViewAs: boolean; now: string }) {
  const router = useRouter();
  const { run, pending } = useAdminAction();
  const [mode, setMode] = useState<Composer>("AGENT_REPLY");
  const [body, setBody] = useState("");
  const [wait, setWait] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"resolve" | "viewAs" | null>(null);
  const solved = ticket.status === "RESOLVED" || ticket.status === "CLOSED";
  const current = new Date(now);
  const change = async (input: Record<string, unknown>, success: string) => {
    setError(null);
    const result = await run(`/api/admin/support/${ticket.id}`, { method: "PATCH", body: input, success });
    if (!result.ok) setError(result.error);
  };
  const statusOptions = (["OPEN", "IN_PROGRESS", "WAITING", ...(solved ? (["RESOLVED", "CLOSED"] as const) : [])] as TicketStatus[]).map((value) => ({ value, label: TICKET_STATUS_LABEL[value] }));
  const composer = COMPOSER[mode];

  return <UrlDrawer param="ticket" wide title={`#${ticket.number} ${ticket.subject}`} description={<span className="adm-row" style={{ marginTop: 6 }}>
    <Badge tone={STATUS_TONE[ticket.status]} dot>{TICKET_STATUS_LABEL[ticket.status]}</Badge><Badge tone={PRIORITY_TONE[ticket.priority]}>{TICKET_PRIORITY_LABEL[ticket.priority]}</Badge><span>{TICKET_CATEGORY_LABEL[ticket.category]}</span>
  </span>}>
    <KeyValue items={[
      ["From", ticket.userId ? <Link key="u" href={`/admin/users/${ticket.userId}?tab=support`}>{ticket.requesterEmail}</Link> : `${ticket.requesterEmail} (no account)`],
      ["Opened", `${formatDateTime(ticket.createdAt)} (${formatRelative(ticket.createdAt, current)})`],
      ["Time limit", <Sla key="s" sla={ticket.sla} due={ticket.slaDueAt} now={now} />],
      ["First answer", ticket.firstResponseAt ? `after ${formatDuration(new Date(ticket.firstResponseAt).getTime() - new Date(ticket.createdAt).getTime())}` : "Not yet"],
      ...(ticket.resolvedAt ? [["Solved", `${formatDateTime(ticket.resolvedAt)}${ticket.resolution ? `: ${ticket.resolution}` : ""}`] as const] : []),
    ]} />

    {canManage ? <div className="adm-grid adm-grid-3" style={{ gap: 12 }}>
      <SelectField label="Status" value={ticket.status} disabled={pending} onChange={(status) => change({ status }, "Status changed.")} options={statusOptions} />
      <SelectField label="Priority" value={ticket.priority} disabled={pending || solved} onChange={(priority) => change({ priority }, "Priority changed.")} options={priorityOptions} />
      <SelectField label="Assignee" value={ticket.assigneeId ?? ""} disabled={pending} onChange={(id) => change({ assigneeId: id || null }, "Assignee changed.")} options={[{ value: "", label: "Nobody yet" }, ...agents.map((agent) => ({ value: agent.id, label: agent.email })), ...(ticket.assigneeId && !agents.some((agent) => agent.id === ticket.assigneeId) ? [{ value: ticket.assigneeId, label: ticket.assignee ?? "a removed admin" }] : [])]} />
    </div> : <p className="adm-muted" style={{ margin: 0 }}>You can read this ticket. Answering and changing it needs support.manage.</p>}
    <div className="adm-row">
      {canManage && !solved && <button type="button" className="adm-btn" onClick={() => setDialog("resolve")}><CheckCircle2 aria-hidden="true" />Mark resolved</button>}
      {ticket.userId && !ticket.account?.isAdmin && <Guarded allowed={canViewAs} permission="users.impersonate" label="View as this person"><button type="button" className="adm-btn" onClick={() => setDialog("viewAs")}><Eye aria-hidden="true" />View as this person</button></Guarded>}
    </div>

    <section>
      <h3 className="adm-section-title">Conversation</h3>
      <ol className="adm-thread">{ticket.messages.map((message) => <li key={message.id} data-kind={message.kind}>
        <header><strong>{message.by}</strong>{message.kind === "INTERNAL_NOTE" && <Badge tone="warn">Internal note</Badge>}
          {message.delivery === "SENT" && <Badge tone="ok">Emailed</Badge>}{message.delivery === "SENDING" && <Badge>Sending…</Badge>}{message.delivery === "FAILED" && <Badge tone="bad" dot>Not emailed</Badge>}
          <time dateTime={message.at}>{formatDateTime(message.at)}</time></header>
        <p>{message.body}</p>
        {message.delivery === "FAILED" && canManage && <div className="adm-row" style={{ marginTop: 8 }}>
          <button type="button" className="adm-btn adm-btn-sm" disabled={pending} onClick={async () => {
            const result = await run<{ delivery: string }>(`/api/admin/support/${ticket.id}/messages/${message.id}/send`, {});
            if (!result.ok) toast.error(result.error); else if (result.data.delivery === "SENT") toast.success("Answer emailed."); else toast.error("The email was not accepted. Check Integrations → Resend and the address.");
          }}><RotateCcw aria-hidden="true" />Send again</button>
          <span className="adm-muted" style={{ fontSize: 12 }}>The mail provider did not take it, so the person has not seen it.</span>
        </div>}
      </li>)}</ol>
    </section>

    {canManage && <form className="adm-stack" style={{ gap: 10 }} onSubmit={async (event) => {
      event.preventDefault();
      setError(null);
      const result = await run<{ delivery: string | null }>(`/api/admin/support/${ticket.id}/messages`, { body: { kind: mode, body: body.trim(), wait } });
      if (!result.ok) { setError(result.error); return; }
      setBody("");
      if (result.data.delivery === "FAILED") toast.error("The answer is saved, but the email was not accepted. You can send it again from the conversation.");
      else toast.success(mode === "AGENT_REPLY" ? "Answer sent." : mode === "INTERNAL_NOTE" ? "Note added." : "Message added.");
    }}>
      <Segmented label="What to add" value={mode} onChange={setMode} options={(Object.keys(COMPOSER) as Composer[]).map((value) => ({ value, label: COMPOSER[value].label }))} />
      <TextArea label={composer.label} value={body} onChange={setBody} maxLength={4000} rows={4} placeholder={composer.placeholder} help={composer.help} />
      {mode === "AGENT_REPLY" && !solved && <CheckField label="Wait for their answer" help="Stops the clock until they write back." checked={wait} onChange={setWait} />}
      {error && <p className="adm-error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      <div><button type="submit" className="adm-btn adm-btn-primary" disabled={pending || body.trim().length < 2 || (mode === "AGENT_REPLY" && ticket.status === "CLOSED")}><Send aria-hidden="true" />{pending ? "Saving…" : composer.button}</button></div>
    </form>}

    <section>
      <h3 className="adm-section-title">Account, without its contents</h3>
      {ticket.account ? <KeyValue items={[
        ["Status", ticket.account.suspended ? <Badge key="a" tone="bad" dot>Suspended</Badge> : ticket.account.verified ? <Badge key="a" tone="ok" dot>Active</Badge> : <Badge key="a" tone="warn" dot>Email not verified</Badge>],
        ["Joined", formatDateTime(ticket.account.joinedAt)],
        ["Last active", ticket.account.lastActiveAt ? formatRelative(ticket.account.lastActiveAt, current) : "No open session"],
        ["Setup", ticket.account.onboarded ? "Finished" : "Not finished"],
        ["Signs in with", ticket.account.signIn.join(", ") || "—"],
        ["Devices", ticket.account.devices.join(", ") || "—"],
        ["Time zone", ticket.account.timeZone ?? "—"],
        ["Has saved", `${formatNumber(ticket.account.counts.tasks)} tasks, ${formatNumber(ticket.account.counts.goals)} goals, ${formatNumber(ticket.account.counts.habits)} habits, ${formatNumber(ticket.account.counts.conversations)} conversations`],
        ["Tickets", formatNumber(ticket.account.counts.tickets)],
      ]} /> : <p className="adm-muted" style={{ margin: 0 }}>No LifestyleOS account uses this address.</p>}
    </section>

    <section>
      <h3 className="adm-section-title">History</h3>
      <ol className="adm-timeline" style={{ padding: 0 }}>{ticket.history.map((row) => <li key={row.id}><p>{ACTION_LABEL[row.action] ?? row.action}{row.status ? ` · ${row.status}` : ""}</p><time dateTime={row.at}>{formatDateTime(row.at)} · {row.by}</time></li>)}</ol>
    </section>

    <ConfirmDialog open={dialog === "resolve"} onOpenChange={(open) => { if (!open) setDialog(null); }} title={`Resolve #${ticket.number}`} confirmLabel="Mark resolved" reasonLabel="How it was solved" reasonHint="Kept on the ticket for the next person who meets it." reasonPlaceholder="The reminder was set on two copies of the task; one was removed."
      description="The person is not emailed by this. Answer them first if they should know."
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/support/${ticket.id}`, { method: "PATCH", body: { status: "RESOLVED", resolution: reason }, success: "Ticket resolved." });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={dialog === "viewAs"} onOpenChange={(open) => { if (!open) setDialog(null); }} title="View as this person" confirmLabel="Start viewing"
      description={`Opens a read-only view for at most 15 minutes, recorded against ticket #${ticket.number}. Titles, notes, conversations and memories stay hidden.`}
      onConfirm={async ({ reason }) => {
        const result = await run<{ id: string }>(`/api/admin/users/${ticket.userId}/impersonate`, { body: { reason, ticketId: `#${ticket.number}` }, refresh: false });
        if (!result.ok) return result.error;
        router.push(`/admin/users/view-as/${result.data.id}`);
        return null;
      }} />
  </UrlDrawer>;
}

const ACTION_LABEL: Record<string, string> = {
  "support.ticket.create": "Ticket opened", "support.ticket.update": "Details changed", "support.ticket.status": "Status changed", "support.ticket.assign": "Assignee changed", "support.ticket.resolve": "Resolved",
  "support.ticket.reply": "Answered", "support.ticket.note": "Internal note added", "support.ticket.customer_message": "Customer's message added", "support.ticket.resend": "Answer sent again",
};
