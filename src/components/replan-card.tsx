"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, CalendarClock, LoaderCircle, RefreshCw } from "lucide-react";
import { localClock, localTimeRange } from "@/lib/ai/daily-overview-model";
import { notify } from "@/lib/notifications";
import type { ReplanDto } from "@/lib/replanning-service";

/** Codes after which the draft no longer matches the user's data: the only way on is a fresh proposal. */
const STALE_CODES = ["PROPOSAL_EXPIRED", "PROPOSAL_USED", "INVALID_SELECTION", "STALE_TASKS", "AVAILABILITY_CHANGED", "TIMEZONE_CHANGED", "CALENDAR_CHANGED"];

/**
 * Adaptive replanning on My Day (PR 2, Feature E). The planner proposes the rest of today; the user approves the
 * sessions to keep. Not optimistic (CLAUDE.md §9.5): the planner assigns the times and a save is a claim, so the card
 * shows a pending state and only reports sessions as added once the server has saved them.
 */
export default function ReplanCard({ missedSessions, timeZone }: { missedSessions: number; timeZone: string }) {
  const router = useRouter();
  const [replan, setReplan] = useState<ReplanDto | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<"propose" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const titles = useMemo(() => new Map(replan?.proposal.taskDetails.map((task) => [task.id, task.title]) ?? []), [replan]);
  const reasons = useMemo(() => new Map((replan?.proposal.explanations ?? []).flatMap((item) => (item.taskId ? [[item.taskId, item.message] as const] : []))), [replan]);

  async function propose() {
    setBusy("propose"); setError(""); setStale(false);
    try {
      const response = await fetch("/api/planning/replan", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", cache: "no-store" });
      const body = await response.json().catch(() => ({})) as { replan?: ReplanDto; error?: string };
      if (!response.ok || !body.replan) throw new Error(body.error ?? "We couldn't replan your day. Please try again.");
      setReplan(body.replan);
      setSelected(body.replan.proposal.proposedActivities.map((session) => session.selectionId));
    } catch (cause) {
      setReplan(null);
      setError(cause instanceof Error ? cause.message : "We couldn't reach the planner. Please try again.");
    } finally { setBusy(null); }
  }

  async function approve() {
    if (!replan || !selected.length) return;
    setBusy("apply"); setError("");
    try {
      const response = await fetch("/api/calendar/plan/apply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approvalToken: replan.proposal.approvalToken, selectedSessionIds: selected }), cache: "no-store" });
      const body = await response.json().catch(() => ({})) as { result?: { createdCount: number }; error?: string; code?: string };
      if (!response.ok || !body.result) {
        if (STALE_CODES.includes(body.code ?? "")) setStale(true);
        throw new Error(body.error ?? "We couldn't add these sessions.");
      }
      notify.success("Today is replanned", `${body.result.createdCount} session${body.result.createdCount === 1 ? " was" : "s were"} added to your calendar.`);
      setReplan(null); setSelected([]);
      router.refresh();
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : "We couldn't add these sessions."} Nothing was added to your calendar.`);
    } finally { setBusy(null); }
  }

  const proposal = replan?.proposal;
  return <section id="replan" className="m-card m-myday-card m-replan" aria-labelledby="replan-title">
    <div className="m-myday-noticed-head"><CalendarClock size={16} aria-hidden="true" /><h2 className="m-h2" id="replan-title">Replan the rest of today</h2></div>
    <p className="m-replan-lead">{missedSessions > 0
      ? `${missedSessions} ${missedSessions === 1 ? "task's" : "tasks'"} planned session ended and ${missedSessions === 1 ? "it is" : "they are"} still open. The planner can fit what is left into the time you have.`
      : "If your day has changed, the planner can redo the rest of it around your calendar, availability and habits."}</p>
    <p className="m-muted m-replan-note">Nothing changes until you approve sessions. Missed sessions stay on your calendar as the record of what was planned.</p>
    {!replan && <div className="m-life-actions">
      <button type="button" className={`m-btn m-btn-sm ${missedSessions > 0 ? "m-btn-p" : ""}`} onClick={() => void propose()} disabled={busy !== null}>
        {busy === "propose" ? <LoaderCircle size={15} className="m-spin" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}{busy === "propose" ? "Planning…" : "Propose a new plan"}
      </button>
    </div>}
    {error && <p className="m-replan-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{error}</p>}
    {replan && proposal && <div className="m-replan-result" aria-live="polite">
      {replan.changes.length > 0 && <>
        <h3 className="m-replan-sub">What slipped</h3>
        <ul className="m-life-list">{replan.changes.map((change) => <li key={change.taskId} className="m-life-item"><div className="m-life-grow">
          <strong>{change.title}</strong>
          <small className="m-muted">Planned {change.was}{change.proposed.length ? ` · now ${change.proposed.join(", ")}` : ""}</small>
          {change.reason && <small className="m-muted">{change.reason}</small>}
        </div></li>)}</ul>
      </>}
      <h3 className="m-replan-sub">Proposed for the rest of today</h3>
      {proposal.proposedActivities.length ? <ul className="m-life-list">{proposal.proposedActivities.map((session) => <li key={session.selectionId} className="m-life-item">
        <label className="m-replan-choice">
          <input type="checkbox" checked={selected.includes(session.selectionId)} disabled={busy !== null}
            onChange={(event) => setSelected((current) => event.target.checked ? [...current, session.selectionId] : current.filter((id) => id !== session.selectionId))} />
          <span className="m-life-grow">
            <strong>{titles.get(session.taskId) ?? "Task"}</strong>
            <small className="m-muted">{localTimeRange(session.startAt, session.endAt, timeZone)} · {session.durationMinutes} min{session.sessionCount > 1 ? ` · session ${session.sessionIndex} of ${session.sessionCount}` : ""}</small>
            {reasons.has(session.taskId) && <small className="m-muted">{reasons.get(session.taskId)}</small>}
          </span>
        </label>
      </li>)}</ul> : <p className="m-muted">No task sessions fit in the time left today.</p>}
      {proposal.unscheduledTasks.length > 0 && <details className="m-replan-details"><summary>{proposal.unscheduledTasks.length} task{proposal.unscheduledTasks.length === 1 ? "" : "s"} not placed today</summary>
        <ul className="m-life-list">{proposal.unscheduledTasks.map((task) => <li key={task.taskId} className="m-life-item"><div className="m-life-grow"><strong>{titles.get(task.taskId) ?? "Task"}</strong><small className="m-muted">{task.reason}</small></div></li>)}</ul>
      </details>}
      {proposal.warnings.length > 0 && <ul className="m-replan-warnings">{proposal.warnings.map((warning) => <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>)}</ul>}
      <div className="m-life-actions m-replan-actions">
        <button type="button" className="m-btn m-btn-p m-btn-sm" onClick={() => void approve()} disabled={busy !== null || selected.length === 0 || proposal.conflicts.length > 0 || stale}>
          {busy === "apply" ? <LoaderCircle size={15} className="m-spin" aria-hidden="true" /> : <ArrowRight size={15} aria-hidden="true" />}
          {busy === "apply" ? "Adding…" : `Approve ${selected.length} session${selected.length === 1 ? "" : "s"}`}
        </button>
        <button type="button" className="m-btn m-btn-sm" onClick={() => void propose()} disabled={busy !== null}>{stale ? "Propose again" : "Start over"}</button>
        <small className="m-muted">Draft valid until {localClock(proposal.approvalExpiresAt, timeZone)}</small>
      </div>
    </div>}
  </section>;
}
