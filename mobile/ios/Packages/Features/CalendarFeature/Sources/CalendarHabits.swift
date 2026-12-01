import Foundation
import Models

/// Which habits fall on a day and what is known about each, as the web calendar decides (`calendar-habits.ts`): an
/// active habit appears from the day it was created, on every day or its chosen weekdays. A state is claimed only where
/// the data supports it: check-ins come for the last 30 days, so an older day without one is unknown, not missed.
struct CalendarHabit: Equatable, Identifiable {
    enum State: Equatable {
        case done, due, missed, upcoming, unknown
    }

    let id: Habit.ID
    let title: String
    let state: State
    let startTime: LocalTime?
    let endTime: LocalTime?

    static let checkInWindowDays = 30

    static func on(_ date: LocalDate, habits: [Habit], today: LocalDate, clock: ZonedClock) -> [CalendarHabit] {
        let windowStart = today.adding(days: -(checkInWindowDays - 1))
        return
            habits
            .filter { habit in
                habit.status == .active && date >= clock.date(of: habit.createdAt)
                    && (habit.frequency == .daily || habit.weekdays.contains(date.weekday))
            }
            .map { habit in
                let state: State =
                    if habit.checkIns.contains(where: { $0.localDate == date }) {
                        .done
                    } else if date > today {
                        .upcoming
                    } else if date == today {
                        .due
                    } else if date >= windowStart {
                        .missed
                    } else {
                        .unknown
                    }
                return CalendarHabit(id: habit.id, title: habit.title, state: state, startTime: habit.startTime, endTime: habit.endTime)
            }
            .sorted { $0.title.localizedCompare($1.title) == .orderedAscending }
    }

    /// A timed habit as an interval on `date`: an end before the start is the next day, no end is half an hour.
    func interval(on date: LocalDate, clock: ZonedClock) -> (start: Date, end: Date)? {
        guard let startTime else { return nil }
        let start = clock.instant(date, startTime)
        guard let endTime else { return (start, start.addingTimeInterval(Self.untimedLength)) }
        let end = clock.instant(endTime < startTime ? date.adding(days: 1) : date, endTime)
        return (start, end > start ? end : start.addingTimeInterval(Self.untimedLength))
    }

    private static let untimedLength: TimeInterval = 30 * 60
}

/// The weeks of a month view: Monday to Sunday, from the week holding the 1st to the week holding the last day.
struct CalendarMonth: Equatable {
    let first: LocalDate

    init(containing date: LocalDate) {
        first = date.adding(days: 1 - date.day)
    }

    var days: [LocalDate] {
        let start = CalendarWeek(containing: first).monday
        var last = first
        while last.adding(days: 1).month == first.month { last = last.adding(days: 1) }
        let end = CalendarWeek(containing: last).monday.adding(days: 7)
        var days: [LocalDate] = []
        var day = start
        while day < end {
            days.append(day)
            day = day.adding(days: 1)
        }
        return days
    }

    func contains(_ date: LocalDate) -> Bool { date.year == first.year && date.month == first.month }

    /// 31 days after a 1st is always in the next month, and the day before a 1st in the previous one.
    func shifted(by months: Int) -> CalendarMonth {
        var month = self
        for _ in 0..<abs(months) { month = CalendarMonth(containing: month.first.adding(days: months > 0 ? 31 : -1)) }
        return month
    }

    func range(on clock: ZonedClock) -> (start: Date, end: Date) {
        let days = days
        return (clock.instant(days[0]), clock.instant(days[days.count - 1].adding(days: 1)))
    }
}
