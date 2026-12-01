import Foundation
import Models
import Testing

@testable import CalendarFeature

struct CalendarViewsTests {
    private let kolkata = ZonedClock(zone: "Asia/Kolkata")

    private func habit(_ title: String, weekdays: [Int] = [], start: String? = nil, end: String? = nil, checkedIn: [String] = []) throws
        -> Habit
    {
        let frequency = weekdays.isEmpty ? "DAILY" : "SELECTED_DAYS"
        let checkIns = checkedIn.enumerated().map {
            #"{"id":"c\#($0.offset)","localDate":"\#($0.element)","completedAt":"2026-11-20T03:00:00Z"}"#
        }
        let json = """
            {"id":"\(title)","title":"\(title)","description":null,"frequency":"\(frequency)","weekdays":\(weekdays),
            "startTime":\(start.map { "\"\($0)\"" } ?? "null"),"endTime":\(end.map { "\"\($0)\"" } ?? "null"),"status":"ACTIVE",
            "createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-11-01T00:00:00Z","today":"2026-11-30","todayScheduled":true,
            "completedToday":false,"currentStreak":0,"bestStreak":0,"completionPercentage":0,"eligibleDays":0,"completedDays":0,
            "periodStart":"2026-11-30","periodEnd":"2026-11-30","checkIns":[\(checkIns.joined(separator: ","))]}
            """
        return try JSONDecoder.api().decode(Habit.self, from: Data(json.utf8))
    }

    @Test func habitsFallOnTheirDaysWithAStateTheDataSupports() throws {
        let today = try #require(LocalDate("2026-11-30"))
        let habits = [
            try habit("Walk", checkedIn: ["2026-11-29"]),
            try habit("Gym", weekdays: [1, 3]),
            try habit("Read", start: "21:30", end: "00:15"),
        ]
        let sunday = CalendarHabit.on(try #require(LocalDate("2026-11-29")), habits: habits, today: today, clock: kolkata)
        #expect(sunday.map(\.title) == ["Read", "Walk"])
        #expect(sunday.first { $0.title == "Walk" }?.state == .done && sunday.first { $0.title == "Read" }?.state == .missed)
        let monday = CalendarHabit.on(today, habits: habits, today: today, clock: kolkata)
        #expect(monday.map(\.state) == [.due, .due, .due])
        let old = CalendarHabit.on(try #require(LocalDate("2026-10-31")), habits: habits, today: today, clock: kolkata)
        #expect(old.isEmpty, "Nothing before the habit was created")
        let read = try #require(monday.first { $0.title == "Read" })
        let interval = try #require(read.interval(on: today, clock: kolkata))
        #expect(kolkata.date(of: interval.end) == today.adding(days: 1), "An end before the start is the next day")
    }

    @Test func aMonthRunsFromTheMondayBeforeTheFirstToTheSundayAfterTheLast() throws {
        let month = CalendarMonth(containing: try #require(LocalDate("2026-11-18")))
        #expect(month.first.description == "2026-11-01")
        #expect(month.days.first?.description == "2026-10-26" && month.days.last?.description == "2026-12-06")
        #expect(month.days.count % 7 == 0)
        #expect(month.shifted(by: 1).first.description == "2026-12-01")
        #expect(month.shifted(by: -11).first.description == "2025-12-01")
        #expect(CalendarMonth(containing: try #require(LocalDate("2027-01-31"))).shifted(by: 1).first.description == "2027-02-01")
    }
}
