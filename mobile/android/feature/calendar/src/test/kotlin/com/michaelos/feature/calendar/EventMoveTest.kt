package com.michaelos.feature.calendar

import com.michaelos.core.model.CalendarEvent
import com.michaelos.core.model.CalendarEventType
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime

class EventMoveTest {
    @Test
    fun aDragMovesInQuarterHoursKeepsTheLengthAndStaysInTheDay() {
        assertEquals(9 * 60 + 30, EventMove.startMinute(9 * 60, 37f, 60))
        assertEquals(9 * 60 + 45, EventMove.startMinute(9 * 60, 38f, 60))
        assertEquals(0, EventMove.startMinute(60, -500f, 60))
        assertEquals(DayLayout.MINUTES_PER_DAY - 90, EventMove.startMinute(22 * 60, 300f, 90))
        val clock = ZonedClock("Asia/Kolkata")
        val day = LocalDate.parse("2026-12-02")
        val event =
            CalendarEvent(
                id = "e",
                eventType = CalendarEventType.Commitment,
                title = "Call",
                startAt = clock.instant(day, LocalTime.of(9, 0)),
                endAt = clock.instant(day, LocalTime.of(9, 50)),
                timeZone = "Asia/Kolkata",
            )
        val moved = EventMove.moved(event, 14 * 60 + 15, day, clock)
        assertEquals(LocalTime.of(14, 15), clock.time(moved.startAt))
        assertEquals(Duration.ofMinutes(50), Duration.between(moved.startAt, moved.endAt))
    }
}
