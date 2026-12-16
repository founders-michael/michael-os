"use client";

import { useState } from "react";
import { FlaskConical, Play } from "lucide-react";
import { TextArea } from "@/components/admin/ui/fields";
import { Badge, Callout, Card, KeyValue } from "@/components/admin/ui/primitives";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { formatCost, formatNumber } from "@/lib/admin/format";
import type { MessagePreview } from "@/lib/admin/engine-admin";
import { ROUTES } from "@/lib/ai-config-model";

const EXAMPLES = ["Plan my week around gym and reading", "Add milk to my tasks", "What should I do first today?", "How am I doing on my goals?"];
export const OUTCOME_LABEL = { answered: { label: "Passes as written", tone: "ok" }, corrected: { label: "Corrected before it is shown", tone: "warn" }, withheld: { label: "Withheld", tone: "bad" } } as const;

/** What the guards found in a reply, in words. */
export function GuardResult({ check }: { check: NonNullable<MessagePreview["reply"]> }) {
  const outcome = OUTCOME_LABEL[check.outcome];
  return <div className="adm-stack" style={{ gap: 8 }}>
    <div className="adm-row" style={{ gap: 8 }}><Badge tone={outcome.tone} dot>{outcome.label}</Badge>
      {check.unsupportedFigures > 0 && <Badge tone="warn">{check.unsupportedFigures} {check.unsupportedFigures === 1 ? "number" : "numbers"} from nowhere</Badge>}
      {check.inventedTimes.length > 0 && <Badge tone="warn">Invented {check.inventedTimes.join(", ")}</Badge>}
      {check.falseSaveClaim && <Badge tone="warn">Claims a save</Badge>}
    </div>
    {check.outcome !== "answered" && <p style={{ margin: 0, fontSize: 13 }}><span className="adm-muted">The person would read:</span> {check.delivered}</p>}
  </div>;
}

/** Type a message, see how the published routing would handle it. Nothing is sent to a model and nothing is stored. */
export function RoutingTest({ toolLabels, prices }: { toolLabels: Record<string, string>; prices: Record<string, { inputInr: number | null; outputInr: number | null }> }) {
  const { run, pending } = useAdminAction();
  const [message, setMessage] = useState(EXAMPLES[0]!);
  const [reply, setReply] = useState("");
  const [result, setResult] = useState<MessagePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = result ? [result.intents.planning && "a plan for their time", result.intents.month && "a month plan", result.intents.priorities && "what to do first", result.intents.briefing && "a briefing of the day", result.intents.context && `their saved context (${result.intents.context})`].filter(Boolean) : [];
  const price = result ? prices[result.model] : undefined;
  const readCost = result && price && price.inputInr !== null ? (result.estimatedInputTokens * price.inputInr) / 1_000_000 : null;
  return <Card title="Try a message" description="Runs the engine's own reading of it with the live routing. No model is called and the message is not stored."
    actions={<Badge><FlaskConical size={12} aria-hidden="true" /> Dry run</Badge>}>
    <div className="adm-grid adm-grid-2">
      <form className="adm-stack" style={{ gap: 12 }} onSubmit={async (event) => {
        event.preventDefault();
        const response = await run<MessagePreview>("/api/admin/ai/preview", { body: { message, ...(reply.trim() ? { reply } : {}) }, refresh: false });
        if (response.ok) { setResult(response.data); setError(null); } else { setResult(null); setError(response.error); }
      }}>
        <TextArea label="Message" value={message} onChange={setMessage} rows={3} maxLength={2_000} />
        <div className="adm-row" style={{ gap: 6, flexWrap: "wrap" }}>{EXAMPLES.map((example) => <button key={example} type="button" className="adm-chip" aria-current={example === message ? "true" : undefined} onClick={() => setMessage(example)}>{example}</button>)}</div>
        <TextArea label="A reply to check (optional)" value={reply} onChange={setReply} rows={2} maxLength={6_000} placeholder="I've added milk to your tasks." help="The three guards judge it as they would a real one." />
        <div><button type="submit" className="adm-btn adm-btn-primary" disabled={pending || !message.trim()}><Play aria-hidden="true" />{pending ? "Reading…" : "Run"}</button></div>
      </form>
      <div aria-live="polite">
        {error && <Callout tone="bad" title="Not available">{error}</Callout>}
        {!error && !result && <p className="adm-muted" style={{ margin: 0 }}>The result appears here: what the engine understands, which route and model it picks, what it looks up first and how much it reads.</p>}
        {result && <div className="adm-stack" style={{ gap: 14 }}>
          <KeyValue items={[
            ["Understood as", read.length ? `Asking for ${read.join(", ")}` : "A general question"],
            ["Route", ROUTES.find((route) => route.key === result.route)?.label ?? result.route],
            ["Model", <span key="m" className="adm-mono">{result.model}</span>],
            ["If it fails", result.fallbackModel ? <span key="f" className="adm-mono">{result.fallbackModel}</span> : "No second model; the person is told to try again"],
            ["Looked up first", result.lookups.length ? result.lookups.map((name) => toolLabels[name] ?? name).join(", ") : "Nothing; the model decides"],
            ...(result.planDates ? [["Planner dates", `${result.planDates[0]} to ${result.planDates[1]}`] as const] : []),
            ["Reads about", `${formatNumber(result.estimatedInputTokens)} tokens before any answer${readCost !== null ? `, ${formatCost(readCost)}` : ""}`],
            ["Time limit", `${result.timeoutMs / 1000} s`],
          ]} />
          {result.reply && <section><h3 className="adm-section-title">Safety check of the reply</h3><GuardResult check={result.reply} /></section>}
        </div>}
      </div>
    </div>
  </Card>;
}
