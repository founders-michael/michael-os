"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { DataTable } from "@/components/admin/ui/data-table";
import { UrlDrawer } from "@/components/admin/ui/drawer";
import { CheckField, SelectField, TextArea, TextField } from "@/components/admin/ui/fields";
import { Guarded } from "@/components/admin/ui/locked";
import { Badge, Callout, EmptyState, KeyValue, Progress } from "@/components/admin/ui/primitives";
import { Switch } from "@/components/admin/ui/switch";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { diffConfig } from "@/lib/admin/config-diff";
import { ENVIRONMENTS, MAX_NAMED, splitEmails } from "@/lib/admin/features-model";
import { formatNumber, formatPercent, formatRelative } from "@/lib/admin/format";
import { FEATURES, type FeatureKey } from "@/lib/features";
import { PLAN_LIMITS, entitlementsFor, type Entitlements, type PlanEntitlements, type PlanLimitKey, type PlanRef } from "@/lib/plan-limits-model";
import type { FeatureRow, FlagRow } from "@/lib/admin/features-service";

const environmentOptions = ENVIRONMENTS.map((item) => ({ ...item }));

function useHrefWith() {
  const pathname = usePathname();
  const params = useSearchParams();
  return (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    next.set(key, value);
    return `${pathname}?${next.toString()}`;
  };
}

/** Moves in steps of five; the exact number is typed beside it. */
function RolloutField({ value, onChange, disabled }: { value: number; onChange: (value: number) => void; disabled?: boolean }) {
  return <div className="adm-field">
    <label htmlFor="rollout">Share of people who have it</label>
    <div className="adm-row" style={{ gap: 12, flexWrap: "nowrap" }}>
      <input id="rollout" type="range" className="adm-range" min={0} max={100} step={5} value={value} disabled={disabled} onChange={(event) => onChange(event.target.valueAsNumber)} style={{ flex: 1 }} aria-valuetext={`${value} percent`} />
      <input type="number" className="adm-input adm-num" aria-label="Share in percent" min={0} max={100} value={value} disabled={disabled} onChange={(event) => { const next = event.target.valueAsNumber; if (Number.isFinite(next)) onChange(Math.min(100, Math.max(0, Math.round(next)))); }} style={{ width: 76 }} />
      <span className="adm-muted">%</span>
    </div>
    <span className="adm-help">The same people stay in as the share grows. 0% means only the people named below.</span>
  </div>;
}

type Form = { enabled: boolean; rolloutPercent: number; environment: string; beta: boolean; allow: string; block: string };
const formOf = (row: FeatureRow): Form => ({ enabled: row.enabled, rolloutPercent: row.rolloutPercent, environment: row.environment, beta: row.beta, allow: row.allow?.join("\n") ?? "", block: row.block?.join("\n") ?? "" });

/** What a save sends. A named list goes only when this admin can read it, so it is never emptied by someone who could not see it. */
const bodyOf = (row: FeatureRow, form: Form) => ({
  enabled: form.enabled, rolloutPercent: form.rolloutPercent, environment: form.environment, beta: form.beta,
  ...(row.allow ? { allow: splitEmails(form.allow) } : {}), ...(row.block ? { block: splitEmails(form.block) } : {}),
});

function offConsequences(name: string) {
  return [`${name} disappears from the sidebar for everyone, within thirty seconds`, "Its pages say it is switched off, and saving in it is refused, on the web and the apps", "Nothing people saved is deleted; it is there when you switch it back on"];
}

export function FeatureCards({ rows, allowed, rangeLabel, planList }: { rows: FeatureRow[]; allowed: boolean; rangeLabel: string; planList: PlanRef[] }) {
  const hrefWith = useHrefWith();
  const { run } = useAdminAction();
  const [target, setTarget] = useState<FeatureRow | null>(null);
  return <>
    <div className="adm-grid adm-grid-3">
      {rows.map((row) => <article key={row.key} className="adm-card adm-feature" data-off={!row.enabled || undefined} aria-labelledby={`feature-${row.key}`}>
        <div className="adm-between" style={{ alignItems: "flex-start" }}>
          <h3 id={`feature-${row.key}`} className="adm-row" style={{ gap: 8 }}>{row.name}{row.beta && <Badge tone="brand">Beta</Badge>}</h3>
          <Guarded allowed={allowed} permission="features.manage" label={`Switch ${row.name}`}><Switch checked={row.enabled} onChange={() => setTarget(row)} label={row.name} /></Guarded>
        </div>
        <p className="adm-muted">{row.description}</p>
        <div className="adm-row" style={{ gap: 6 }}>{planList.map((plan) => <Badge key={plan.key} tone={row.plans[plan.key] ? "neutral" : "warn"} title={row.plans[plan.key] ? `Included in ${plan.name}` : `Not in ${plan.name}`}>{row.plans[plan.key] ? plan.name : `Not in ${plan.name}`}</Badge>)}</div>
        <div style={{ display: "grid", gap: 4, marginTop: "auto" }}>
          <div className="adm-between" style={{ fontSize: 12.5 }}><span className="adm-muted">{row.usage ? (row.usage.when === "range" ? `Used, ${rangeLabel.toLowerCase()}` : "Ever used") : "Use is not measured"}</span>{row.usage && <span className="adm-num">{formatNumber(row.usage.users)}{row.usage.share !== null && row.usage.of >= 50 ? ` · ${formatPercent(row.usage.share, 0)}` : ""}</span>}</div>
          {row.usage && <Progress value={row.usage.users} max={row.usage.of} label={`${row.name}: ${row.usage.users} of ${row.usage.of} accounts`} />}
        </div>
        <div className="adm-between"><span style={{ fontSize: 12.5 }}>{row.reach}</span><Link className="adm-btn adm-btn-sm" href={hrefWith("feature", row.key)} scroll={false} aria-label={`Configure ${row.name}`}><Settings2 aria-hidden="true" />Configure</Link></div>
      </article>)}
    </div>
    {target && <ConfirmDialog open onOpenChange={(open) => { if (!open) setTarget(null); }} title={target.enabled ? `Switch off ${target.name}` : `Switch on ${target.name}`} tone={target.enabled ? "danger" : "primary"} confirmLabel={target.enabled ? "Switch off" : "Switch on"}
      phrase={target.enabled ? confirmPhrases.disableFeature(target.name) : undefined} consequences={target.enabled ? offConsequences(target.name) : [`Available again to: ${target.rolloutPercent >= 100 ? "everyone" : `${target.rolloutPercent}% of people`}`]}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/features/${target.key}`, { method: "PATCH", body: { ...bodyOf(target, { ...formOf(target), enabled: !target.enabled }), reason, confirmation }, success: `${target.name} is ${target.enabled ? "off" : "on"}.` });
        return result.ok ? null : result.error;
      }} />}
  </>;
}

/** Who has one feature: the switch, the share, where, and named people. */
export function FeatureDrawer({ row, plans, allowed, planList }: { row: FeatureRow; plans: Entitlements; allowed: boolean; planList: PlanRef[] }) {
  const { run } = useAdminAction();
  const [form, setForm] = useState<Form>(() => formOf(row));
  const [confirming, setConfirming] = useState(false);
  const initial = formOf(row);
  const changed = (Object.keys(form) as Array<keyof Form>).filter((key) => form[key] !== initial[key]);
  const turnsOff = row.enabled && !form.enabled;
  const disabled = !allowed;
  const limits = PLAN_LIMITS.filter((limit) => limit.key === (LIMIT_OF[row.key] ?? ""));
  return <UrlDrawer param="feature" title={row.name} description={row.description}
    footer={allowed ? <><button type="button" className="adm-btn" disabled={changed.length === 0} onClick={() => setForm(initial)}>Discard</button><button type="button" className="adm-btn adm-btn-primary" disabled={changed.length === 0} onClick={() => setConfirming(true)}>Review and save</button></> : undefined}>
    {!allowed && <p className="adm-muted" style={{ margin: 0 }}>You can read this. Changing it needs features.manage.</p>}
    <CheckField label="Switched on" help="Off removes it for everyone, whatever is set below." checked={form.enabled} disabled={disabled} onChange={(enabled) => setForm({ ...form, enabled })} />
    <RolloutField value={form.rolloutPercent} disabled={disabled || !form.enabled} onChange={(rolloutPercent) => setForm({ ...form, rolloutPercent })} />
    <SelectField label="Where these settings apply" value={form.environment} disabled={disabled} options={environmentOptions} onChange={(environment) => setForm({ ...form, environment })} help="Anywhere else, everyone has the feature." />
    <CheckField label="Show a Beta label" help="Beside its name in the app's sidebar." checked={form.beta} disabled={disabled} onChange={(beta) => setForm({ ...form, beta })} />
    {row.allow && row.block ? <>
      <TextArea label="Always has it" value={form.allow} disabled={disabled} rows={3} onChange={(allow) => setForm({ ...form, allow })} placeholder="one@example.com" help={`Email addresses, one per line. At most ${MAX_NAMED}. They skip the rollout and the plan.`} />
      <TextArea label="Never has it" value={form.block} disabled={disabled} rows={2} onChange={(block) => setForm({ ...form, block })} placeholder="two@example.com" help="Email addresses, one per line. This wins over everything else." />
    </> : <p className="adm-muted" style={{ margin: 0 }}>{formatNumber(row.allowCount)} people always have it and {formatNumber(row.blockCount)} never do. Reading who needs users.read.</p>}
    <section>
      <h3 className="adm-section-title">By plan</h3>
      <KeyValue items={planList.map((plan) => [plan.name, row.plans[plan.key] ? limits.length ? limits.map((limit) => limitText(entitlementsFor(plans, plan.key)[limit.key], limit.key)).join(", ") : "Included" : "Not included"] as const)} />
      <p className="adm-help" style={{ marginTop: 8 }}>Change these on the <Link href="/admin/features?tab=plans" style={{ textDecoration: "underline" }}>Plan entitlements</Link> tab.</p>
    </section>
    <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={turnsOff ? `Switch off ${row.name}` : `Change ${row.name}`} tone={turnsOff ? "danger" : "primary"} confirmLabel={turnsOff ? "Switch off" : "Save"} phrase={turnsOff ? confirmPhrases.disableFeature(row.name) : undefined}
      consequences={turnsOff ? offConsequences(row.name) : changed.map((key) => describeChange(key, initial, form))}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/features/${row.key}`, { method: "PATCH", body: { ...bodyOf(row, form), reason, confirmation }, success: `${row.name} saved.` });
        return result.ok ? null : result.error;
      }} />
  </UrlDrawer>;
}

const LIMIT_OF: Partial<Record<FeatureKey, PlanLimitKey>> = { goals: "goals", habits: "habits", projects: "projects", personalContext: "memories", knowledge: "knowledge", michael: "michaelDaily" };
const limitText = (value: number | null, key: PlanLimitKey) => {
  const { unit, ceiling } = PLAN_LIMITS.find((limit) => limit.key === key)!;
  return value === null ? (ceiling ? `Up to ${formatNumber(ceiling)} ${unit}` : "No limit") : `Up to ${formatNumber(value)} ${unit}`;
};

function describeChange(key: keyof Form, before: Form, after: Form) {
  const where = (value: string) => environmentOptions.find((item) => item.value === value)?.label ?? value;
  if (key === "enabled") return after.enabled ? "Switched on" : "Switched off";
  if (key === "rolloutPercent") return `Share of people: ${before.rolloutPercent}% → ${after.rolloutPercent}%`;
  if (key === "environment") return `Where: ${where(before.environment)} → ${where(after.environment)}`;
  if (key === "beta") return after.beta ? "Shows a Beta label" : "No longer shows a Beta label";
  return `${key === "allow" ? "Always has it" : "Never has it"}: ${splitEmails(before[key]).length} → ${splitEmails(after[key]).length} people`;
}

type FlagForm = { key: string; name: string; description: string; enabled: boolean; rolloutPercent: number; environment: string; members: string; opensFeatures: FeatureKey[] };
const emptyFlag = (kind: "FLAG" | "BETA"): FlagForm => ({ key: "", name: "", description: "", enabled: true, rolloutPercent: kind === "BETA" ? 0 : 0, environment: "all", members: "", opensFeatures: [] });

/** Creates or edits a flag or a beta programme, in one dialog. */
function FlagDialog({ kind, row, onClose }: { kind: "FLAG" | "BETA"; row: FlagRow | null; onClose: () => void }) {
  const { run } = useAdminAction();
  const [form, setForm] = useState<FlagForm>(() => row ? { key: row.key, name: row.name, description: row.description, enabled: row.enabled, rolloutPercent: row.rolloutPercent, environment: row.environment, members: row.members?.join("\n") ?? "", opensFeatures: row.opensFeatures } : emptyFlag(kind));
  const beta = kind === "BETA";
  const canName = !row || row.members !== null;
  return <ConfirmDialog open wide onOpenChange={(open) => { if (!open) onClose(); }} title={row ? `Edit ${row.name}` : beta ? "New beta programme" : "New feature flag"} confirmLabel={row ? "Save" : "Create"}
    description={beta ? "Its members get the features you choose before everyone else." : "A switch for code to ask about. Creating one changes nothing until a release checks it."}
    onConfirm={async ({ reason }) => {
      const shared = { name: form.name, description: form.description, enabled: form.enabled, rolloutPercent: beta ? 0 : form.rolloutPercent, environment: form.environment, ...(canName ? { members: splitEmails(form.members) } : {}), ...(beta ? { opensFeatures: form.opensFeatures } : {}), reason };
      const result = row
        ? await run(`/api/admin/flags/${row.key}`, { method: "PATCH", body: shared, success: "Saved." })
        : await run("/api/admin/flags", { body: { kind, key: form.key, ...shared }, success: beta ? "Programme created." : "Flag created." });
      return result.ok ? null : result.error;
    }}>
    <div className="adm-grid adm-grid-2" style={{ gap: 12 }}>
      <TextField label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} maxLength={80} placeholder={beta ? "Planning pilot" : "New onboarding"} />
      {row ? <div className="adm-field"><span className="adm-kpi-label">Key</span><code className="adm-mono">{row.key}</code></div>
        : <TextField label="Key" mono value={form.key} onChange={(key) => setForm({ ...form, key: key.toLowerCase() })} maxLength={60} placeholder={beta ? "planning-pilot" : "new-onboarding"} help="Lower-case words joined by hyphens. It cannot change later." />}
    </div>
    <TextField label="What it is for" value={form.description} onChange={(description) => setForm({ ...form, description })} maxLength={280} placeholder={beta ? "Twenty people trying the new planner until 15 January." : "Shows the three-step setup instead of five."} />
    {!beta && <RolloutField value={form.rolloutPercent} onChange={(rolloutPercent) => setForm({ ...form, rolloutPercent })} />}
    {beta && <fieldset className="adm-field" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend>Features it opens</legend>
      <div className="adm-checks">{FEATURES.map((feature) => <CheckField key={feature.key} label={feature.name} checked={form.opensFeatures.includes(feature.key)} onChange={(on) => setForm({ ...form, opensFeatures: on ? [...form.opensFeatures, feature.key] : form.opensFeatures.filter((key) => key !== feature.key) })} />)}</div>
      <span className="adm-help">Set the feature itself to a small share, or 0%, so that only members have it.</span>
    </fieldset>}
    <div className="adm-grid adm-grid-2" style={{ gap: 12 }}>
      <SelectField label="Where it applies" value={form.environment} options={environmentOptions} onChange={(environment) => setForm({ ...form, environment })} />
      <CheckField label={beta ? "Running" : "Switched on"} help={beta ? "Paused, members lose the early access." : undefined} checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} />
    </div>
    {canName ? <TextArea label={beta ? "Members" : "Always on for"} value={form.members} rows={3} onChange={(members) => setForm({ ...form, members })} placeholder="one@example.com" help={`Email addresses, one per line. At most ${MAX_NAMED}.`} /> : <p className="adm-muted" style={{ margin: 0 }}>Changing who is named needs users.read.</p>}
  </ConfirmDialog>;
}

export function FlagsPanel({ kind, rows, allowed, now }: { kind: "FLAG" | "BETA"; rows: FlagRow[]; allowed: boolean; now: string }) {
  const { run, pending } = useAdminAction();
  const [editing, setEditing] = useState<FlagRow | "new" | null>(null);
  const [toggling, setToggling] = useState<FlagRow | null>(null);
  const [deleting, setDeleting] = useState<FlagRow | null>(null);
  const beta = kind === "BETA";
  const columns = useMemo<ColumnDef<FlagRow, unknown>[]>(() => [
    { id: "name", header: beta ? "Programme" : "Flag", enableSorting: false, cell: ({ row }) => <span className="adm-cell-main"><strong>{row.original.name}</strong><span className="adm-mono">{row.original.key}</span></span> },
    ...(beta ? [
      { id: "opens", header: "Opens", enableSorting: false, cell: ({ row }: { row: { original: FlagRow } }) => row.original.opensFeatures.length ? row.original.opensFeatures.map((key) => FEATURES.find((feature) => feature.key === key)!.name).join(", ") : <span className="adm-muted">No feature</span> },
      { id: "members", header: "Members", enableSorting: false, meta: { align: "right" as const }, cell: ({ row }: { row: { original: FlagRow } }) => <span className="adm-num">{formatNumber(row.original.memberCount)}</span> },
    ] : [{ id: "reach", header: "On for", enableSorting: false, cell: ({ row }: { row: { original: FlagRow } }) => row.original.reach }]),
    { id: "environment", header: "Where", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => environmentOptions.find((item) => item.value === row.original.environment)?.label ?? row.original.environment },
    { id: "updated", header: "Changed", enableSorting: false, meta: { hideSm: true }, cell: ({ row }) => <span className="adm-muted" title={row.original.updatedBy}>{formatRelative(row.original.updatedAt, new Date(now))}</span> },
    { id: "on", header: beta ? "Running" : "On", enableSorting: false, cell: ({ row }) => <Guarded allowed={allowed} permission="features.manage" label={`Switch ${row.original.name}`}><Switch checked={row.original.enabled} onChange={() => setToggling(row.original)} label={row.original.name} disabled={pending} /></Guarded> },
    { id: "actions", header: () => <span className="adm-sr">Actions</span>, enableSorting: false, cell: ({ row }) => allowed ? <span className="adm-row" style={{ gap: 4, flexWrap: "nowrap", justifyContent: "flex-end" }}>
      <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon" aria-label={`Edit ${row.original.name}`} onClick={() => setEditing(row.original)}><Pencil aria-hidden="true" /></button>
      <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm adm-btn-icon" aria-label={`Delete ${row.original.name}`} onClick={() => setDeleting(row.original)}><Trash2 aria-hidden="true" /></button>
    </span> : null },
  ], [allowed, beta, now, pending]);
  return <>
    <DataTable label={beta ? "Beta programmes" : "Feature flags"} columns={columns} data={rows} getRowId={(row) => row.key}
      toolbar={<><span className="adm-muted" style={{ fontSize: 13 }}>{beta ? "A group of people who get chosen features early." : "Switches for code. A flag does something only once a release asks for it by its key."}</span><span style={{ marginLeft: "auto" }} />
        <Guarded allowed={allowed} permission="features.manage" label={beta ? "New programme" : "New flag"}><button type="button" className="adm-btn adm-btn-primary" onClick={() => setEditing("new")}><Plus aria-hidden="true" />{beta ? "New programme" : "New flag"}</button></Guarded></>}
      empty={beta ? { title: "No beta programmes", body: "Create one to give a few people a feature before everyone else." } : { title: "No feature flags", body: "Create one before the release that checks it." }} />
    {editing && <FlagDialog key={editing === "new" ? "new" : editing.key} kind={kind} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    {toggling && <ConfirmDialog open onOpenChange={(open) => { if (!open) setToggling(null); }} title={`${toggling.enabled ? (beta ? "Pause" : "Switch off") : (beta ? "Resume" : "Switch on")} ${toggling.name}`} confirmLabel={toggling.enabled ? (beta ? "Pause" : "Switch off") : (beta ? "Resume" : "Switch on")}
      consequences={beta ? [toggling.enabled ? "Members lose the features it opened, unless they have them another way" : "Members get the features it opens"] : [toggling.enabled ? "Off for everyone, within thirty seconds" : `On for: ${toggling.rolloutPercent}% of people, and anyone named`]}
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/flags/${toggling.key}`, { method: "PATCH", body: { enabled: !toggling.enabled, reason }, success: "Saved." });
        return result.ok ? null : result.error;
      }} />}
    {deleting && <ConfirmDialog open onOpenChange={(open) => { if (!open) setDeleting(null); }} tone="danger" title={`Delete ${deleting.name}`} confirmLabel="Delete" phrase={confirmPhrases.deleteFlag(deleting.key)}
      consequences={[beta ? "Members lose the early access it gave" : "Code that asks for it gets “off”", "Its history stays in the audit log"]}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/flags/${deleting.key}`, { method: "DELETE", body: { reason, confirmation }, success: "Deleted." });
        return result.ok ? null : result.error;
      }} />}
  </>;
}

/** Limits and features per plan, edited together and published as one version. */
export function PlanMatrix({ values, version, allowed, planList }: { values: Entitlements; version: number; allowed: boolean; planList: PlanRef[] }) {
  const { run } = useAdminAction();
  const live = { ...values, ...Object.fromEntries(planList.map((plan) => [plan.key, entitlementsFor(values, plan.key)])) };
  const [draft, setDraft] = useState<Entitlements>(live);
  const [confirming, setConfirming] = useState(false);
  const changes = diffConfig(named(live, planList), named(draft, planList));
  const set = (plan: string, change: Partial<PlanEntitlements>) => setDraft((was) => ({ ...was, [plan]: { ...entitlementsFor(was, plan), ...change } }));
  return <>
    <div className="adm-table-wrap"><table className="adm-table adm-plans">
      <caption className="adm-sr">What each plan includes</caption>
      <thead><tr><th scope="col">Limit</th>{planList.map((plan) => <th scope="col" key={plan.key}>{plan.name}</th>)}</tr></thead>
      <tbody>
        {PLAN_LIMITS.map((limit) => <tr key={limit.key}>
          <th scope="row">{limit.label}</th>
          {planList.map((plan) => <td key={plan.key}>
            <input className="adm-input adm-num" type="number" inputMode="numeric" min={0} max={limit.ceiling ?? 100_000} disabled={!allowed} aria-label={`${limit.label}, ${plan.name}`} placeholder={limit.ceiling ? String(limit.ceiling) : "No limit"} value={entitlementsFor(draft, plan.key)[limit.key] ?? ""}
              onChange={(event) => { const next = event.target.valueAsNumber; set(plan.key, { [limit.key]: Number.isFinite(next) ? Math.min(limit.ceiling ?? 100_000, Math.max(0, Math.round(next))) : null }); }} />
          </td>)}
        </tr>)}
      </tbody>
      <thead><tr><th scope="col">Feature</th>{planList.map((plan) => <th scope="col" key={plan.key}>{plan.name}</th>)}</tr></thead>
      <tbody>
        {FEATURES.map((feature) => <tr key={feature.key}>
          <th scope="row">{feature.name}</th>
          {planList.map((plan) => { const without = entitlementsFor(draft, plan.key).without; const included = !without.includes(feature.key); return <td key={plan.key}>
            <input type="checkbox" checked={included} disabled={!allowed} aria-label={`${feature.name} in ${plan.name}`} onChange={(event) => set(plan.key, { without: event.target.checked ? without.filter((key) => key !== feature.key) : [...without, feature.key] })} />
          </td>; })}
        </tr>)}
      </tbody>
    </table></div>
    {changes.length > 0 && <div className="adm-savebar" role="region" aria-label="Unsaved changes" style={{ margin: 12 }}>
      <span aria-live="polite">{changes.length} unsaved {changes.length === 1 ? "change" : "changes"}</span>
      <button type="button" className="adm-btn" onClick={() => setDraft(live)}>Discard</button>
      <button type="button" className="adm-btn adm-btn-primary" onClick={() => setConfirming(true)}>Review and publish</button>
    </div>}
    <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={`Publish as version ${version + 1}`} confirmLabel="Publish" consequences={changes.map((change) => `${change.key}: ${change.before} → ${change.after}`)}
      description="Changes apply within a minute to everyone on that plan. Lowering a limit keeps what people already have; they cannot add more."
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/entitlements", { body: { plans: draft, reason, expectedVersion: version }, success: "Published." });
        return result.ok ? null : result.error;
      }} />
  </>;
}

/** Plan values under the names an admin reads: "Free · Active goals". */
function named(values: Entitlements, planList: readonly PlanRef[]) {
  return Object.fromEntries(planList.flatMap((plan) => [
    ...PLAN_LIMITS.map((limit) => [`${plan.name} · ${limit.label}`, entitlementsFor(values, plan.key)[limit.key] ?? "no limit"] as const),
    ...FEATURES.map((feature) => [`${plan.name} · ${feature.name}`, entitlementsFor(values, plan.key).without.includes(feature.key) ? "not included" : "included"] as const),
  ]));
}

export function NoPlanVersions() {
  return <EmptyState title="Nothing published yet">Every plan includes everything, with only the limits the app has always had.</EmptyState>;
}

export function PlansNotice() {
  return <Callout tone="info" title="Limits follow the plan each person is on">Someone without a subscription is on the free plan. Add, price and retire plans in <Link href="/admin/billing?tab=plans" style={{ textDecoration: "underline" }}>Subscriptions &amp; Billing → Plans</Link>; a new plan starts with the limits of the plan it was copied from.</Callout>;
}
