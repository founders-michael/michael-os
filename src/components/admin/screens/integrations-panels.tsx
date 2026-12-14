"use client";

import { useState } from "react";
import { KeyRound, PlugZap, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Badge, type Tone } from "@/components/admin/ui/primitives";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Guarded } from "@/components/admin/ui/locked";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";
import { formatDate, formatDateTime, formatPercent, formatRelative } from "@/lib/admin/format";
import { INTEGRATION_NAMES } from "@/lib/admin/platform-settings-rules";
import type { IntegrationState } from "@/lib/admin/integrations-model";
import type { IntegrationCard } from "@/lib/admin/integrations-service";

const STATE: Record<IntegrationState, { label: string; tone: Tone }> = {
  connected: { label: "Connected", tone: "ok" }, unchecked: { label: "Not checked", tone: "neutral" }, failing: { label: "Failing", tone: "bad" }, disconnected: { label: "Disconnected", tone: "warn" }, not_configured: { label: "Not set up", tone: "neutral" },
};

export function IntegrationTile({ item, allowed, now }: { item: IntegrationCard; allowed: boolean; now: string }) {
  const [dialog, setDialog] = useState<"rotate" | "connection" | null>(null);
  const { run, pending } = useAdminAction();
  const configured = item.state !== "not_configured";
  const name = item.canDisconnect ? INTEGRATION_NAMES[item.canDisconnect] : item.name;
  const missing = item.env.filter((variable) => !variable.set).map((variable) => variable.name);
  const at = new Date(now);

  return <article className="adm-card adm-integration" aria-labelledby={`integration-${item.key}`}>
    <div className="adm-between">
      <h3 id={`integration-${item.key}`}>{item.name}</h3>
      <Badge tone={STATE[item.state].tone} dot>{STATE[item.state].label}</Badge>
    </div>
    <p className="adm-muted">{item.description}</p>
    <dl className="adm-kv" style={{ gridTemplateColumns: "64px minmax(0, 1fr)", gap: "6px 12px", fontSize: 13 }}>
      <dt>Key</dt><dd>{configured ? <><span className="adm-mono">{item.masked}</span><br /><span className="adm-muted adm-mono" style={{ fontSize: 11.5 }}>{item.secretEnv}</span></> : <span className="adm-muted">Set {missing.join(" and ")}</span>}</dd>
      <dt>Use</dt><dd>{item.usage}{item.failureRate !== null && item.failureRate > 0 && <span className="adm-muted"> · {formatPercent(item.failureRate, 2)} failed</span>}</dd>
      <dt>Last test</dt><dd>{item.lastTest ? <span title={formatDateTime(item.lastTest.at)}>{item.lastTest.detail} <span className="adm-muted">{formatRelative(item.lastTest.at, at)}</span></span> : <span className="adm-muted">Never tested here</span>}</dd>
      <dt>Rotated</dt><dd>{item.lastRotation ? formatDate(item.lastRotation) : <span className="adm-muted">No rotation recorded</span>}</dd>
    </dl>
    <div className="adm-row adm-integration-actions">
      <Guarded allowed={allowed} permission="ops.integrations" label="Test">
        <button type="button" className="adm-btn adm-btn-sm" disabled={!configured || pending} aria-label={`Test ${item.name}`} onClick={async () => {
          const result = await run<{ ok: boolean; detail: string; ms: number }>(`/api/admin/integrations/${item.key}/test`);
          if (!result.ok) toast.error(result.error);
          else if (result.data.ok) toast.success(`${item.name}: ${result.data.detail}`);
          else toast.error(`${item.name}: ${result.data.detail}`);
        }}><PlugZap aria-hidden="true" />{pending ? "Testing…" : "Test"}</button>
      </Guarded>
      {item.rotate && <Guarded allowed={allowed} permission="ops.integrations" label="Rotate key">
        <button type="button" className="adm-btn adm-btn-sm" disabled={!configured} onClick={() => setDialog("rotate")} aria-label={`Rotate the key of ${item.name}`}><KeyRound aria-hidden="true" />Rotate key</button>
      </Guarded>}
      {item.canDisconnect && configured && <Guarded allowed={allowed} permission="ops.integrations" label={item.disconnected ? "Connect" : "Disconnect"}>
        <button type="button" className={`adm-btn adm-btn-sm ${item.disconnected ? "adm-btn-primary" : ""}`} onClick={() => setDialog("connection")} aria-label={`${item.disconnected ? "Connect" : "Disconnect"} ${item.name}`}><Unplug aria-hidden="true" />{item.disconnected ? "Connect" : "Disconnect"}</button>
      </Guarded>}
    </div>

    {item.rotate && <ConfirmDialog open={dialog === "rotate"} onOpenChange={(open) => setDialog(open ? "rotate" : null)} title={`Rotate the key of ${item.name}`} confirmLabel="Record rotation"
      description="Keys live in the environment, so this console never receives one. Follow the steps, then record the rotation so the next person knows when it happened."
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/integrations/${item.key}/rotation`, { body: { reason }, success: "Rotation recorded." });
        return result.ok ? null : result.error;
      }}>
      <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6, fontSize: 13, listStyle: "decimal" }}>
        <li>Create {item.rotate.url ? <>a new key in <a href={item.rotate.url} target="_blank" rel="noreferrer noopener" style={{ textDecoration: "underline" }}>{item.rotate.where}</a></> : item.rotate.where}.</li>
        <li>Set <code className="adm-mono">{item.secretEnv}</code> in the host&apos;s environment and redeploy. {item.rotate.also}</li>
        <li>Press Test here. When it passes, revoke the old key.</li>
      </ol>
    </ConfirmDialog>}
    {item.canDisconnect && <ConfirmDialog open={dialog === "connection"} onOpenChange={(open) => setDialog(open ? "connection" : null)} tone={item.disconnected ? "primary" : "danger"}
      title={`${item.disconnected ? "Connect" : "Disconnect"} ${item.name}`} confirmLabel={item.disconnected ? "Connect" : "Disconnect"}
      phrase={item.disconnected ? confirmPhrases.connectIntegration(name) : confirmPhrases.disconnectIntegration(name)}
      consequences={item.disconnected ? ["LifestyleOS uses it again within seconds"] : [item.without, ...(item.locksOut > 0 ? [`${item.locksOut.toLocaleString("en-IN")} ${item.locksOut === 1 ? "person has" : "people have"} no other way to sign in`] : []), "The key stays in the environment, so you can connect it again"]}
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/integrations/${item.key}/connection`, { body: { connected: item.disconnected, reason, confirmation }, success: item.disconnected ? "Connected." : "Disconnected." });
        return result.ok ? null : result.error;
      }} />}
  </article>;
}
