import Foundation
import Models
import Testing

@testable import CalendarFeature

struct EventMoveTests {
    @Test func aDragMovesInQuarterHoursKeepsTheLengthAndStaysInTheDay() throws {
        #expect(EventMove.startMinute(from: 9 * 60, dragged: 37, length: 60) == 9 * 60 + 30)
        #expect(EventMove.startMinute(from: 9 * 60, dragged: 38, length: 60) == 9 * 60 + 45)
        #expect(EventMove.startMinute(from: 60, dragged: -500, length: 60) == 0)
        #expect(EventMove.startMinute(from: 22 * 60, dragged: 300, length: 90) == DayLayout.minutesPerDay - 90)
        let clock = ZonedClock(zone: "Asia/Kolkata")
        let day = try #require(LocalDate("2026-12-02"))
        let event = CalendarEvent(
            id: "e", eventType: .commitment, title: "Call", startAt: clock.instant(day, LocalTime(hour: 9, minute: 0)),
            endAt: clock.instant(day, LocalTime(hour: 9, minute: 50)), timeZone: "Asia/Kolkata")
        let moved = EventMove.moved(event, toMinute: 14 * 60 + 15, on: day, clock: clock)
        #expect(clock.time(of: moved.startAt) == LocalTime(hour: 14, minute: 15))
        #expect(moved.endAt.timeIntervalSince(moved.startAt) == 50 * 60)
    }
}
