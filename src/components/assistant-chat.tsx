"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle, ArrowUp, Brain, Building2, CalendarClock, Check, CircleHelp, ClipboardCheck, CornerDownLeft, Eye, Gauge, Link2,
  ListOrdered, ListTodo, LoaderCircle, Lock, MessageSquare, MessageSquarePlus, ShieldCheck, Shuffle, Sparkles, Trash2,
  TrendingUp, Users, X, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { PlannerReviewProposal } from "@/lib/calendar-planner-contract";
import {
  DRAFT_DESTINATIONS, DRAFT_LABELS, draftRequestBody, fieldsFor, missingRequiredFields, resolveDraftPath,
  type DraftValues, type RecordDraft,
} from "@/lib/ai/draft-model";
import { drainStreamFrames, parseStreamEvent, type AIStreamEvent } from "@/lib/ai/agent-events";
import { advanceTurnProgress, PRESENCE_LABELS, presenceStateFor, TURN_ACCEPTED, TURN_SENDING, type TurnProgress } from "@/lib/ai/assistant-presence";
import MichaelPresence from "@/components/michael/michael-presence";
import MichaelThinking from "@/components/michael/michael-thinking";
import MichaelExplanation from "@/components/michael/michael-explanation";
import MichaelMessageText from "@/components/michael/michael-message-text";
import MichaelActionCard from "@/components/michael/michael-action-card";
import { useStickToBottom } from "@/components/michael/use-stick-to-bottom";
import { AnimatedItem, AnimatedList } from "@/components/motion/animated-list";
import { useConfirmation } from "@/components/ux/confirmation-provider";
import AiConsentPrompt from "@/components/michael/ai-consent-prompt";
import type { AiConsentDto } from "@/lib/ai-consent-service";
import { IDEMPOTENCY_HEADER } from "@/lib/idempotency-header";

type Product = "lifestyle" | "work";
type ChatMessage = { role: "user" | "assistant"; content: string; usedSavedData?: boolean; toolActivity?: { name: string; status: "completed" | "unavailable" | "failed" }[]; planningProposal?: PlannerReviewProposal; drafts?: RecordDraft[]; reveal?: boolean };

type StarterPrompt = { prompt: string; icon: LucideIcon };
type Capability = { title: string; action: string; description: string; prompt: string; icon: LucideIcon };

/**
 * Where an empty conversation can start. A chip sends its text exactly as
 * shown; a card sends its prompt. Every card names work Michael does with a
 * real tool — the planner (`prepare_schedule_proposal`), the ranking
 * (`get_task_priorities`, `get_work_task_priorities`), the daily review,
 * delivery risk and dependency analysis — never a capability it lacks.
 */
const starters: Record<Product, { prompts: StarterPrompt[]; capabilities: Capability[] }> = {
  lifestyle: {
    prompts: [
      { prompt: "Help me prioritize overdue tasks", icon: ListTodo },
      { prompt: "Help me reorganize my day", icon: Shuffle },
      { prompt: "Summarize my weekly progress", icon: TrendingUp },
    ],
    capabilities: [
      { title: "Plan my day", action: "Draft schedule", description: "Sessions from the planner that fit your free time. Nothing is saved until you approve.", prompt: "Plan my day around my open tasks.", icon: CalendarClock },
      { title: "What to do first", action: "Rank tasks", description: "Your open tasks in order, each with the reason it ranks where it does.", prompt: "What should I focus on today?", icon: ListOrdered },
      { title: "Review my day", action: "Daily review", description: "What you planned, what you finished and what is still open.", prompt: "Review my day: what did I plan, and what did I finish?", icon: ClipboardCheck },
    ],
  },
  work: {
    prompts: [
      { prompt: "Summarize this organization", icon: Building2 },
      { prompt: "Who is in the organization directory?", icon: Users },
      { prompt: "What can you help me with in WorkOS?", icon: CircleHelp },
    ],
    capabilities: [
      { title: "What to work on first", action: "Rank work", description: "Open work tasks you can see, in order, each with its reason.", prompt: "What should we work on first?", icon: ListOrdered },
      { title: "Delivery risk", action: "Check risk", description: "Which projects may miss their dates, and what is driving it.", prompt: "Which of our projects are at risk of missing their dates?", icon: Gauge },
      { title: "Blocked work", action: "Find blockers", description: "Tasks waiting on other tasks, and the chains holding them up.", prompt: "Which work tasks are blocked, and by what?", icon: Link2 },
    ],
  },
};

const WEEKDAY_LABELS = [
  { value: 1, label: "Mon" }, { value: 2, label: "Tue" }, { value: 3, label: "Wed" },
  { value: 4, label: "Thu" }, { value: 5, label: "Fri" }, { value: 6, label: "Sat" }, { value: 7, label: "Sun" },
];

/**
 * An unsaved record Michael proposed, rendered as a real form.
 *
 * The Save button posts to the same endpoint the matching screen uses, under
 * the user's own session, so the server applies its usual validation and
 * authorization and no route ever accepts a model-authored payload. Nothing is
 * written until the user presses it.
 */
/**
 * Phase 6 feedback: what the user did with a draft. Only the chat knows a draft
 * was discarded, so it reports both outcomes. Best effort — a lost report never
 * affects the draft, and it carries only the draft's kind, never its fields.
 */
function reportDraftOutcome(draft: RecordDraft, kind: "DRAFT_SAVED" | "DRAFT_DISCARDED", organizationId?: string) {
  const path = draft.kind === "organizationMemory"
    ? (organizationId ? `/api/organizations/${encodeURIComponent(organizationId)}/feedback/outcomes` : null)
    : "/api/feedback/outcomes";
  if (!path) return;
  void fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ kind, subject: draft.kind }) }).catch(() => undefined);
}

function AssistantDraftCard({ draft, organizationId, onResolved }: { draft: RecordDraft; organizationId?: string; onResolved?: () => void }) {
  const [values, setValues] = useState<DraftValues>(draft.values);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [discarded, setDiscarded] = useState(false);
  // E7: one key per draft, so a Save retried after a lost response replays the first save instead of creating a
  // second record. The server releases the key when a save fails, so correcting the form and saving again works.
  const [idempotencyKey] = useState(() => `draft_${crypto.randomUUID().replaceAll("-", "")}`);

  const fields = fieldsFor(draft.kind, values);
  const missing = missingRequiredFields(draft.kind, values);
  const label = DRAFT_LABELS[draft.kind];
  const destination = DRAFT_DESTINATIONS[draft.kind];
  // A WorkOS endpoint names the organization only here, from this page, never from the draft.
  const endpoint = resolveDraftPath(draft.endpoint, organizationId);
  const destinationHref = resolveDraftPath(destination.href, organizationId);
  const body = saved ? null : draftRequestBody({ ...draft, values });

  const set = (name: string, value: unknown) => setValues((current) => ({ ...current, [name]: value }));

  async function save() {
    // Rebuilt from the edited values rather than the proposed ones, so what is
    // sent is what the user sees in the form.
    const payload = draftRequestBody({ ...draft, values });
    if (!payload) { setError("Fill in the required details before saving."); return; }
    if (!endpoint) { setError(`Open this chat from your organization to save this ${label}.`); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json", [IDEMPOTENCY_HEADER]: idempotencyKey },
        cache: "no-store", body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || `Could not save this ${label}.`);
      setSaved(true);
      onResolved?.();
      reportDraftOutcome(draft, "DRAFT_SAVED", organizationId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not save this ${label}.`);
    } finally { setBusy(false); }
  }

  function discard() {
    setDiscarded(true);
    setError("");
    onResolved?.();
    reportDraftOutcome(draft, "DRAFT_DISCARDED", organizationId);
  }

  if (discarded) return <MichaelActionCard className="assistant-draft-card" label={`Draft ${label}`} pending={false}>
    <p className="assistant-draft-note" role="status">Discarded. Nothing was saved.</p>
  </MichaelActionCard>;

  return <MichaelActionCard className="assistant-draft-card" label={`Draft ${label}`} pending={!saved}>
    <div className="assistant-draft-heading">
      <strong>Draft {label}</strong>
      <span className={saved ? "assistant-draft-saved-badge" : "assistant-plan-draft"}>{saved ? "SAVED" : "NOT SAVED"}</span>
    </div>

    {!saved && missing.length > 0 && <p className="assistant-draft-missing">
      <AlertCircle size={13} /> Still needed: {missing.map((name) => fields.find((field) => field.name === name)?.label ?? name).join(", ")}
    </p>}

    <div className="assistant-draft-fields">
      {fields.map((field) => {
        const value = values[field.name];
        const id = `draft-${draft.kind}-${field.name}`;
        const incomplete = missing.includes(field.name);
        return <div key={field.name} className={`assistant-draft-field${incomplete ? " assistant-draft-field-missing" : ""}`}>
          <label htmlFor={id}>{field.label}{field.required && <span aria-hidden="true"> *</span>}</label>
          {field.type === "textarea" ? (
            <textarea id={id} rows={2} maxLength={field.maxLength} disabled={busy || saved}
              value={typeof value === "string" ? value : ""} onChange={(event) => set(field.name, event.target.value)} />
          ) : field.type === "select" ? (
            <select id={id} disabled={busy || saved} value={typeof value === "string" ? value : ""}
              onChange={(event) => set(field.name, event.target.value)}>
              <option value="">Choose…</option>
              {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          ) : field.type === "weekdays" ? (
            <div className="assistant-draft-weekdays" role="group" aria-labelledby={id}>
              {WEEKDAY_LABELS.map((day) => {
                const selectedDays = Array.isArray(value) ? value as number[] : [];
                const active = selectedDays.includes(day.value);
                return <button key={day.value} type="button" disabled={busy || saved}
                  className={active ? "assistant-draft-weekday-on" : ""} aria-pressed={active}
                  onClick={() => set(field.name, active ? selectedDays.filter((item) => item !== day.value) : [...selectedDays, day.value].sort((a, b) => a - b))}>
                  {day.label}
                </button>;
              })}
            </div>
          ) : field.type === "number" ? (
            <span className="assistant-draft-number">
              <input id={id} type="number" min={field.min} max={field.max} disabled={busy || saved}
                value={typeof value === "number" ? value : ""}
                onChange={(event) => set(field.name, event.target.value === "" ? undefined : Number(event.target.value))} />
              {field.unit && <small>{field.unit}</small>}
            </span>
          ) : (
            <input id={id} disabled={busy || saved}
              type={field.type === "date" ? "date" : field.type === "time" ? "time" : "text"}
              {...(field.type === "text" ? { maxLength: field.maxLength, placeholder: field.placeholder } : {})}
              value={typeof value === "string" ? value : ""} onChange={(event) => set(field.name, event.target.value)} />
          )}
        </div>;
      })}
    </div>

    {draft.kind === "calendarEvent" && !saved && <p className="assistant-draft-note">Times are in {draft.timeZone}.</p>}
    {error && <p className="assistant-plan-error" role="alert">{error}</p>}

    {saved
      ? <p className="assistant-plan-success" role="status">Saved.{destinationHref && <> <Link href={destinationHref}>Open {destination.label}</Link></>}</p>
      : <div className="assistant-draft-actions">
          <button type="button" className="m-btn m-btn-g" disabled={busy} onClick={discard}>Discard</button>
          <button type="button" className="assistant-plan-apply" disabled={busy || !body} onClick={() => void save()}>
            {busy ? <LoaderCircle size={15} className="assistant-spin" /> : <Check size={15} />}Save {label}
          </button>
        </div>}
  </MichaelActionCard>;
}

function AssistantProposalCard({ proposal, timeZone, onResolved }: { proposal: PlannerReviewProposal; timeZone: string; onResolved?: () => void }) {
  const [selected, setSelected] = useState(proposal.proposedActivities.map(({ selectionId }) => selectionId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const details = new Map(proposal.taskDetails.map((task) => [task.id, task]));
  async function apply() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/calendar/plan/apply", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ approvalToken: proposal.approvalToken, selectedSessionIds: selected }) });
      const result = await response.json() as { result?: { createdCount: number }; error?: string };
      if (!response.ok || !result.result) throw new Error(result.error ?? "Could not apply this schedule draft.");
      setNotice(`${result.result.createdCount} selected session${result.result.createdCount === 1 ? " was" : "s were"} added to your calendar.`);
      onResolved?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not apply this schedule draft."); }
    finally { setBusy(false); }
  }
  const display = (value: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en", { timeZone, ...options }).format(new Date(value));
  return <MichaelActionCard className="assistant-plan-card" label="Schedule proposal" pending={!notice}>
    <div className="assistant-plan-heading"><div><strong>Draft schedule · {proposal.solverStatus === "OPTIMAL" ? "best fit" : "feasible"}</strong><span>{proposal.summary.tasksScheduled} tasks · {proposal.summary.minutesScheduled} minutes proposed · {timeZone}</span></div><span className="assistant-plan-draft">NOT SAVED</span></div>
    {proposal.warnings.length > 0 && <ul className="assistant-plan-warnings">{proposal.warnings.slice(0, 5).map((warning) => <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>)}</ul>}
    {proposal.proposedActivities.length ? <div className="assistant-plan-sessions">{proposal.proposedActivities.map((session) => {
      const task = details.get(session.taskId);
      return <label key={session.selectionId} className="assistant-plan-session"><input type="checkbox" checked={selected.includes(session.selectionId)} disabled={busy || !!notice} onChange={(event) => setSelected((current) => event.target.checked ? [...current, session.selectionId] : current.filter((id) => id !== session.selectionId))} /><span><strong>{task?.title ?? "Task"}</strong><small>{display(session.startAt, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} – {display(session.endAt, { hour: "numeric", minute: "2-digit" })} · {session.durationMinutes} min · {timeZone}</small></span></label>;
    })}</div> : <p className="assistant-plan-empty">No task sessions fit in this range.</p>}
    {proposal.unscheduledTasks.length > 0 && <details className="assistant-plan-unscheduled"><summary>{proposal.unscheduledTasks.length} tasks not scheduled</summary><ul>{proposal.unscheduledTasks.map((task) => <li key={task.taskId}>{details.get(task.taskId)?.title ?? "Task"}: {task.reason}</li>)}</ul></details>}
    {error && <p className="assistant-plan-error" role="alert">{error} <Link href="/calendar">Open calendar</Link> to review your schedule or make a fresh draft.</p>}
    {notice ? <p className="assistant-plan-success" role="status">{notice} <Link href="/calendar">Open calendar</Link></p> : <button type="button" className="assistant-plan-apply" disabled={busy || selected.length === 0} onClick={() => void apply()}>{busy ? <LoaderCircle size={15} className="assistant-spin" /> : <Check size={15} />}Approve {selected.length} selected session{selected.length === 1 ? "" : "s"}</button>}
  </MichaelActionCard>;
}

type ConversationSummary = { id: string; title: string; messageCount: number; lastMessageAt: string | null };

export default function AssistantChat({ product, organizationId, organizationName, timeZone, enabled, requiresUnpaidTierAcknowledgement, providerName, consent, initialPrompt, sources, memory }: {
  product: Product;
  organizationId?: string;
  organizationName?: string;
  timeZone?: string;
  enabled: boolean;
  requiresUnpaidTierAcknowledgement: boolean;
  /** Who processes messages, from the running configuration; null when AI is not configured. */
  providerName?: string | null;
  /** The user's stored AI consent; null when AI is not configured. */
  consent: AiConsentDto | null;
  initialPrompt?: string;
  /** What Michael can read, from its own read tools (LifestyleOS only). */
  sources?: Array<{ label: string; detail: string }>;
  /** The saved routine Michael plans around (LifestyleOS only). */
  memory?: string[];
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState(initialPrompt ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [consented, setConsented] = useState(consent?.granted ?? false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [historyError, setHistoryError] = useState("");
  // True until the first list arrives, so the panel shows a loader rather
  // than claiming there are no saved conversations.
  const [historyLoading, setHistoryLoading] = useState(true);
  // The conversation being opened, so its row carries the spinner.
  const [openingId, setOpeningId] = useState<string | null>(null);
  const confirm = useConfirmation();
  // Live progress for the in-flight turn, driven by the SSE events. Null when
  // nothing is in flight.
  const [progress, setProgress] = useState<TurnProgress | null>(null);
  // The reply currently being revealed, by message index.
  const [revealingIndex, setRevealingIndex] = useState<number | null>(null);
  // Drafts and schedule proposals shown but not yet saved or approved.
  const [pendingApprovals, setPendingApprovals] = useState<ReadonlySet<string>>(() => new Set());
  const [composerFocused, setComposerFocused] = useState(false);
  // "What Michael can see" slides over the conversation instead of taking a column.
  const [contextOpen, setContextOpen] = useState(false);
  const contextToggleRef = useRef<HTMLButtonElement>(null);
  const contextCloseRef = useRef<HTMLButtonElement>(null);
  // Bumped when the whole transcript is replaced, so a switched-to
  // conversation appears at once instead of animating in message by message.
  const [transcriptEpoch, setTranscriptEpoch] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollToEnd = useStickToBottom(listRef);

  const presenceState = presenceStateFor({
    requestInFlight: busy,
    turn: progress,
    revealing: revealingIndex !== null,
    failed: Boolean(error),
    pendingApprovals: pendingApprovals.size,
    userComposing: composerFocused && draft.trim().length > 0,
  });

  const resolveApproval = useCallback((key: string) => setPendingApprovals((current) => {
    if (!current.has(key)) return current;
    const next = new Set(current);
    next.delete(key);
    return next;
  }), []);

  const finishReveal = useCallback((index: number) => {
    setRevealingIndex((current) => current === index ? null : current);
    // Revealed once is enough: a later re-render must not replay it.
    setMessages((current) => current[index]?.reveal ? current.map((entry, position) => position === index ? { ...entry, reveal: false } : entry) : current);
  }, []);

  function resetTranscriptState() {
    setPendingApprovals(new Set());
    setRevealingIndex(null);
    setTranscriptEpoch((epoch) => epoch + 1);
  }

  const loadConversations = useCallback(async () => {
    try {
      const response = await fetch(`/api/ai/conversations?product=${product}${organizationId ? `&organizationId=${encodeURIComponent(organizationId)}` : ""}`);
      const body = await response.json().catch(() => ({})) as { conversations?: ConversationSummary[]; error?: string };
      if (!response.ok) {
        // Say so rather than rendering an empty list: a silent failure is
        // indistinguishable from having no conversations, which hides an
        // outage behind a plausible-looking empty state.
        setHistoryError(body.error || "Conversation history is unavailable.");
        setConversations([]);
        return;
      }
      setHistoryError("");
      setConversations(body.conversations ?? []);
    } catch {
      setHistoryError("Conversation history could not be reached.");
      setConversations([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [product, organizationId]);

  useEffect(() => { void Promise.resolve().then(loadConversations); }, [loadConversations]);

  // Opening the panel moves focus into it; closeContext hands it back to the toggle.
  useEffect(() => { if (contextOpen) contextCloseRef.current?.focus(); }, [contextOpen]);

  function closeContext() {
    setContextOpen(false);
    contextToggleRef.current?.focus();
  }

  /** Creates a conversation so the next exchange is persisted. */
  async function ensureConversation(): Promise<string | null> {
    if (conversationId) return conversationId;
    try {
      const response = await fetch("/api/ai/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product, ...(organizationId ? { organizationId } : {}) }),
      });
      const body = await response.json().catch(() => ({})) as { conversation?: { id: string }; error?: string };
      if (!response.ok) {
        setHistoryError(body.error || "This conversation will not be saved.");
        return null;
      }
      const id = body.conversation?.id ?? null;
      if (id) {
        setConversationId(id);
        setHistoryError("");
      }
      return id;
    } catch {
      setHistoryError("This conversation will not be saved.");
      return null;
    }
  }

  function startNewChat() {
    setConversationId(null);
    setMessages([]);
    setError("");
    setDraft("");
    resetTranscriptState();
  }

  async function openConversation(id: string) {
    setSwitching(true);
    setOpeningId(id);
    setError("");
    try {
      const response = await fetch(`/api/ai/conversations/${id}/messages?limit=100`);
      const body = await response.json() as { messages?: Array<{ role: "user" | "assistant"; content: string; toolActivity?: ChatMessage["toolActivity"] }>; error?: string };
      if (!response.ok) throw new Error(body.error || "That conversation could not be opened.");
      setConversationId(id);
      resetTranscriptState();
      setMessages((body.messages ?? []).map((entry) => ({
        role: entry.role,
        content: entry.content,
        toolActivity: entry.toolActivity,
        usedSavedData: (entry.toolActivity ?? []).some((tool) => tool.status === "completed"),
      })));
      scrollToEnd({ force: true, instant: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That conversation could not be opened.");
    } finally {
      setSwitching(false);
      setOpeningId(null);
    }
  }

  /** Runs inside the confirmation dialog: a rejection keeps it open with an error, so a failed delete is never silent. */
  async function removeConversation(id: string) {
    const response = await fetch(`/api/ai/conversations/${id}`, { method: "DELETE" });
    if (!response.ok) throw new Error("delete failed");
    if (id === conversationId) startNewChat();
    setConversations((current) => current.filter((conversation) => conversation.id !== id));
    await loadConversations();
  }

  function askToRemove(conversation: ConversationSummary) {
    void confirm({
      title: `Delete “${conversation.title}”?`,
      description: "This conversation and all of its messages will be permanently deleted. This cannot be undone.",
      confirmLabel: "Delete chat",
      destructive: true,
    }, () => removeConversation(conversation.id));
  }
  const canSend = enabled && !busy && draft.trim().length > 0 && (!requiresUnpaidTierAcknowledgement || acknowledged);

  async function send(value: string) {
    const message = value.trim();
    if (!message || busy || !enabled || (requiresUnpaidTierAcknowledgement && !acknowledged)) return;
    setBusy(true);
    setError("");
    const previous = messages.at(-1)?.role === "user" && messages.at(-1)?.content === message ? messages.slice(0, -1) : messages;
    const priorMessages = previous.map(({ role, content }) => ({ role, content }));
    setMessages([...previous, { role: "user", content: message }]);
    setDraft("");
    // Show Michael working at once — creating the conversation and opening the
    // stream can take a moment, and silence then reads as nothing happening.
    setProgress(TURN_SENDING);
    // Back to the newest message even if the user had scrolled up to reread.
    scrollToEnd({ force: true });
    try {
      // A conversation id makes the server the source of history; priorMessages
      // is sent only as the fallback for an unsaved session.
      const activeId = await ensureConversation();
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product,
          ...(organizationId ? { organizationId } : {}),
          ...(activeId ? { conversationId: activeId } : { history: priorMessages }),
          message,
          dataUseAcknowledged: acknowledged,
          stream: true,
        }),
      });

      // Authorization and configuration refusals still arrive as an ordinary
      // status with a JSON body: a stream only opens for a request that was
      // going to be served.
      if (!response.ok || !response.body) {
        const refusal = await response.json().catch(() => ({})) as { error?: string; code?: string };
        // Withdrawn in another tab: show the consent step again rather than a dead end.
        if (refusal.code === "AI_CONSENT_REQUIRED") setConsented(false);
        throw new Error(refusal.error || "Michael couldn't respond. Please try again.");
      }

      setProgress(TURN_ACCEPTED);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let delivered: Extract<AIStreamEvent, { type: "message" }> | null = null;
      let failure = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        // A frame can straddle two network reads, so the trailing partial is
        // carried over rather than parsed.
        const { payloads, rest } = drainStreamFrames(buffer);
        buffer = rest;
        for (const payload of payloads) {
          const event = parseStreamEvent(payload);
          if (!event) continue;
          if (event.type === "message") delivered = event;
          else if (event.type === "error") failure = event.message;
          // Everything else is progress. A ping carries no meaning and leaves it unchanged.
          else setProgress((current) => advanceTurnProgress(current, event));
        }
      }

      if (failure) throw new Error(failure);
      // The stream ended with no answer and no reported failure: a dropped
      // connection, which must not be shown as an empty reply.
      if (!delivered?.content) throw new Error("The connection to Michael was interrupted. Please retry.");
      const answer = delivered;

      const answerIndex = previous.length + 1;
      const planningProposal = answer.planningProposal as PlannerReviewProposal | undefined;
      const drafts = answer.drafts as RecordDraft[] | undefined;
      setMessages((current) => [...current, {
        role: "assistant", content: answer.content, usedSavedData: answer.usedSavedData,
        toolActivity: answer.toolActivity, planningProposal, drafts, reveal: true,
      }]);
      const awaiting = [
        ...(drafts ?? []).map((_, draftIndex) => `${answerIndex}:draft:${draftIndex}`),
        ...(planningProposal ? [`${answerIndex}:proposal`] : []),
      ];
      if (awaiting.length) setPendingApprovals((current) => new Set([...current, ...awaiting]));
      setRevealingIndex(answerIndex);
      scrollToEnd();
      void loadConversations();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Michael couldn't respond. Please try again.");
      setDraft(message);
    } finally { setBusy(false); setProgress(null); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  const sendBlocked = busy || (requiresUnpaidTierAcknowledgement && !acknowledged);
  const hasSources = product === "lifestyle" && Boolean(sources?.length);
  const routine = product === "lifestyle" && memory?.length ? memory : null;
  const starting = messages.length === 0;
  const { prompts, capabilities } = starters[product];
  const stateTone = presenceState === "error" ? "danger" : presenceState === "awaiting_approval" ? "warn" : "ready";

  return <main className="m-page m-assistant">
    <div className="m-assist-layout">
    <aside className="m-card m-assist-history" aria-label="Conversations">
      <button type="button" className="m-btn m-assist-new" onClick={startNewChat} disabled={busy || switching}>
        <MessageSquarePlus size={16} aria-hidden="true" />New chat
      </button>
      <h2 className="m-navlabel">Recent</h2>
      <div className="m-assist-history-list">
        {historyError && <p className="m-assist-empty-history" role="alert"><AlertCircle size={13} aria-hidden="true" /> {historyError}</p>}
        {historyLoading
          ? <div className="m-assist-history-loading" role="status" aria-live="polite">
              <span className="m-assist-history-loading-label"><LoaderCircle size={14} className="my-day-spin" aria-hidden="true" />Loading conversations…</span>
              {[0, 1, 2, 3].map((row) => <span key={row} className="m-assist-history-skeleton" aria-hidden="true" />)}
            </div>
          : conversations.length === 0
          ? <p className="m-assist-empty-history">{historyError ? "History unavailable." : "No saved conversations yet."}</p>
          : <ul className="m-assist-conversations">{conversations.map((conversation) => <li
              className={`m-assist-conversation${conversation.id === conversationId ? " m-assist-conversation-on" : ""}`}
              key={conversation.id}
            >
              <button type="button" className="m-assist-conversation-open" title={conversation.title} aria-current={conversation.id === conversationId ? "true" : undefined} disabled={busy || switching} onClick={() => void openConversation(conversation.id)}>
                {openingId === conversation.id ? <LoaderCircle size={15} className="my-day-spin" aria-label="Opening" /> : <MessageSquare size={15} aria-hidden="true" />}<span>{conversation.title}</span>
              </button>
              <button
                type="button"
                className="m-btn m-btn-g m-ibtn m-assist-conversation-remove"
                aria-label={`Delete ${conversation.title}`}
                disabled={busy || switching}
                onClick={() => askToRemove(conversation)}
              ><Trash2 size={14} aria-hidden="true" /></button>
            </li>)}</ul>}
      </div>
      {(routine || providerName) && <div className="m-assist-history-foot">
        {routine && <section className="m-assist-routine" aria-labelledby="assistant-memory-title">
          <span className="m-assist-routine-icon" aria-hidden="true"><Brain size={16} /></span>
          <h2 id="assistant-memory-title">Your routine</h2>
          <ul className="m-assist-memory">{routine.map((item) => <li key={item} className="m-chip">{item}</li>)}</ul>
          <Link href="/settings" className="m-btn m-btn-sm m-assist-routine-edit">Edit routine</Link>
        </section>}
        {providerName && <p className="m-assist-provider m-muted"><Lock size={13} aria-hidden="true" /> Messages and the context Michael reads are processed by {providerName}.</p>}
      </div>}
    </aside>

    <section className="m-card m-assist-chat" aria-labelledby="assistant-title">
      <header className="m-assist-topbar">
        <div className="m-assist-identity">
          <MichaelPresence state={presenceState} size="sm" />
          <h1 id="assistant-title">Michael</h1>
          <span className="m-assist-state" data-tone={stateTone} aria-hidden="true">{presenceState === "idle" && <span className="m-live" />}{PRESENCE_LABELS[presenceState]}</span>
        </div>
        <p className="m-assist-scope m-muted">{product === "lifestyle" ? `Plans, tasks, goals, habits and calendar${timeZone ? ` · ${timeZone}` : ""}` : `${organizationName ?? "Your organization"} · organization context only`}</p>
        {hasSources && <button
          ref={contextToggleRef}
          type="button"
          className="m-btn m-btn-sm m-assist-context-toggle"
          aria-expanded={contextOpen}
          aria-controls="assistant-context"
          onClick={() => setContextOpen((open) => !open)}
        ><Eye size={15} aria-hidden="true" /><span>What Michael sees</span></button>}
      </header>

      {enabled && consent && !consented ? <div className="m-assist-transcript"><AiConsentPrompt consent={consent} onAgreed={() => { setConsented(true); setError(""); }} /></div> : !enabled ? <div className="m-assist-unavailable" role="status"><AlertCircle size={19} aria-hidden="true" /><div><strong>Assistant unavailable</strong><p>AI is not configured on this server yet. Set an AI provider in the environment to enable Michael.</p></div></div> : <>
        <div className="m-assist-transcript" ref={listRef} aria-label="Conversation" aria-live="polite" aria-relevant="additions text">
          {starting ? <div className="m-assist-hero">
            <span className="m-orbw m-assist-hero-orb" aria-hidden="true"><span className="m-ring" /><span className="m-ring m-r2" /><MichaelPresence state={presenceState} size="lg" /></span>
            <h2 className="m-assist-hero-title">What would you like help with?</h2>
            <p className="m-muted">{product === "lifestyle" ? "Michael reads your saved data only when it helps answer your question, and drafts changes for you to approve." : "Michael can summarize organization details available to your role."}</p>
          </div> : <div className="m-assist-messages" key={transcriptEpoch}><AnimatedList>{messages.map((message, index) => message.role === "user"
            ? <AnimatedItem as="article" className="m-assist-message m-assist-message-user" key={`${index}-user`} aria-label="You">
                <p className="m-bubble">{message.content}</p>
              </AnimatedItem>
            : <AnimatedItem as="article" className="m-assist-message m-assist-message-michael" key={`${index}-assistant`} aria-label="Michael">
                <MichaelPresence state={index === revealingIndex ? "responding" : "idle"} size="sm" className="m-assist-message-orb" />
                <div className="m-assist-message-body">
                  {message.toolActivity && message.toolActivity.length > 0 && <MichaelExplanation toolActivity={message.toolActivity} />}
                  <MichaelMessageText text={message.content} reveal={Boolean(message.reveal)} onDone={() => finishReveal(index)} />
                  {!message.usedSavedData && (!message.toolActivity || message.toolActivity.length === 0) && <span className="m-chip m-assist-recommendation"><Sparkles size={12} aria-hidden="true" /> Recommendation · no saved data read</span>}
                  {message.planningProposal && <AssistantProposalCard proposal={message.planningProposal} timeZone={timeZone ?? "Asia/Kolkata"} onResolved={() => resolveApproval(`${index}:proposal`)} />}
                  {message.drafts?.map((draft, draftIndex) => <AssistantDraftCard key={`${draft.kind}-${draftIndex}`} draft={draft} organizationId={organizationId} onResolved={() => resolveApproval(`${index}:draft:${draftIndex}`)} />)}
                </div>
              </AnimatedItem>)}</AnimatedList></div>}
          {progress && <MichaelThinking progress={progress} state={presenceState} />}
        </div>
        {error && <div className="m-assist-error" role="alert"><AlertCircle size={16} aria-hidden="true" /><span>{error}</span><button type="button" className="m-btn m-btn-sm" disabled={busy || !draft} onClick={() => void send(draft)}>Retry</button></div>}

        <div className="m-assist-footer">
          {starting && <div className="m-assist-prompts" role="group" aria-label="Suggested questions">{prompts.map(({ prompt, icon: Icon }) => <button type="button" className="m-prompt" key={prompt} disabled={sendBlocked} onClick={() => void send(prompt)}><Icon size={14} aria-hidden="true" />{prompt}</button>)}</div>}
          {requiresUnpaidTierAcknowledgement && <label className="m-assist-consent"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} /><span>I understand this development setup uses Gemini&apos;s unpaid tier, where submitted content may be used to improve Google products. I will avoid sending sensitive information.</span></label>}
          <form className="m-ai m-assist-composer" onSubmit={submit}>
            <div className="m-assist-composer-input">
              <Sparkles size={18} className="m-assist-composer-spark" aria-hidden="true" />
              <label className="sr-only" htmlFor="michael-message">Message Michael</label>
              <textarea id="michael-message" className="m-field" value={draft} onChange={(event) => setDraft(event.target.value)} onFocus={() => setComposerFocused(true)} onBlur={() => setComposerFocused(false)} maxLength={4000} rows={2} placeholder="Ask Michael to plan, draft or explain anything…" disabled={busy} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
            </div>
            <div className="m-assist-composer-bar">
              <p className="m-assist-composer-notes">
                <span><ShieldCheck size={14} aria-hidden="true" />Nothing changes until you approve</span>
                <span className="m-assist-composer-keys"><CornerDownLeft size={14} aria-hidden="true" />Enter to send · Shift + Enter for a new line</span>
              </p>
              <button type="submit" className="m-assist-send" aria-label="Send message" disabled={!canSend}><ArrowUp size={17} aria-hidden="true" /></button>
            </div>
          </form>
          {starting && <div className="m-assist-capabilities" role="group" aria-label="Things Michael can do">{capabilities.map(({ title, action, description, prompt, icon: Icon }) => <button
            type="button"
            className="m-assist-capability m-lift"
            key={title}
            disabled={sendBlocked}
            onClick={() => void send(prompt)}
          >
            <span className="m-assist-capability-top">
              <span className="m-assist-capability-icon" aria-hidden="true"><Icon size={16} /></span>
              <span className="m-chip" aria-hidden="true">{action}</span>
            </span>
            <strong>{title}</strong>
            <span className="m-assist-capability-detail">{description}</span>
          </button>)}</div>}
        </div>
      </>}

      {hasSources && <aside
        id="assistant-context"
        className="m-assist-drawer"
        data-open={contextOpen ? "true" : "false"}
        aria-labelledby="assistant-sources-title"
        inert={!contextOpen}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closeContext(); } }}
      >
        <div className="m-assist-drawer-head">
          <h2 className="m-eyebrow" id="assistant-sources-title"><Eye size={13} aria-hidden="true" /> What Michael can see</h2>
          <button ref={contextCloseRef} type="button" className="m-btn m-btn-g m-ibtn" aria-label="Close what Michael can see" onClick={closeContext}><X size={16} aria-hidden="true" /></button>
        </div>
        <ul className="m-assist-sources">{sources!.map((source) => <li key={source.label}><strong>{source.label}</strong><span className="m-muted">{source.detail}</span></li>)}</ul>
        <p className="m-assist-panel-note m-muted">Michael reads these only when a question needs them. It cannot save or change anything itself.</p>
      </aside>}
    </section>
    </div>
  </main>;
}
