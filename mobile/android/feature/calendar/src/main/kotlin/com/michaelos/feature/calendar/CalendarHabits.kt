package com.michaelos.feature.calendar

import com.michaelos.core.model.Habit
import com.michaelos.core.model.HabitFrequency
import com.michaelos.core.model.HabitStatus
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

/**
 * Which habits fall on a day and what is known about each, as the web calendar decides (`calendar-habits.ts`): an
 * active habit appears from the day it was created, on every day or its chosen weekdays. A state is claimed only where
 * the data supports it: check-ins come for the last 30 days, so an older day without one is unknown, not missed.
 */
data class CalendarHabit(
    val id: String,
    val title: String,
    val state: State,
    val startTime: LocalTime?,
    val endTime: LocalTime?,
) {
    enum class State { Done, Due, Missed, Upcoming, Unknown }

    /** A timed habit as an interval on [date]: an end before the start is the next day, no end is half an hour. */
    fun interval(
        date: LocalDate,
        clock: ZonedClock,
    ): Pair<Instant, Instant>? {
        val start = startTime ?: return null
        val begin = clock.instant(date, start)
        val end = endTime?.let { clock.instant(if (it < start) date.plusDays(1) else date, it) }
        return begin to (end?.takeIf { it > begin } ?: begin.plus(UNTIMED_LENGTH))
    }

    companion object {
        const val CHECK_IN_WINDOW_DAYS = 30L
        private val UNTIMED_LENGTH = Duration.ofMinutes(30)

        fun on(
            date: LocalDate,
            habits: List<Habit>,
            today: LocalDate,
            clock: ZonedClock,
        ): List<CalendarHabit> {
            val windowStart = today.minusDays(CHECK_IN_WINDOW_DAYS - 1)
            return habits
                .filter { habit ->
                    habit.status == HabitStatus.Active &&
                        date >= clock.date(habit.createdAt) &&
                        (habit.frequency == HabitFrequency.Daily || date.dayOfWeek.value in habit.weekdays)
                }.map { habit ->
                    val state =
                        when {
                            habit.checkIns.any { it.localDate == date } -> State.Done
                            date > today -> State.Upcoming
                            date == today -> State.Due
                            date >= windowStart -> State.Missed
                            else -> State.Unknown
                        }
                    CalendarHabit(habit.id, habit.title, state, habit.startTime, habit.endTime)
                }.sortedBy { it.title.lowercase() }
        }
    }
}

/** The weeks of a month view: Monday to Sunday, from the week holding the 1st to the week holding the last day. */
data class CalendarMonth(
    val first: LocalDate,
) {
    val days: List<LocalDate>
        get() {
            val start = CalendarWeek.containing(first).monday
            val end = CalendarWeek.containing(first.withDayOfMonth(first.lengthOfMonth())).monday.plusDays(DAYS_PER_WEEK)
            return generateSequence(start) { it.plusDays(1) }.takeWhile { it < end }.toList()
        }

    fun contains(date: LocalDate): Boolean = date.year == first.year && date.month == first.month

    fun shifted(months: Long): CalendarMonth = CalendarMonth(first.plusMonths(months))

    fun range(clock: ZonedClock): Pair<Instant, Instant> = clock.instant(days.first()) to clock.instant(days.last().plusDays(1))

    companion object {
        fun containing(date: LocalDate): CalendarMonth = CalendarMonth(date.withDayOfMonth(1))
    }
}
