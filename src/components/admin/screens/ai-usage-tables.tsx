import { ROUTES } from "@/lib/ai-config-model";
import { p95Label } from "@/lib/ai-usage-model";
import { formatCompact, formatCost, formatDuration, formatNumber, formatPercent } from "@/lib/admin/format";
import { EmptyState, Progress } from "@/components/admin/ui/primitives";
import type { UsageGroup } from "@/lib/admin/ai-usage-service";

export const FEATURE_NAMES: Record<string, string> = { CHAT: "Chat", CATEGORY: "Category suggestions", CAPTURE: "Inbox captures", SCENARIO: "What-if simulator", CONSOLE: "Tests in this console" };
const PROVIDER_NAMES: Record<string, string> = { gemini: "Google Gemini", ollama: "Ollama (this server)" };

export type UsageDimension = "feature" | "model" | "provider" | "plan" | "route" | "prompt";
const HEADINGS: Record<UsageDimension, string> = { feature: "Feature", model: "Model", provider: "Provider", plan: "Plan", route: "Kind of message", prompt: "Instruction version" };

/** `planNames` maps plan keys to names; a plan no longer in the catalogue shows its key. */
export function usageName(dimension: UsageDimension, name: string, planNames: Record<string, string> = {}) {
  if (dimension === "feature") return FEATURE_NAMES[name] ?? name;
  if (dimension === "provider") return PROVIDER_NAMES[name] ?? name;
  if (dimension === "plan") return name ? planNames[name] ?? name : "Tests in this console";
  if (dimension === "route") return name ? ROUTES.find((route) => route.key === name)?.label ?? name : "Not routed";
  if (dimension === "model" && name === "unknown") return "Failed before a model answered";
  return name || "—";
}

/** One way of splitting the same totals. Cost says when some tokens have no price, rather than looking complete. */
export function UsageTable({ dimension, rows, total, planNames }: { dimension: UsageDimension; rows: readonly UsageGroup[]; total: number; planNames?: Record<string, string> }) {
  if (rows.length === 0) return <EmptyState title="No requests in this period">Counts start with the first message after this console shipped.</EmptyState>;
  return <div className="adm-table-wrap"><table className="adm-table">
    <caption className="adm-sr">Use by {HEADINGS[dimension].toLowerCase()}</caption>
    <thead><tr><th>{HEADINGS[dimension]}</th><th className="adm-right">Requests</th><th className="adm-right adm-hide-sm">Failed</th><th className="adm-right">Tokens</th><th className="adm-right adm-hide-sm">Average</th><th className="adm-right adm-hide-sm">95% of them</th><th className="adm-right">Cost</th><th className="adm-hide-sm" style={{ width: 120 }}>Share of cost</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.name || "none"}>
      <td className={dimension === "model" || dimension === "prompt" ? "adm-mono" : undefined} style={{ overflowWrap: "anywhere" }}>{usageName(dimension, row.name, planNames)}</td>
      <td className="adm-right adm-num">{formatNumber(row.runs)}</td>
      <td className="adm-right adm-num adm-hide-sm">{formatPercent(row.runs ? row.failures / row.runs : null)}</td>
      <td className="adm-right adm-num" title={`${formatNumber(row.inputTokens)} read, ${formatNumber(row.outputTokens)} written`}>{formatCompact(row.inputTokens + row.outputTokens)}</td>
      <td className="adm-right adm-num adm-hide-sm">{formatDuration(row.runs ? row.totalMs / row.runs : null)}</td>
      <td className="adm-right adm-hide-sm">{p95Label(row)}</td>
      <td className="adm-right adm-num">{row.cost.unpricedTokens > 0 && row.cost.inr === 0 ? <span className="adm-muted">No price</span> : <>{formatCost(row.cost.inr)}{row.cost.unpricedTokens > 0 && <span className="adm-muted" title={`${formatNumber(row.cost.unpricedTokens)} tokens have no price`}> +</span>}</>}</td>
      <td className="adm-hide-sm">{total > 0 ? <Progress value={row.cost.inr} max={total} label={`${usageName(dimension, row.name, planNames)}: share of cost`} /> : <span className="adm-muted">—</span>}</td>
    </tr>)}</tbody>
  </table></div>;
}

/** The note every cost carries: what it is made of, and what it leaves out. */
export function CostNote({ unpriced }: { unpriced: number }) {
  return <p className="adm-muted" style={{ margin: 0, fontSize: 12.5 }}>Costs are estimates: tokens at the price entered for each model today, in rupees. {unpriced > 0 && <>{formatNumber(unpriced)} tokens belong to a model with no price, so they are not in the total. </>}A model on this server costs nothing. The provider&apos;s bill is the truth.</p>;
}
