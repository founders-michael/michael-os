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
 * The instant of a local time, or of the first minute after it that exists when a clock change skips it (02:30 on
 * a spring-forward night is 03:00). Null only if no minute in the next three hours exists, which no zone does.
 */
function instantAtOrAfter(date: string, time: string, timeZone: string): string | null {
  const [hour, minute] = time.split(":").map(Number);
  for (let offset = 0; offset <= 180; offset++) {
    const total = hour! * 60 + minute! + offset;
    const day = total >= 1_440 ? shiftLocalDate(date, 1) : date;
    const clock = `${String(Math.floor((total % 1_440) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    try { return localDateTimeToIso(day, clock, timeZone); } catch { /* skipped by a clock change: try the next minute */ }
  }
  return null;
}

/**
 * Each timed habit's occurrences across the planning dates, as instants (DST-safe).
 * A habit whose end time is earlier than its start ends the next day, and the day
 * before the range is included so such a habit is kept free after midnight too.
 * A habit without both times, or created after a date, has no block that day.
 * On a clock change a time the clock skips moves to the first minute that exists, and a block left empty or
 * reversed (a habit wholly inside the skipped hour) is dropped: the planner refuses a whole request over one.
 */
export function habitBlocksFor(habits: readonly TimedHabit[], fromDate: string, toDate: string, timeZone: string): HabitBlock[] {
  const blocks: HabitBlock[] = [];
  for (const habit of habits) {
    if (!habit.startTime || !habit.endTime || habit.startTime === habit.endTime) continue;
    const createdOn = localDateAt(timeZone, habit.createdAt);
    for (let date = shiftLocalDate(fromDate, -1); date <= toDate; date = shiftLocalDate(date, 1)) {
      if (date < createdOn || !isHabitScheduled(habit.frequency, habit.weekdays, date)) continue;
      const endDate = habit.endTime > habit.startTime ? date : shiftLocalDate(date, 1);
      const startAt = instantAtOrAfter(date, habit.startTime, timeZone);
      const endAt = instantAtOrAfter(endDate, habit.endTime, timeZone);
      if (!startAt || !endAt || Date.parse(endAt) <= Date.parse(startAt)) continue;
      blocks.push({ id: `habit:${habit.id}:${date}`, startAt, endAt, timeZone });
    }
  }
  return blocks;
}
