/**
 * Timed habits as intervals a plan must keep free. Pure, so it is tested; the
 * planning service loads the habits and passes the result to the planner as
 * `habitBlocks` (occupied, never reported as a calendar conflict).
 */
import { localDateAt, localDateTimeToIso, shiftLocalDate } from "@/lib/calendar-date";
import { isHabitScheduled } from "@/lib/habit-stats";

export type TimedHabit = {
  id: string;
  frequency: "DAILY" | "SELECTED_DAYS";
  weekdays: number[];
  /** Local HH:mm on the profile's clock. */
  startTime: string | null;
  endTime: string | null;
  createdAt: Date;
};

export type HabitBlock = { id: string; startAt: string; endAt: string; timeZone: string };

/**
 * Each timed habit's occurrences across the planning dates, as instants (DST-safe).
 * A habit whose end time is earlier than its start ends the next day, and the day
 * before the range is included so such a habit is kept free after midnight too.
 * A habit without both times, or created after a date, has no block that day.
 */
export function habitBlocksFor(habits: readonly TimedHabit[], fromDate: string, toDate: string, timeZone: string): HabitBlock[] {
  const blocks: HabitBlock[] = [];
  for (const habit of habits) {
    if (!habit.startTime || !habit.endTime || habit.startTime === habit.endTime) continue;
    const createdOn = localDateAt(timeZone, habit.createdAt);
    for (let date = shiftLocalDate(fromDate, -1); date <= toDate; date = shiftLocalDate(date, 1)) {
      if (date < createdOn || !isHabitScheduled(habit.frequency, habit.weekdays, date)) continue;
      const endDate = habit.endTime > habit.startTime ? date : shiftLocalDate(date, 1);
      blocks.push({
        id: `habit:${habit.id}:${date}`,
        startAt: localDateTimeToIso(date, habit.startTime, timeZone),
        endAt: localDateTimeToIso(endDate, habit.endTime, timeZone),
        timeZone,
      });
    }
  }
  return blocks;
}
