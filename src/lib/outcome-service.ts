import "server-only";

import { prisma } from "@/lib/prisma";
import { OrganizationApiError } from "@/lib/organization-authorization";
import { recordOutcome, type OutcomeScope } from "@/lib/outcome-events";
import { getAvailability, replaceAvailability } from "@/lib/calendar-service";
import { proposePreferences, type PreferenceProposal } from "@/lib/intelligence-client";
import {
  availabilityAfter, changesAvailability, describeAvailabilityChange, describeWeekdays, FOCUS_LENGTH_KEY, habitWeekdayKey, parseProposalKey,
  PROPOSAL_LOOKBACK_DAYS, REPEATED_DISMISSALS, suppressedKeys, type AvailabilityWindowInput,
} from "@/lib/preference-proposals";
import { serializableTransaction } from "@/lib/serializable-transaction";
import { invalidateCacheTags } from "@/lib/server-cache";
import { lifestyleInvalidationTags } from "@/lib/resource-cache";
import { effectiveTimeZone } from "@/lib/time-zone";
import { isoWeekday, localDateAt, shiftLocalDate } from "@/lib/calendar-date";

/**
 * Phase 6 feedback (CLAUDE.md §10.8): what people did with what Michael
 * offered, as append-only `OutcomeEvent` rows, and the preference changes
 * Michael proposes from them.
 *
 * Server-side outcomes are written inside the transaction that caused them
 * (a confirmed suggestion, an applied plan), so an event exists exactly when
 * its outcome does. Only draft outcomes come from the client, because only
 * the chat knows a draft was discarded; they are limited to a fixed vocabulary
 * and to the caller's own scope. No event carries user content.
 *
 * A proposal is computed on demand (no table): the intelligence service applies
 * the published rules to counts read here, and nothing changes until the user
 * presses Apply.
 */
export class OutcomeError extends OrganizationApiError {}

/** A draft's fate as the chat reports it. The route has already checked kind and subject against the vocabulary. */
export async function recordClientOutcome(scope: OutcomeScope, kind: "DRAFT_SAVED" | "DRAFT_DISCARDED", subject: string) {
  await recordOutcome(prisma, scope, kind, subject);
  return { recorded: true };
}

// ---------------------------------------------------------------- proposals

const DAY_MS = 86_400_000;
const MAX_FOCUS_SESSIONS = 200;
const MAX_HABITS = 50;

type AvoidView = Extract<PreferenceProposal, { kind: "AVOID_DAY_PART" }> & { preview: string[] };
type FocusView = Extract<PreferenceProposal, { kind: "FOCUS_LENGTH" }> & { preview: string[] };
type HabitView = Omit<Extract<PreferenceProposal, { kind: "HABIT_WEEKDAY" }>, "habitRef"> & { habitId: string; habitTitle: string; before: number[]; preview: string[] };
export type ProposalView = AvoidView | FocusView | HabitView;

/** Each decided proposal's accepts and dismisses, counted and dated, within the longest window a rule looks back. */
async function proposalDecisions(userId: string, since: Date) {
  const rows = await prisma.outcomeEvent.groupBy({
    by: ["subject", "kind"],
    where: { userId, kind: { in: ["PROPOSAL_ACCEPTED", "PROPOSAL_DISMISSED"] }, recordedAt: { gte: since } },
    _count: { _all: true },
    _max: { recordedAt: true },
  });
  return rows.flatMap((row) => row._max.recordedAt ? [{ subject: row.subject, kind: row.kind as "PROPOSAL_ACCEPTED" | "PROPOSAL_DISMISSED", count: row._count._all, latest: row._max.recordedAt }] : []);
}

const later = (a: Date, b: Date | undefined) => (b && b > a ? b : a);
const daysAgo = (now: Date, at: Date) => Math.max(0, Math.floor((now.getTime() - at.getTime()) / DAY_MS));

/**
 * The changes Michael would propose to this user now, each with its evidence, a confidence label and a preview
 * of exactly what Apply would save. A proposal decided within suppressDays — or dismissed repeatedly — is
 * withheld, and evidence older than a decision on that proposal is not counted again. Evidence is read from the
 * records themselves (plan outcomes, completed focus sessions, habit check-ins); nothing is written here.
 */
export async function getPreferenceProposals(userId: string, now = new Date()): Promise<{ modelVersion: string; proposals: ProposalView[] }> {
  const lookbackStart = new Date(now.getTime() - PROPOSAL_LOOKBACK_DAYS * DAY_MS);
  const decisionWindow = new Date(now.getTime() - Math.max(PROPOSAL_LOOKBACK_DAYS, REPEATED_DISMISSALS.windowDays) * DAY_MS);
  const [decisions, profile] = await Promise.all([
    proposalDecisions(userId, decisionWindow),
    prisma.userProfile.findUnique({ where: { userId }, select: { timeZone: true, focusSessionMinutes: true } }),
  ]);
  const timeZone = effectiveTimeZone(profile?.timeZone);
  const latestDecision = new Map<string, Date>();
  for (const row of decisions) latestDecision.set(row.subject, later(row.latest, latestDecision.get(row.subject)));
  const latestWhere = (match: (subject: string) => boolean) => [...latestDecision.entries()].filter(([subject]) => match(subject)).reduce<Date | undefined>((max, [, at]) => (!max || at > max ? at : max), undefined);
  const suppressed = suppressedKeys(decisions, now);

  const daySince = later(lookbackStart, latestWhere((subject) => subject.startsWith("avoid_day_part:")));
  const focusSince = later(lookbackStart, latestDecision.get(FOCUS_LENGTH_KEY));
  const [sessions, focusSessions, habits] = await Promise.all([
    // [userId, kind, recordedAt]
    prisma.outcomeEvent.groupBy({
      by: ["localHour", "kind"],
      where: { userId, kind: { in: ["PLAN_SESSION_KEPT", "PLAN_SESSION_DESELECTED"] }, recordedAt: { gt: daySince } },
      _count: { _all: true },
      _max: { recordedAt: true },
    }),
    // [userId, startedAt]: completed sessions only — a stale or interrupted one is never counted as focus.
    prisma.focusSession.findMany({
      where: { userId, status: "COMPLETED", startedAt: { gt: focusSince }, focusedSeconds: { not: null } },
      select: { plannedMinutes: true, focusedSeconds: true, startedAt: true },
      orderBy: { startedAt: "desc" }, take: MAX_FOCUS_SESSIONS,
    }),
    // [userId, status]; check-ins within the lookback.
    prisma.habit.findMany({
      where: { userId, status: "ACTIVE" },
      select: { id: true, title: true, frequency: true, weekdays: true, createdAt: true, checkIns: { where: { localDate: { gte: new Date(`${localDateAt(timeZone, lookbackStart)}T00:00:00.000Z`) } }, select: { localDate: true } } },
      orderBy: { createdAt: "asc" }, take: MAX_HABITS,
    }),
  ]);

  const byHour = new Map<number, { hour: number; kept: number; deselected: number }>();
  let newestSession: Date | null = null;
  for (const row of sessions) {
    if (row.localHour === null) continue;
    const entry = byHour.get(row.localHour) ?? { hour: row.localHour, kept: 0, deselected: 0 };
    if (row.kind === "PLAN_SESSION_KEPT") entry.kept += row._count._all; else entry.deselected += row._count._all;
    byHour.set(row.localHour, entry);
    if (row._max.recordedAt && (!newestSession || row._max.recordedAt > newestSession)) newestSession = row._max.recordedAt;
  }

  const today = localDateAt(timeZone, now);
  const refs = new Map<string, (typeof habits)[number]>();
  const habitEvidence = habits.map((habit, index) => {
    const ref = `h${index + 1}`;
    refs.set(ref, habit);
    const weekdays = habit.frequency === "DAILY" ? [1, 2, 3, 4, 5, 6, 7] : [...habit.weekdays].sort((a, b) => a - b);
    const decided = latestWhere((subject) => subject.startsWith(`habit_weekday:${habit.id}:`));
    const firstDay = [localDateAt(timeZone, later(lookbackStart, decided)), localDateAt(timeZone, habit.createdAt)].sort().at(-1)!;
    const done = new Set(habit.checkIns.map(({ localDate }) => localDate.toISOString().slice(0, 10)));
    const rows = new Map(weekdays.map((weekday) => [weekday, { weekday, scheduled: 0, done: 0 }]));
    // Days before today only: today's check-in is still open.
    for (let date = firstDay; date < today; date = shiftLocalDate(date, 1)) {
      const row = rows.get(isoWeekday(date));
      if (!row) continue;
      row.scheduled += 1;
      if (done.has(date)) row.done += 1;
    }
    const newest = [...done].sort().at(-1);
    return { ref, weekdays, byWeekday: [...rows.values()], latestDaysAgo: newest ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${newest}T00:00:00Z`)) / DAY_MS)) : null };
  });

  const focus = profile ? {
    currentMinutes: Math.min(180, Math.max(15, profile.focusSessionMinutes)),
    sessions: focusSessions.map((session) => ({
      plannedMinutes: Math.min(240, Math.max(1, session.plannedMinutes)),
      focusedMinutes: Math.min(240, Math.round((session.focusedSeconds ?? 0) / 60)),
      daysAgo: Math.min(400, daysAgo(now, session.startedAt)),
    })),
  } : null;
  if (byHour.size === 0 && (!focus || focus.sessions.length === 0) && habits.length === 0) return { modelVersion: "", proposals: [] };

  const idToRef = new Map([...refs.entries()].map(([ref, habit]) => [habit.id, ref]));
  const engineSuppressed = suppressed.flatMap((key) => {
    const parsed = parseProposalKey(key);
    if (!parsed) return [];
    if (parsed.kind !== "HABIT_WEEKDAY") return [key];
    const ref = idToRef.get(parsed.habitId);
    return ref ? [`habit_weekday:${ref}:${parsed.weekday}`] : [];
  });
  const result = await proposePreferences({
    sessionsByHour: [...byHour.values()].sort((a, b) => a.hour - b.hour),
    suppressed: engineSuppressed,
    sessionsLatestDaysAgo: newestSession ? Math.min(400, daysAgo(now, newestSession)) : null,
    focus,
    habits: habitEvidence,
  });

  const needsAvailability = result.proposals.some((proposal) => proposal.kind === "AVOID_DAY_PART");
  const current = needsAvailability ? ((await getAvailability(userId)).windows as AvailabilityWindowInput[]) : [];
  const proposals = result.proposals.flatMap((proposal): ProposalView[] => {
    if (proposal.kind === "AVOID_DAY_PART") {
      return changesAvailability(current, proposal.change) ? [{ ...proposal, preview: describeAvailabilityChange(current, proposal.change) }] : [];
    }
    if (proposal.kind === "FOCUS_LENGTH") {
      return [{ ...proposal, preview: [`Planned session length: ${proposal.evidence.currentMinutes} min → ${proposal.change.value} min`] }];
    }
    const habit = refs.get(proposal.habitRef);
    if (!habit) return [];
    const { habitRef: _ref, ...rest } = proposal;
    void _ref;
    const before = habit.frequency === "DAILY" ? [1, 2, 3, 4, 5, 6, 7] : [...habit.weekdays].sort((a, b) => a - b);
    return [{
      ...rest, key: habitWeekdayKey(habit.id, proposal.weekday), habitId: habit.id, habitTitle: habit.title, before,
      preview: [`${habit.title}: ${describeWeekdays(before)} → ${describeWeekdays(proposal.change.value)}`],
    }];
  });
  return { modelVersion: result.modelVersion, proposals };
}

/**
 * The user pressed Apply. The proposal is recomputed rather than trusted from the client; the change is saved
 * through the same rules the owning screen uses, and the acceptance is recorded (inside the same transaction for
 * the focus length and habit days).
 */
export async function acceptPreferenceProposal(userId: string, key: string) {
  const { proposals } = await getPreferenceProposals(userId);
  const proposal = proposals.find((candidate) => candidate.key === key);
  if (!proposal) throw new OutcomeError(404, "PROPOSAL_NOT_AVAILABLE", "That suggestion no longer applies. Nothing was changed.");
  if (proposal.kind === "AVOID_DAY_PART") {
    const { windows } = await getAvailability(userId);
    const next = availabilityAfter(windows as AvailabilityWindowInput[], proposal.change);
    const availability = await replaceAvailability(userId, { windows: next.map((window) => ({ ...window, active: window.active })) });
    await recordOutcome(prisma, { userId }, "PROPOSAL_ACCEPTED", key);
    return { accepted: true, kind: proposal.kind, availability };
  }
  if (proposal.kind === "FOCUS_LENGTH") {
    await serializableTransaction(async (tx) => {
      const { count } = await tx.userProfile.updateMany({ where: { userId }, data: { focusSessionMinutes: proposal.change.value } });
      if (count === 0) throw new OutcomeError(404, "PROPOSAL_NOT_AVAILABLE", "That suggestion no longer applies. Nothing was changed.");
      await recordOutcome(tx, { userId }, "PROPOSAL_ACCEPTED", key);
    });
    await invalidateCacheTags(lifestyleInvalidationTags.availabilityMutation(userId));
    return { accepted: true, kind: proposal.kind, focusSessionMinutes: proposal.change.value };
  }
  await serializableTransaction(async (tx) => {
    // Scoped read, then a write by the id it returned (rule 2); the days must still be the ones previewed.
    const habit = await tx.habit.findFirst({ where: { id: proposal.habitId, userId, status: "ACTIVE" }, select: { id: true, frequency: true, weekdays: true } });
    const days = habit ? (habit.frequency === "DAILY" ? [1, 2, 3, 4, 5, 6, 7] : [...habit.weekdays].sort((a, b) => a - b)) : null;
    if (!habit || JSON.stringify(days) !== JSON.stringify(proposal.before)) throw new OutcomeError(409, "PROPOSAL_STALE", "That habit changed since the suggestion was made. Nothing was changed.");
    await tx.habit.update({ where: { id: habit.id }, data: { frequency: "SELECTED_DAYS", weekdays: proposal.change.value } });
    await recordOutcome(tx, { userId }, "PROPOSAL_ACCEPTED", key);
  });
  await invalidateCacheTags(lifestyleInvalidationTags.habitMutation(userId, proposal.habitId));
  return { accepted: true, kind: proposal.kind, weekdays: proposal.change.value };
}

export async function dismissPreferenceProposal(userId: string, key: string) {
  const { proposals } = await getPreferenceProposals(userId);
  if (!proposals.some((candidate) => candidate.key === key)) throw new OutcomeError(404, "PROPOSAL_NOT_AVAILABLE", "That suggestion is no longer shown.");
  await recordOutcome(prisma, { userId }, "PROPOSAL_DISMISSED", key);
  return { dismissed: true };
}

export function outcomeErrorResponse(error: unknown) {
  if (error instanceof OutcomeError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
  return null;
}
