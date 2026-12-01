package com.michaelos.feature.calendar

import com.michaelos.core.model.CalendarEvent
import com.michaelos.core.model.CalendarEventUpdate
import com.michaelos.core.model.TaskLink
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import kotlin.math.roundToInt

/**
 * Dragging an event on the day grid: it keeps its length and moves in 15-minute steps, and stays inside the day. Only
 * an event that starts and ends on the day can move, so a drag never has to guess the part of it that is out of view.
 */
object EventMove {
    const val STEP = 15

    fun canMove(entry: PlacedItem<GridItem>): Boolean = entry.item is GridItem.Event && !entry.continuesBefore && !entry.continuesAfter

    /** Where a drag of [minutes] puts an event that starts at [start] and lasts [length] minutes. */
    fun startMinute(
        start: Int,
        minutes: Float,
        length: Int,
    ): Int {
        val snapped = ((start + minutes) / STEP).roundToInt() * STEP
        return snapped.coerceIn(0, DayLayout.MINUTES_PER_DAY - length)
    }

    fun moved(
        event: CalendarEvent,
        minute: Int,
        day: LocalDate,
        clock: ZonedClock,
    ): CalendarEvent {
        val start = clock.instant(day, LocalTime.of(minute / MINUTES_PER_HOUR, minute % MINUTES_PER_HOUR))
        return event.copy(startAt = start, endAt = start.plus(Duration.between(event.startAt, event.endAt)), timeZone = clock.zone)
    }

    fun update(
        moved: CalendarEvent,
        clock: ZonedClock,
    ) = CalendarEventUpdate(
        title = moved.title,
        description = moved.description,
        startAt = moved.startAt,
        endAt = moved.endAt,
        timeZone = clock.zone,
        taskId = TaskLink(moved.taskId).takeIf { EventKind.of(moved.eventType) == EventKind.Session },
    )
}
