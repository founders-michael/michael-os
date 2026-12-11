"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Check, Coffee, LoaderCircle, Pause, Play, Square, Timer, Zap } from "lucide-react";
import { DAY_PART_LABELS, FOCUS_LIMITS, FOCUS_OUTCOME_LABELS, FOCUS_OUTCOMES, type FocusInsights, type FocusOutcome } from "@/lib/focus-model";
import type { FocusSessionDto } from "@/lib/focus-service";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";

/**
 * Focus Mode (PR 3, Feature D). One session at a time on one task: pause, resume, note a distraction, finish with
 * what happened. The timer is computed from the server's timestamps (offset by its clock), so closing the tab loses
 * nothing. Finishing never completes the task: after "Finished the task" the screen asks, and only a yes calls the
 * task's own endpoint. Every action waits for the server — it owns the session's state.
 */
type Option = { id: string; title: string };
type History = { sessions: FocusSessionDto[]; total: number; page: number; hasMore: boolean; insights: FocusInsights };
type Next = { task: { id: string; title: string; dueDate: string | null; remainingMinutes: number | null } | null; reason: string; upNext: { title: string; at: string; inMinutes: number } | null; suggestedMinutes: number | null };
type ActionReply = { session: FocusSessionDto; serverNow: string; askToCompleteTask?: boolean };

const clock = (totalSeconds: number) => {
  const value = Math.abs(Math.round(totalSeconds));
  const h = Math.floor(value / 3600), m = Math.floor((value % 3600) / 60), s = value % 60;
  return `${totalSeconds < 0 ? "+" : ""}${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`;
};
const minutesText = (seconds: number | null) => (seconds === null ? "not counted" : `${Math.round(seconds / 60)} min`);
const STATUS_TEXT: Record<string, string> = { COMPLETED: "Finished", ABANDONED: "Abandoned", INTERRUPTED: "Interrupted — time not counted" };

/** Focus seconds so far, recomputed each tick from the server's timestamps and clock offset. */
function elapsed(session: FocusSessionDto, offsetMs: number, nowMs: number) {
  const until = session.status === "PAUSED" && session.pausedAt ? Date.parse(session.pausedAt) : nowMs + offsetMs;
  return Math.max(0, Math.floor((until - Date.parse(session.startedAt)) / 1000) - session.pausedSeconds);
}

export default function FocusMode({ initialCurrent, serverNow, tasks, defaults, preselectTaskId, initialHistory }: {
  initialCurrent: FocusSessionDto | null; serverNow: string; tasks: Option[];
  defaults: { focusMinutes: number; breakMinutes: number }; preselectTaskId: string | null; initialHistory: History;
}) {
  const [current, setCurrent] = useState(initialCurrent);
  const [offsetMs, setOffsetMs] = useState(() => Date.parse(serverNow) - Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [taskId, setTaskId] = useState(preselectTaskId && tasks.some(({ id }) => id === preselectTaskId) ? preselectTaskId : "");
  const [minutes, setMinutes] = useState(String(Math.min(FOCUS_LIMITS.maxMinutes, Math.max(FOCUS_LIMITS.minMinutes, defaults.focusMinutes))));
  const [breakMinutes, setBreakMinutes] = useState(String(Math.min(FOCUS_LIMITS.maxBreakMinutes, defaults.breakMinutes)));
  const [finishing, setFinishing] = useState(false);
  const [outcome, setOutcome] = useState<FocusOutcome>("PROGRESS");
  const [note, setNote] = useState("");
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [askComplete, setAskComplete] = useState<{ id: string; title: string } | null>(null);
  const [next, setNext] = useState<Next | null>(null);
  const [breakEndsAt, setBreakEndsAt] = useState<number | null>(null);
  const [history, setHistory] = useState(initialHistory);

  useEffect(() => {
    if (!current && breakEndsAt === null) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [current, breakEndsAt]);

  async function refreshHistory() {
    const result = await requestJson<History>("/api/focus/history?page=1&limit=10");
    if (result.ok) setHistory(result.data);
  }
  function accept(reply: { serverNow: string }) { setOffsetMs(Date.parse(reply.serverNow) - Date.now()); setNowMs(Date.now()); }

  async function start(chosenTaskId: string | null, plannedMinutes: number, breakLength: number) {
    setBusy("start"); setError(""); setNext(null); setBreakEndsAt(null);
    const result = await requestJson<ActionReply>("/api/focus", { method: "POST", body: JSON.stringify({ taskId: chosenTaskId, plannedMinutes, breakMinutes: breakLength }) });
    setBusy(null);
    if (!result.ok) { setError(result.error); if (result.code === "FOCUS_RUNNING") void reload(); return; }
    accept(result.data); setCurrent(result.data.session);
  }
  async function reload() {
    const result = await requestJson<{ current: FocusSessionDto | null; serverNow: string }>("/api/focus");
    if (result.ok) { accept(result.data); setCurrent(result.data.current); }
  }

  async function act(body: Record<string, unknown>, label: string) {
    if (!current) return null;
    setBusy(label); setError("");
    const result = await requestJson<ActionReply>(`/api/focus/${encodeURIComponent(current.id)}`, { method: "POST", body: JSON.stringify(body) });
    setBusy(null);
    if (!result.ok) { setError(result.error); return null; }
    accept(result.data);
    return result.data;
  }

  async function ended(reply: ActionReply) {
    const task = reply.session.task;
    setCurrent(null); setFinishing(false); setConfirmAbandon(false); setNote("");
    if (reply.askToCompleteTask && task) setAskComplete({ id: task.id, title: task.title });
    if (reply.session.breakMinutes > 0 && reply.session.status === "COMPLETED") setBreakEndsAt(Date.now() + reply.session.breakMinutes * 60_000);
    void refreshHistory();
    const suggestion = await requestJson<{ next: Next }>(`/api/focus/next${task ? `?exclude=${encodeURIComponent(task.id)}` : ""}`);
    if (suggestion.ok) setNext(suggestion.data.next);
  }

  async function completeTask() {
    if (!askComplete) return;
    setBusy("complete");
    const result = await requestJson<unknown>(`/api/tasks/${encodeURIComponent(askComplete.id)}`, { method: "PATCH", body: JSON.stringify({ status: "COMPLETED" }) });
    setBusy(null);
    if (!result.ok) { notify.error("Not marked complete", result.error); return; }
    notify.success("Task complete", askComplete.title);
    setAskComplete(null);
  }

  const seconds = current ? elapsed(current, offsetMs, nowMs) : 0;
  const remaining = current ? current.plannedMinutes * 60 - seconds : 0;
  const breakLeft = breakEndsAt ? Math.max(0, Math.round((breakEndsAt - nowMs) / 1000)) : 0;
  const insights = history.insights;

  return <main className="m-page">
    <header className="m-page-head">
      <div className="m-page-head-copy"><div className="m-eyebrow"><Timer size={13} aria-hidden="true" /> Focus</div><h1 className="m-display">One thing at a time</h1>
        <p className="m-muted">Start a timed session on a task. Pause when life interrupts, note distractions, and say what you got done. A session never marks a task complete on its own.</p></div>
    </header>

    {error && <p className="m-life-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> {error}</p>}

    {current ? <section className="m-card m-life-section m-focus-session" aria-labelledby="focus-now-title">
      <header><h2 id="focus-now-title">{current.task ? current.task.title : "Focus session"}</h2><span className="m-chip">{current.status === "PAUSED" ? "Paused" : "Focusing"}</span></header>
      {current.task && <div className="m-focus-context">
        {current.task.description && <p className="m-muted">{current.task.description}</p>}
        <small className="m-muted">{[current.task.dueDate ? `Due ${current.task.dueDate}` : null, current.task.remainingMinutes ? `about ${current.task.remainingMinutes} min of work left (your estimate)` : null].filter(Boolean).join(" · ")}</small>
      </div>}
      {current.stale ? <div className="m-forecast-note" role="status">
        <p className="m-forecast-small">This session was left open long past its time, so there is no way to know how much of it was focus. It can only be recorded as interrupted; no time will be counted.</p>
        <button className="m-btn m-btn-p" type="button" disabled={busy !== null} onClick={() => void act({ action: "interrupt" }, "interrupt").then((reply) => reply && ended(reply))}>Record as interrupted</button>
      </div> : <>
        <p className={`m-focus-clock ${remaining < 0 ? "m-focus-over" : ""}`} aria-live="off" aria-label={`${Math.max(0, Math.ceil(remaining / 60))} minutes left`}>{clock(remaining)}</p>
        <p className="m-muted m-focus-sub" role="status">{remaining <= 0 ? `Your ${current.plannedMinutes} minutes are up. Finish when you're ready.` : `${clock(seconds)} focused of ${current.plannedMinutes} min`}{current.distractions ? ` · ${current.distractions} ${current.distractions === 1 ? "distraction" : "distractions"} noted` : ""}</p>
        <div className="m-whatif-actions">
          {current.status === "ACTIVE"
            ? <button className="m-btn" type="button" disabled={busy !== null} onClick={() => void act({ action: "pause" }, "pause").then((reply) => reply && setCurrent(reply.session))}><Pause size={15} aria-hidden="true" />Pause</button>
            : <button className="m-btn m-btn-p" type="button" disabled={busy !== null} onClick={() => void act({ action: "resume" }, "resume").then((reply) => reply && setCurrent(reply.session))}><Play size={15} aria-hidden="true" />Resume</button>}
          <button className="m-btn" type="button" disabled={busy !== null || current.distractions >= FOCUS_LIMITS.maxDistractions} onClick={() => void act({ action: "distraction" }, "distraction").then((reply) => reply && setCurrent(reply.session))}><Zap size={15} aria-hidden="true" />I got distracted</button>
          <button className="m-btn m-btn-p" type="button" disabled={busy !== null} onClick={() => setFinishing(true)}><Check size={15} aria-hidden="true" />Finish…</button>
          <button className="m-btn" type="button" disabled={busy !== null} onClick={() => setConfirmAbandon(true)}><Square size={15} aria-hidden="true" />Abandon</button>
        </div>
      </>}
    </section> : <section className="m-card m-life-section" aria-labelledby="focus-start-title">
      <header><h2 id="focus-start-title">Start a session</h2></header>
      {breakEndsAt !== null && breakLeft > 0 && <p className="m-forecast-note" role="status"><Coffee size={14} aria-hidden="true" /> Break: {clock(breakLeft)} left. Nothing is recorded for a break.</p>}
      {breakEndsAt !== null && breakLeft === 0 && <p className="m-forecast-note" role="status"><Coffee size={14} aria-hidden="true" /> Your break is over.</p>}
      <form className="m-life-form" onSubmit={(event) => { event.preventDefault(); void start(taskId || null, Number(minutes), Number(breakMinutes || 0)); }}>
        <label className="m-life-wide">Task<select className="m-field" value={taskId} onChange={(event) => setTaskId(event.target.value)}>
          <option value="">No task — just focus</option>{tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
        <label>Minutes<input className="m-field" type="number" required min={FOCUS_LIMITS.minMinutes} max={FOCUS_LIMITS.maxMinutes} step={5} value={minutes} onChange={(event) => setMinutes(event.target.value)} /></label>
        <label>Break after (minutes)<input className="m-field" type="number" min={0} max={FOCUS_LIMITS.maxBreakMinutes} step={5} value={breakMinutes} onChange={(event) => setBreakMinutes(event.target.value)} /></label>
        <div className="m-life-wide"><button className="m-btn m-btn-p" type="submit" disabled={busy !== null}>{busy === "start" ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}Start focus</button></div>
      </form>
      <small className="m-muted">Defaults come from your routine in <Link href="/settings">Settings</Link>.</small>
    </section>}

    {askComplete && <section className="m-card m-life-section" role="status" aria-labelledby="focus-complete-title">
      <header><h2 id="focus-complete-title">Mark “{askComplete.title}” complete?</h2></header>
      <p className="m-muted">You said you finished it. It stays open unless you confirm.</p>
      <div className="m-whatif-actions">
        <button className="m-btn m-btn-p" type="button" disabled={busy === "complete"} onClick={() => void completeTask()}>{busy === "complete" ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}Mark complete</button>
        <button className="m-btn" type="button" onClick={() => setAskComplete(null)}>Not yet</button>
      </div>
    </section>}

    {next && !current && <section className="m-card m-life-section m-focus-next" aria-labelledby="focus-next-title">
      <header><h2 id="focus-next-title">Next, Michael suggests</h2></header>
      {next.task ? <>
        <p><strong>{next.task.title}</strong>{next.task.dueDate ? <small className="m-muted"> · due {next.task.dueDate}</small> : null}</p>
        <p className="m-muted m-forecast-small">{next.reason}</p>
      </> : <p className="m-muted">{next.reason}</p>}
      {next.upNext && <p className="m-muted m-forecast-small">Next on your calendar: {next.upNext.title} at {next.upNext.at}, in {next.upNext.inMinutes} min.</p>}
      {next.task && next.suggestedMinutes && <div className="m-whatif-actions">
        <button className="m-btn m-btn-p" type="button" disabled={busy !== null} onClick={() => void start(next.task!.id, next.suggestedMinutes!, Number(breakMinutes || 0))}><Play size={15} aria-hidden="true" />Focus {next.suggestedMinutes} min on it</button>
        <button className="m-btn" type="button" onClick={() => { setTaskId(next.task!.id); setNext(null); }}>Adjust first</button>
      </div>}
    </section>}

    <div className="m-life-columns">
      <section className="m-card m-life-section" aria-labelledby="focus-history-title">
        <header><h2 id="focus-history-title">Recent sessions</h2></header>
        {history.sessions.length === 0 ? <p className="m-muted">No finished sessions yet.</p>
          : <ul className="m-life-list">{history.sessions.map((session) => <li key={session.id} className="m-life-item"><div className="m-life-grow">
            <strong>{session.task?.title ?? "No task"}</strong>
            <small className="m-muted">{new Date(session.startedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {STATUS_TEXT[session.status]} · {minutesText(session.focusedSeconds)} of {session.plannedMinutes}{session.outcome ? ` · ${FOCUS_OUTCOME_LABELS[session.outcome]}` : ""}{session.distractions ? ` · ${session.distractions} distractions` : ""}</small>
            {session.note && <small className="m-muted">“{session.note}”</small>}
          </div></li>)}</ul>}
      </section>
      <section className="m-card m-life-section" aria-labelledby="focus-insights-title">
        <header><h2 id="focus-insights-title">Last {insights.windowDays} days</h2></header>
        <dl className="m-forecast-evidence">
          <div><dt>Sessions</dt><dd>{insights.ended} ended · {insights.completed} finished · {insights.abandoned} abandoned · {insights.interrupted} interrupted</dd></div>
          <div><dt>On the timer</dt><dd>{insights.timerMinutes} min</dd></div>
          {([["Finish rate", insights.completionRate, (value: number) => `${value}%`], ["Typical finished session", insights.typicalCompletedMinutes, (value: number) => `${value} min`], ["Distractions per session", insights.averageDistractions, (value: number) => String(value)]] as const).map(([label, stated, format]) => <div key={label}>
            <dt>{label}</dt><dd>{stated.value !== null ? <>{format(stated.value)} <small className="m-muted">{stated.basis}</small></> : <small className="m-muted">{stated.reason}</small>}</dd></div>)}
          <div><dt>When you focus best</dt><dd>{insights.bestDayPart.value ? <>{DAY_PART_LABELS[insights.bestDayPart.value]} <small className="m-muted">{insights.bestDayPart.basis}</small></> : <small className="m-muted">{insights.bestDayPart.reason}</small>}</dd></div>
        </dl>
        <p className="m-muted m-forecast-small">{insights.note}</p>
      </section>
    </div>

    {finishing && current && <div className="m-life-dialog" role="dialog" aria-modal="true" aria-labelledby="focus-finish-title" onKeyDown={(event) => { if (event.key === "Escape") setFinishing(false); }}>
      <form className="m-card" onSubmit={(event) => { event.preventDefault(); void act({ action: "finish", outcome, note: note.trim() || null }, "finish").then((reply) => reply && ended(reply)); }}>
        <h2 id="focus-finish-title">How did it go?</h2>
        <fieldset className="m-focus-outcomes"><legend className="m-sr-only">Outcome</legend>
          {FOCUS_OUTCOMES.filter((value) => value !== "TASK_DONE" || current.task).map((value) => <label key={value} className="m-knowledge-check"><input type="radio" name="outcome" value={value} checked={outcome === value} onChange={() => setOutcome(value)} />{FOCUS_OUTCOME_LABELS[value]}</label>)}
        </fieldset>
        <label className="m-life-form-label">Note (optional)<textarea className="m-field" rows={3} maxLength={FOCUS_LIMITS.noteChars} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <div className="m-whatif-actions">
          <button className="m-btn m-btn-p" type="submit" autoFocus disabled={busy !== null}>{busy === "finish" ? <LoaderCircle className="m-spin" size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}Finish session</button>
          <button className="m-btn" type="button" onClick={() => setFinishing(false)}>Keep going</button>
        </div>
      </form>
    </div>}

    {confirmAbandon && current && <div className="m-life-dialog" role="dialog" aria-modal="true" aria-labelledby="focus-abandon-title" onKeyDown={(event) => { if (event.key === "Escape") setConfirmAbandon(false); }}>
      <div className="m-card">
        <h2 id="focus-abandon-title">Abandon this session?</h2>
        <p className="m-muted">It is recorded as abandoned with the time focused so far. The task is not changed.</p>
        <div className="m-whatif-actions">
          <button className="m-btn m-btn-p" type="button" autoFocus disabled={busy !== null} onClick={() => void act({ action: "abandon" }, "abandon").then((reply) => reply && ended(reply))}>Abandon</button>
          <button className="m-btn" type="button" onClick={() => setConfirmAbandon(false)}>Keep going</button>
        </div>
      </div>
    </div>}
  </main>;
}
