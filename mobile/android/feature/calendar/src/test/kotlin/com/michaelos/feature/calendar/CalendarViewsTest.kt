package com.michaelos.feature.calendar

import com.michaelos.core.model.Habit
import com.michaelos.core.model.HabitCheckIn
import com.michaelos.core.model.HabitFrequency
import com.michaelos.core.model.HabitStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

class CalendarViewsTest {
    private val kolkata = ZonedClock("Asia/Kolkata")
    private val today = LocalDate.parse("2026-11-30")

    private fun habit(
        title: String,
        weekdays: List<Int> = emptyList(),
        start: LocalTime? = null,
        end: LocalTime? = null,
        checkedIn: List<String> = emptyList(),
    ) = Habit(
        id = title,
        title = title,
        frequency = if (weekdays.isEmpty()) HabitFrequency.Daily else HabitFrequency.SelectedDays,
        weekdays = weekdays,
        status = HabitStatus.Active,
        startTime = start,
        endTime = end,
        today = today,
        todayScheduled = true,
        completedToday = false,
        currentStreak = 0,
        bestStreak = 0,
        completionPercentage = 0,
        eligibleDays = 0,
        completedDays = 0,
        periodStart = today,
        periodEnd = today,
        checkIns =
            checkedIn.mapIndexed {
                index,
                date,
                ->
                HabitCheckIn("c$index", LocalDate.parse(date), Instant.parse("2026-11-20T03:00:00Z"))
            },
        createdAt = Instant.parse("2026-11-01T00:00:00Z"),
        updatedAt = Instant.parse("2026-11-01T00:00:00Z"),
    )

    @Test
    fun habitsFallOnTheirDaysWithAStateTheDataSupports() {
        val habits =
            listOf(
                habit("Walk", checkedIn = listOf("2026-11-29")),
                habit("Gym", weekdays = listOf(1, 3)),
                habit("Read", start = LocalTime.of(21, 30), end = LocalTime.of(0, 15)),
            )
        val sunday = CalendarHabit.on(LocalDate.parse("2026-11-29"), habits, today, kolkata)
        assertEquals(listOf("Read", "Walk"), sunday.map { it.title })
        assertEquals(CalendarHabit.State.Done, sunday.first { it.title == "Walk" }.state)
        assertEquals(CalendarHabit.State.Missed, sunday.first { it.title == "Read" }.state)
        val monday = CalendarHabit.on(today, habits, today, kolkata)
        assertEquals(List(3) { CalendarHabit.State.Due }, monday.map { it.state })
        assertTrue(
            "Nothing before the habit was created",
            CalendarHabit.on(LocalDate.parse("2026-10-31"), habits, today, kolkata).isEmpty(),
        )
        val (_, end) = monday.first { it.title == "Read" }.interval(today, kolkata)!!
        assertEquals("An end before the start is the next day", today.plusDays(1), kolkata.date(end))
    }

    @Test
    fun aMonthRunsFromTheMondayBeforeTheFirstToTheSundayAfterTheLast() {
        val month = CalendarMonth.containing(LocalDate.parse("2026-11-18"))
        assertEquals(LocalDate.parse("2026-11-01"), month.first)
        assertEquals(LocalDate.parse("2026-10-26"), month.days.first())
        assertEquals(LocalDate.parse("2026-12-06"), month.days.last())
        assertEquals(0, month.days.size % 7)
        assertEquals(LocalDate.parse("2026-12-01"), month.shifted(1).first)
        assertEquals(LocalDate.parse("2025-12-01"), month.shifted(-11).first)
    }
}
