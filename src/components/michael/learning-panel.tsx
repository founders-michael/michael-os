"use client";

/**
 * Insights → What Michael has learned (PR 3, E8). Three parts, kept visibly apart:
 *   - Observed: counts from the user's own records, each marked measured, with the period it covers.
 *   - Suggested: changes the engine's published rules infer from that evidence, each with the evidence, a
 *     confidence label (the amount of evidence, not a probability) and exactly what Apply would change.
 *     Nothing changes until Apply; "Not now" silences it, and dismissing it twice silences it much longer.
 *   - Decided: the user's past Apply / Not now decisions.
 * Loaded after the page (the engine is called, but no model runs). Decisions wait for the server (§9.5).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Eye, History, LoaderCircle, Sparkles } from "lucide-react";
import { requestJson } from "@/lib/request-json";
import { notify } from "@/lib/notifications";
import { proposalQuestion, type Observation } from "@/lib/learning-model";
import { describeWeekdays, WEEKDAY_LONG } from "@/lib/preference-proposals";

type Proposal = {
  key: string; kind: "AVOID_DAY_PART" | "FOCUS_LENGTH" | "HABIT_WEEKDAY"; confidence: "medium" | "high";
  dayPart?: "morning" | "evening"; habitTitle?: string; weekday?: number; before?: number[];
  change: { field: string; value: string | number | number[] };
  evidence: Record<string, number>;
  preview: string[];
};
type Learning = {
  observations: Observation[];
  proposals: Proposal[] | null;
  freshnessDays: number;
  history: Array<{ on: string; decision: string; what: string }>;
};

function evidenceLine(proposal: Proposal) {
  const e = proposal.evidence;
  if (proposal.kind === "AVOID_DAY_PART") return `You removed ${e.deselectedInPart} of ${e.proposedInPart} ${proposal.dayPart} sessions the planner suggested, and kept ${e.proposedOutside - e.deselectedOutside} of ${e.proposedOutside} at other times.`;
  if (proposal.kind === "FOCUS_LENGTH") return `${e.nearMedian} of your last ${e.sessions} completed focus sessions lasted within ten minutes of ${Math.round(e.medianMinutes)} minutes; the planner uses ${e.currentMinutes}. The newest was ${e.latestDaysAgo === 0 ? "today" : `${e.latestDaysAgo} days ago`}.`;
  return `“${proposal.habitTitle}” was checked in on ${e.doneOnDay} of ${e.scheduledOnDay} scheduled ${WEEKDAY_LONG[proposal.weekday ?? 1]}s, and on ${e.doneOtherDays} of ${e.scheduledOtherDays} of its other days (${describeWeekdays((proposal.before ?? []).filter((day) => day !== proposal.weekday))}).`;
}

const CONFIDENCE_WORDS = { medium: "Some evidence: just past the minimum the rule needs", high: "Strong evidence: at least twice the minimum the rule needs" } as const;

export default function LearningPanel() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const key = ["learning"];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const result = await requestJson<Learning>("/api/learning");
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
    staleTime: 60_000,
    retry: false,
  });

  async function decide(proposal: Proposal, decision: "accept" | "dismiss") {
    setBusy(`${proposal.key}:${decision}`); setError("");
    const result = await requestJson<{ accepted?: boolean }>("/api/feedback/proposals", { method: "POST", body: JSON.stringify({ key: proposal.key, decision }) });
    setBusy(null);
    if (!result.ok) { setError(result.error); await queryClient.invalidateQueries({ queryKey: key }); return; }
    if (decision === "accept") notify.success("Change applied", proposal.preview[0]);
    await Promise.all([queryClient.invalidateQueries({ queryKey: key }), queryClient.invalidateQueries({ queryKey: ["feedback", "proposals"] })]);
  }

  return <section className="m-card m-learning" aria-labelledby="learning-title">
    <div className="knowledge-page-title"><span><Sparkles size={17} /></span><div><h2 id="learning-title">What Michael has learned</h2><p>What your records show, kept apart from what Michael suggests because of it. Nothing changes until you press Apply.</p></div></div>
    {query.isPending && <p className="m-muted"><LoaderCircle className="spin" size={14} aria-hidden="true" /> Reading your records…</p>}
    {query.isError && <p className="settings-error" role="alert">{query.error.message}</p>}
    {query.data && <>
      <h3 className="m-learning-h"><Eye size={15} aria-hidden="true" /> Observed <small className="m-muted">counted from your records</small></h3>
      <dl className="m-learning-observations">
        {query.data.observations.map((item) => <div key={item.key} className={item.enough ? "" : "m-learning-thin"}>
          <dt>{item.label}{item.period && <small className="m-muted"> · {item.period.from} – {item.period.to}</small>}</dt>
          <dd><strong>{item.value}</strong><span className="m-muted">{item.detail}</span></dd>
        </div>)}
      </dl>

      <h3 className="m-learning-h"><Sparkles size={15} aria-hidden="true" /> Suggested <small className="m-muted">inferred by published rules, never applied on their own</small></h3>
      {query.data.proposals === null && <p className="m-muted">Suggestions can&apos;t be worked out right now; the observations above are unaffected.</p>}
      {query.data.proposals?.length === 0 && <p className="m-muted">No suggestions: none of the rules has enough recent evidence (from the last {query.data.freshnessDays} days) to suggest a change.</p>}
      {query.data.proposals?.map((proposal) => <div key={proposal.key} className="m-proposal">
        <h4 className="m-proposal-title">{proposalQuestion(proposal)}</h4>
        <p className="m-muted">{evidenceLine(proposal)}</p>
        <p className="m-learning-confidence">{CONFIDENCE_WORDS[proposal.confidence]}</p>
        <p className="m-proposal-label">Apply would change:</p>
        <ul className="m-proposal-preview">{proposal.preview.map((line) => <li key={line} className="m-mono">{line}</li>)}</ul>
        <div className="m-proposal-actions">
          <button type="button" className="m-btn m-btn-g" disabled={Boolean(busy)} onClick={() => void decide(proposal, "dismiss")}>{busy === `${proposal.key}:dismiss` && <LoaderCircle className="spin" size={14} aria-hidden="true" />}Not now</button>
          <button type="button" className="m-btn m-btn-p" disabled={Boolean(busy)} onClick={() => void decide(proposal, "accept")}>{busy === `${proposal.key}:accept` ? <LoaderCircle className="spin" size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}Apply</button>
        </div>
      </div>)}
      {error && <p className="settings-error" role="alert">{error}</p>}

      {query.data.history.length > 0 && <>
        <h3 className="m-learning-h"><History size={15} aria-hidden="true" /> Decided <small className="m-muted">your answers to earlier suggestions</small></h3>
        <ul className="m-learning-history">{query.data.history.map((row, index) => <li key={`${row.on}-${index}`}><span className="m-mono">{row.on}</span> <strong>{row.decision}</strong> {row.what}</li>)}</ul>
      </>}
    </>}
  </section>;
}
