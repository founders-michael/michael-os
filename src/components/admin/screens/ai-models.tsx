"use client";

import { useId, useState } from "react";
import { PlugZap, Plus, Settings2, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { CheckField, TextField } from "@/components/admin/ui/fields";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, Callout, EmptyState } from "@/components/admin/ui/primitives";
import { Switch } from "@/components/admin/ui/switch";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { formatDuration, formatInr, formatNumber, formatPercent } from "@/lib/admin/format";
import { MODEL_NAME, type AiModel } from "@/lib/ai-config-model";

export type ModelRow = { model: AiModel; uses: string[]; runs: number; failures: number; avgMs: number | null; p95: string; isEngineDefault: boolean; catalogued: boolean };
type Form = { name: string; inputInr: string; outputInr: string; temperature: string; maxOutputTokens: string; useFor: Record<string, boolean> };

const USES = [{ key: "generalModel", label: "General questions" }, { key: "planningModel", label: "Planning" }, { key: "quickModel", label: "Quick actions" }, { key: "fallbackModel", label: "Fallback" }] as const;
const formOf = (model: AiModel | null, uses: readonly string[]): Form => ({
  name: model?.name ?? "", inputInr: model?.inputInr?.toString() ?? "", outputInr: model?.outputInr?.toString() ?? "", temperature: model?.temperature?.toString() ?? "", maxOutputTokens: model?.maxOutputTokens?.toString() ?? "",
  useFor: Object.fromEntries(USES.map((use) => [use.key, uses.includes(use.label)])),
});
const numberOr = (text: string) => (text.trim() === "" ? null : Number(text));

function problems(form: Form): Partial<Record<keyof Form, string>> {
  const bad = (text: string, min: number, max: number, whole = false) => { const value = numberOr(text); return value !== null && (!Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))); };
  return {
    ...(form.name && !MODEL_NAME.test(form.name) ? { name: "Use the exact name the provider gives it." } : {}),
    ...(bad(form.inputInr, 0, 100_000) ? { inputInr: "Rupees, 0 to 1,00,000." } : {}), ...(bad(form.outputInr, 0, 100_000) ? { outputInr: "Rupees, 0 to 1,00,000." } : {}),
    ...(bad(form.temperature, 0, 1) ? { temperature: "0 to 1." } : {}), ...(bad(form.maxOutputTokens, 400, 4_000, true) ? { maxOutputTokens: "A whole number, 400 to 4,000." } : {}),
  };
}

/** Adds a model or changes one. Prices are typed here from the provider's price list: none is assumed. */
function ModelDialog({ row, open, onOpenChange }: { row: ModelRow | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { run } = useAdminAction();
  const [form, setForm] = useState<Form>(() => formOf(row?.model ?? null, row?.uses ?? []));
  const wrong = problems(form);
  const set = (key: keyof Form) => (value: string) => setForm({ ...form, [key]: value });
  return <ConfirmDialog open={open} onOpenChange={onOpenChange} wide title={row ? `Configure ${row.model.name}` : "Add a model"} confirmLabel={row ? "Save" : "Add model"}
    description="A model of the provider the engine already uses. Leave a field empty to keep the engine's own setting."
    onConfirm={async ({ reason }) => {
      if (!form.name.trim()) return "Give the model's name.";
      const first = Object.values(wrong)[0];
      if (first) return String(first);
      const model: AiModel = { name: form.name.trim(), enabled: row?.model.enabled ?? true, inputInr: numberOr(form.inputInr), outputInr: numberOr(form.outputInr), temperature: numberOr(form.temperature), maxOutputTokens: numberOr(form.maxOutputTokens) };
      const before = row?.uses ?? [];
      const uses = Object.fromEntries(USES.filter((use) => form.useFor[use.key] !== before.includes(use.label)).map((use) => [use.key, form.useFor[use.key]]));
      const result = await run("/api/admin/ai/models", { body: { model, uses, reason }, success: "Saved." });
      return result.ok ? null : result.error;
    }}>
    <div className="adm-grid adm-grid-2" style={{ gap: 12 }}>
      <TextField label="Name" value={form.name} onChange={set("name")} mono disabled={Boolean(row)} maxLength={100} placeholder="gemini-…" error={wrong.name} help={row ? undefined : "Exactly as the provider names it."} autoComplete="off" />
      <TextField label="Longest answer, in tokens" value={form.maxOutputTokens} onChange={set("maxOutputTokens")} error={wrong.maxOutputTokens} placeholder="1200" help="Empty: 1,200." />
      <TextField label="₹ per 10 lakh tokens read" value={form.inputInr} onChange={set("inputInr")} error={wrong.inputInr} help="From the provider's price list, in rupees." />
      <TextField label="₹ per 10 lakh tokens written" value={form.outputInr} onChange={set("outputInr")} error={wrong.outputInr} help="Costs use today's price, past days too." />
      <TextField label="Temperature" value={form.temperature} onChange={set("temperature")} error={wrong.temperature} placeholder="0.2" help="0 is steady, 1 is varied. Empty: 0.2." />
      <fieldset style={{ border: 0, margin: 0, padding: 0 }}><legend className="adm-field-label">Used for</legend><div className="adm-stack" style={{ gap: 6 }}>{USES.map((use) => <CheckField key={use.key} label={use.label} checked={form.useFor[use.key]!} onChange={(checked) => setForm({ ...form, useFor: { ...form.useFor, [use.key]: checked } })} />)}</div></fieldset>
    </div>
  </ConfirmDialog>;
}

export function AddModel({ allowed }: { allowed: boolean }) {
  const [open, setOpen] = useState(false);
  return <><Guarded allowed={allowed} permission="ai.models" label="Add a model"><button type="button" className="adm-btn adm-btn-sm adm-btn-primary" onClick={() => setOpen(true)}><Plus aria-hidden="true" />Add a model</button></Guarded>
    {open && <ModelDialog row={null} open onOpenChange={setOpen} />}</>;
}

export function ModelCards({ rows, allowed, reachable }: { rows: ModelRow[]; allowed: boolean; reachable: boolean }) {
  const { run, pending } = useAdminAction();
  const [target, setTarget] = useState<{ row: ModelRow; what: "configure" | "switch" | "remove" | "fallback" } | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const prefix = useId();
  if (rows.length === 0) return <EmptyState title="No models yet">The engine uses its own configured model. Add models here to choose between them and to price them.</EmptyState>;
  const close = () => setTarget(null);
  return <>
    <div className="adm-grid adm-grid-3">{rows.map((row) => {
      const { model } = row;
      const isFallback = row.uses.includes("Fallback");
      return <article key={model.name} className="adm-card adm-feature" data-off={!model.enabled || undefined} aria-labelledby={`${prefix}-${model.name}`}>
        <div className="adm-between" style={{ alignItems: "flex-start" }}>
          <h3 id={`${prefix}-${model.name}`} className="adm-mono" style={{ fontSize: 13.5, overflowWrap: "anywhere" }}>{model.name}</h3>
          {row.catalogued && <Guarded allowed={allowed} permission="ai.models" label={`Switch ${model.name}`}><Switch checked={model.enabled} onChange={() => setTarget({ row, what: "switch" })} label={model.name} /></Guarded>}
        </div>
        <div className="adm-row" style={{ gap: 6, flexWrap: "wrap" }}>
          {row.uses.map((use) => <Badge key={use} tone={use === "Fallback" ? "info" : "brand"}>{use}</Badge>)}
          {row.isEngineDefault && <Badge title="Set in the engine's environment">Engine default</Badge>}
          {row.uses.length === 0 && !row.isEngineDefault && <Badge>Not used</Badge>}
          {!model.enabled && <Badge tone="warn">Off</Badge>}
        </div>
        <dl className="adm-kv" style={{ gridTemplateColumns: "max-content minmax(0, 1fr)", gap: "5px 12px", fontSize: 13 }}>
          <dt>Price</dt><dd>{model.inputInr === null || model.outputInr === null ? <span className="adm-muted">Not entered, so its use is not costed</span> : <>{formatInr(model.inputInr, { decimals: model.inputInr < 100 })} read · {formatInr(model.outputInr, { decimals: model.outputInr < 100 })} written <span className="adm-muted">per 10 lakh tokens</span></>}</dd>
          <dt>Speed</dt><dd>{row.runs ? <>{formatDuration(row.avgMs)} average, 95% {row.p95}</> : <span className="adm-muted">No requests in this period</span>}</dd>
          <dt>Requests</dt><dd>{formatNumber(row.runs)}{row.runs > 0 && <span className="adm-muted"> · {formatPercent(row.failures / row.runs)} failed</span>}</dd>
          <dt>Settings</dt><dd>Temperature {model.temperature ?? 0.2}, up to {formatNumber(model.maxOutputTokens ?? 1_200)} tokens</dd>
        </dl>
        <div className="adm-row" style={{ marginTop: "auto", gap: 6, flexWrap: "wrap" }}>
          <Guarded allowed={allowed} permission="ai.models" label="Configure"><button type="button" className="adm-btn adm-btn-sm" onClick={() => setTarget({ row, what: "configure" })} aria-label={`Configure ${model.name}`}><Settings2 aria-hidden="true" />Configure</button></Guarded>
          <Guarded allowed={allowed} permission="ai.models" label="Test"><button type="button" className="adm-btn adm-btn-sm" disabled={pending || !reachable} aria-label={`Test ${model.name}`} onClick={async () => {
            setTesting(model.name);
            const result = await run<{ tested: boolean; model: string; ms: number; replied: boolean }>("/api/admin/ai/models/test", { body: { model: model.name } });
            setTesting(null);
            if (!result.ok) toast.error(`${model.name}: ${result.error}`);
            else if (!result.data.tested) toast.warning(`This engine's provider does not serve ${model.name}; ${result.data.model} answered instead.`);
            else if (!result.data.replied) toast.warning(`${model.name} answered with nothing, in ${formatDuration(result.data.ms)}.`);
            else toast.success(`${model.name} answered in ${formatDuration(result.data.ms)}.`);
          }}><PlugZap aria-hidden="true" />{testing === model.name ? "Testing…" : "Test"}</button></Guarded>
          {row.catalogued && model.enabled && !isFallback && <Guarded allowed={allowed} permission="ai.models" label="Set as fallback"><button type="button" className="adm-btn adm-btn-sm" onClick={() => setTarget({ row, what: "fallback" })} aria-label={`Set ${model.name} as the fallback`}><Star aria-hidden="true" />Set as fallback</button></Guarded>}
          {row.catalogued && allowed && row.uses.length === 0 && <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon" onClick={() => setTarget({ row, what: "remove" })} aria-label={`Remove ${model.name}`}><Trash2 aria-hidden="true" /></button>}
        </div>
      </article>;
    })}</div>
    {target?.what === "configure" && <ModelDialog row={target.row} open onOpenChange={(open) => { if (!open) close(); }} />}
    {target?.what === "switch" && <ConfirmDialog open onOpenChange={(open) => { if (!open) close(); }} title={`${target.row.model.enabled ? "Switch off" : "Switch on"} ${target.row.model.name}`} tone={target.row.model.enabled ? "danger" : "primary"} confirmLabel={target.row.model.enabled ? "Switch off" : "Switch on"}
      consequences={target.row.model.enabled ? [target.row.uses.length ? `${target.row.uses.join(", ")} ${target.row.uses.length === 1 ? "goes" : "go"} to the fallback from the next message on` : "Nothing uses it now", "Refused if there is no fallback that is on"] : ["It can be used again from the next message on"]}
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/ai/models", { body: { model: { ...target.row.model, enabled: !target.row.model.enabled }, reason }, success: `${target.row.model.name} is ${target.row.model.enabled ? "off" : "on"}.` });
        return result.ok ? null : result.error;
      }} />}
    {target?.what === "fallback" && <ConfirmDialog open onOpenChange={(open) => { if (!open) close(); }} title={`Set ${target.row.model.name} as the fallback`} confirmLabel="Set as fallback" consequences={["It answers when a route's own model is switched off", "With failover on, it also answers once when a model is missing, refused or overloaded"]}
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/ai/routing", { body: { changes: { fallbackModel: target.row.model.name }, reason }, success: "Fallback set." });
        return result.ok ? null : result.error;
      }} />}
    {target?.what === "remove" && <ConfirmDialog open onOpenChange={(open) => { if (!open) close(); }} title={`Remove ${target.row.model.name}`} tone="danger" confirmLabel="Remove" consequences={["Its price goes with it, so its past use is no longer costed", "A rollback brings it back"]}
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/ai/models", { method: "DELETE", body: { name: target.row.model.name, reason }, success: "Removed." });
        return result.ok ? null : result.error;
      }} />}
    {!reachable && <Callout tone="warn" title="Michael's engine is not answering">Models can be configured, but not tested.</Callout>}
  </>;
}
