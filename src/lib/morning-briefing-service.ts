import "server-only";

/**
 * What the morning briefing reads beyond the day's tasks, events and goals (PR 2, Feature D): project milestones due
 * within a week and the inbox counts. Two bounded, indexed queries scoped by userId; each part fails on its own, so a
 * briefing shows what loaded and leaves the rest out rather than reporting it as empty.
 */
import { shiftLocalDate } from "@/lib/calendar-date";
import { openCaptureCounts } from "@/lib/capture-service";
import { upcomingProjectMilestones } from "@/lib/life-project-service";
import { BRIEFING_MILESTONE_DAYS, type BriefingMilestone } from "@/lib/morning-briefing-model";

export type BriefingSources = {
  milestones: BriefingMilestone[] | null;
  inbox: { open: number; needsInput: number } | null;
};

export async function getBriefingSources(userId: string, today: string): Promise<BriefingSources> {
  const [milestones, inbox] = await Promise.all([
    upcomingProjectMilestones(userId, shiftLocalDate(today, BRIEFING_MILESTONE_DAYS)).catch(() => {
      console.error("[briefing] Project milestones unavailable.");
      return null;
    }),
    openCaptureCounts(userId).catch(() => {
      console.error("[briefing] Inbox counts unavailable.");
      return null;
    }),
  ]);
  return { milestones, inbox };
}
