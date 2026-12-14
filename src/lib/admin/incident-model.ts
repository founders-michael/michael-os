/** Incident rules: how bad, what may change, and how fast they were handled. Pure. */
export const SEVERITIES = ["SEV1", "SEV2", "SEV3", "SEV4"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_HELP: Record<Severity, string> = {
  SEV1: "LifestyleOS is down, or data is at risk", SEV2: "A core part is broken for many people", SEV3: "Something is broken with a way around it", SEV4: "Minor, or only we notice",
};
export const INCIDENT_STATUSES = ["INVESTIGATING", "IDENTIFIED", "MONITORING", "RESOLVED"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const INCIDENT_STATUS_LABEL: Record<IncidentStatus, string> = { INVESTIGATING: "Investigating", IDENTIFIED: "Identified", MONITORING: "Monitoring", RESOLVED: "Resolved" };
export const INCIDENT_SERVICES = ["Web app", "Mobile apps", "API", "Database", "Cache", "Michael", "Planner", "Email", "Sign-in", "Background jobs"] as const;

type State = { status: IncidentStatus; acknowledgedAt: Date | null; resolvedAt: Date | null };

/**
 * What a status change records. The first move past Investigating, or the
 * first owner, acknowledges the incident; resolving needs a written
 * resolution; reopening clears the resolved time but keeps the history.
 */
export function incidentChange(current: State, input: { status: IncidentStatus; ownerAssigned: boolean; resolution?: string }, now: Date):
  { ok: true; acknowledgedAt: Date | null; resolvedAt: Date | null } | { ok: false; message: string } {
  if (input.status === "RESOLVED" && current.status !== "RESOLVED" && (input.resolution?.trim().length ?? 0) < 10) return { ok: false, message: "Write what fixed it before resolving (at least 10 characters)." };
  const acknowledged = current.acknowledgedAt ?? (input.status !== "INVESTIGATING" || input.ownerAssigned ? now : null);
  return { ok: true, acknowledgedAt: acknowledged, resolvedAt: input.status === "RESOLVED" ? current.resolvedAt ?? now : null };
}

/** Mean time to acknowledge and to resolve, over the incidents that reached each point; null when none did. */
export function incidentTimes(rows: ReadonlyArray<{ startedAt: Date; acknowledgedAt: Date | null; resolvedAt: Date | null }>) {
  const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
  const since = (row: { startedAt: Date }, at: Date | null) => (at ? [Math.max(0, at.getTime() - row.startedAt.getTime())] : []);
  return { mttaMs: mean(rows.flatMap((row) => since(row, row.acknowledgedAt))), mttrMs: mean(rows.flatMap((row) => since(row, row.resolvedAt))) };
}
