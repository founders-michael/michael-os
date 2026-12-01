import Foundation
import Models

/// Dragging an event on the day grid: it keeps its length and moves in 15-minute steps, and stays inside the day. Only
/// an event that starts and ends on the day can move, so a drag never has to guess the part of it that is out of view.
enum EventMove {
    static let step = 15

    static func canMove(_ entry: PlacedItem<GridItem>) -> Bool {
        guard case .event = entry.item else { return false }
        return !entry.continuesBefore && !entry.continuesAfter
    }

    /// Where a drag of `minutes` puts an event that starts at `start` and lasts `length` minutes.
    static func startMinute(from start: Int, dragged minutes: Double, length: Int) -> Int {
        let snapped = Int(((Double(start) + minutes) / Double(step)).rounded()) * step
        return min(max(0, snapped), DayLayout.minutesPerDay - length)
    }

    static func moved(_ event: CalendarEvent, toMinute minute: Int, on day: LocalDate, clock: ZonedClock) -> CalendarEvent {
        let start = clock.instant(day, LocalTime(hour: minute / 60, minute: minute % 60))
        return CalendarEvent(
            id: event.id, taskId: event.taskId, taskTitle: event.taskTitle, eventType: event.eventType,
            schedulingMode: event.schedulingMode,
            title: event.title, description: event.description, startAt: start,
            endAt: start.addingTimeInterval(event.endAt.timeIntervalSince(event.startAt)), timeZone: clock.zone)
    }

    static func update(_ moved: CalendarEvent, clock: ZonedClock) -> CalendarEventUpdate {
        CalendarEventUpdate(
            title: moved.title, description: moved.description, taskId: moved.taskId, startAt: moved.startAt, endAt: moved.endAt,
            timeZone: clock.zone, sendsTask: EventKind(moved.eventType) == .session)
    }
}
