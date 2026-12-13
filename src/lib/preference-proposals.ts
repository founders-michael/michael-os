import feedback from "../../shared/intelligence/feedback.json";

/**
 * Phase 6 preference proposals, the part that runs in the browser and on the
 * server alike: what a proposal would change, shown before the user decides.
 * Which proposals exist is decided by the intelligence service
 * (`app/feedback/proposals.py`); this module only applies an accepted one to
 * the user's availability, deterministically, so the preview and the saved
 * result are the same computation.
 */

export const PROPOSALS_MODEL_VERSION = feedback.modelVersion;
export const CLIENT_OUTCOME_KINDS = feedback.clientOutcomes.kinds as readonly ("DRAFT_SAVED" | "DRAFT_DISCARDED")[];
export const LIFESTYLE_DRAFT_SUBJECTS = feedback.clientOutcomes.lifestyleSubjects;
export const WORK_DRAFT_SUBJECTS = feedback.clientOutcomes.workSubjects;
export const PROPOSAL_LOOKBACK_DAYS = feedback.proposals.lookbackDays;
export const PROPOSAL_SUPPRESS_DAYS = feedback.proposals.suppressDays;
/** PR 3 (E8): a proposal dismissed this many times within windowDays stays silent for suppressDays. */
export const REPEATED_DISMISSALS = feedback.proposals.repeatedDismissals;
export const PROPOSAL_FRESHNESS_DAYS = feedback.proposals.freshnessDays;

export type DayPart = "morning" | "evening";
export type AvailabilityChange = { field: "startTime" | "endTime"; value: string };
export type AvailabilityWindowInput = { id?: string; weekday: number; startTime: string; endTime: string; timeZone?: string; active: boolean };

export function proposalKey(dayPart: DayPart) {
  return `avoid_day_part:${dayPart}`;
}

/**
 * The keys a decision is stored under (OutcomeEvent.subject). A habit's key carries the habit's own id — the
 * engine only ever sees a request-local ref — so a decision about one habit never silences another's.
 */
export const FOCUS_LENGTH_KEY = "focus_length";
export const habitWeekdayKey = (habitId: string, weekday: number) => `habit_weekday:${habitId}:${weekday}`;
export const PROPOSAL_KEY_PATTERN = /^(avoid_day_part:(morning|evening)|focus_length|habit_weekday:[a-z0-9]{1,40}:[1-7])$/;

export type ParsedProposalKey =
  | { kind: "AVOID_DAY_PART"; dayPart: DayPart }
  | { kind: "FOCUS_LENGTH" }
  | { kind: "HABIT_WEEKDAY"; habitId: string; weekday: number };

export function parseProposalKey(key: string): ParsedProposalKey | null {
  if (!PROPOSAL_KEY_PATTERN.test(key)) return null;
  if (key === FOCUS_LENGTH_KEY) return { kind: "FOCUS_LENGTH" };
  const [prefix, a, b] = key.split(":");
  if (prefix === "avoid_day_part") return { kind: "AVOID_DAY_PART", dayPart: a as DayPart };
  return { kind: "HABIT_WEEKDAY", habitId: a, weekday: Number(b) };
}

/**
 * Which proposal keys are silenced now: any decided within suppressDays, and any dismissed
 * repeatedDismissals.count times within its window for repeatedDismissals.suppressDays.
 */
export function suppressedKeys(decisions: Array<{ subject: string; kind: "PROPOSAL_ACCEPTED" | "PROPOSAL_DISMISSED"; count: number; latest: Date }>, now: Date) {
  const day = 86_400_000;
  const latest = new Map<string, Date>();
  const dismissals = new Map<string, number>();
  for (const row of decisions) {
    const current = latest.get(row.subject);
    if (!current || row.latest > current) latest.set(row.subject, row.latest);
    if (row.kind === "PROPOSAL_DISMISSED") dismissals.set(row.subject, (dismissals.get(row.subject) ?? 0) + row.count);
  }
  return [...latest.entries()].filter(([subject, at]) => {
    const age = now.getTime() - at.getTime();
    if (age < PROPOSAL_SUPPRESS_DAYS * day) return true;
    return (dismissals.get(subject) ?? 0) >= REPEATED_DISMISSALS.count && age < REPEATED_DISMISSALS.suppressDays * day;
  }).map(([subject]) => subject);
}

export const WEEKDAY_LONG = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Mondays, Wednesdays and Fridays", for a habit's days after a change. */
export function describeWeekdays(weekdays: number[]) {
  if (weekdays.length === 7) return "every day";
  const names = [...weekdays].sort((a, b) => a - b).map((day) => `${WEEKDAY_LONG[day]}s`);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The windows after the change: an evening proposal ends every window at the
 * cutoff, a morning one starts it there. A window wholly inside the avoided
 * part is removed; windows already clear of it are unchanged.
 */
export function availabilityAfter(windows: AvailabilityWindowInput[], change: AvailabilityChange): AvailabilityWindowInput[] {
  return windows.flatMap((window) => {
    if (!window.active) return [window];
    if (change.field === "endTime") {
      if (window.endTime <= change.value) return [window];
      if (window.startTime >= change.value) return [];
      return [{ ...window, endTime: change.value }];
    }
    if (window.startTime >= change.value) return [window];
    if (window.endTime <= change.value) return [];
    return [{ ...window, startTime: change.value }];
  });
}

/** Whether the change would alter anything: a proposal that changes nothing is not shown. */
export function changesAvailability(windows: AvailabilityWindowInput[], change: AvailabilityChange) {
  return JSON.stringify(availabilityAfter(windows, change)) !== JSON.stringify(windows);
}

const WEEKDAY = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** One line per changed weekday, for the preview: "Mon: 09:00–21:00 → 09:00–17:00". */
export function describeAvailabilityChange(windows: AvailabilityWindowInput[], change: AvailabilityChange): string[] {
  const after = availabilityAfter(windows, change);
  const label = (list: AvailabilityWindowInput[], weekday: number) => list.filter((w) => w.active && w.weekday === weekday)
    .sort((a, b) => a.startTime.localeCompare(b.startTime)).map((w) => `${w.startTime}–${w.endTime}`).join(", ") || "none";
  const lines: string[] = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const before = label(windows, weekday);
    const next = label(after, weekday);
    if (before !== next) lines.push(`${WEEKDAY[weekday]}: ${before} → ${next}`);
  }
  return lines;
}
