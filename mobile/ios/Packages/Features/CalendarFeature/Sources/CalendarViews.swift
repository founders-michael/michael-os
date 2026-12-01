import DesignSystem
import Models
import SwiftUI

/// Habits with no time of day, above the grid or under a day in the week list.
struct HabitChips: View {
    let habits: [CalendarHabit]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MichaelSpace.sm) {
                ForEach(habits) { habit in
                    HStack(spacing: MichaelSpace.xs) {
                        Image(systemName: habit.state == .done ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(HabitStyle.color(habit.state))
                            .accessibilityHidden(true)
                        Text(habit.title).michaelText(.label).foregroundStyle(Color.michael.text).lineLimit(1)
                    }
                    .padding(.horizontal, MichaelSpace.md)
                    .frame(minHeight: MichaelSpace.xxl)
                    .background(Color.michael.raise, in: Capsule())
                    .overlay(Capsule().strokeBorder(Color.michael.border))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(
                        "\(habit.title), \(String(localized: "calendar.habit", bundle: .module)), \(CalendarFormat.habitState(habit.state))"
                    )
                }
            }
        }
    }
}

/// The week as a list: each day's habits and events. A day's heading opens it in the day view.
struct WeekAgenda: View {
    let week: CalendarWeek
    let today: LocalDate
    let clock: ZonedClock
    let model: CalendarModel
    let onEdit: (CalendarEvent) -> Void
    let onOpenDay: (LocalDate) -> Void

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: MichaelSpace.lg) {
                ForEach(week.days, id: \.self) { date in
                    day(date)
                }
            }
            .padding(.bottom, MichaelSpace.xl)
        }
    }

    private func day(_ date: LocalDate) -> some View {
        let events = model.events(on: date)
        let habits = model.habits(on: date)
        return VStack(alignment: .leading, spacing: MichaelSpace.sm) {
            Button {
                onOpenDay(date)
            } label: {
                HStack {
                    Text(CalendarFormat.fullDate(date))
                        .michaelText(.heading)
                        .foregroundStyle(date == today ? Color.michael.atext : Color.michael.text)
                    Spacer()
                    Image(systemName: "chevron.right").foregroundStyle(Color.michael.faint).accessibilityHidden(true)
                }
                .frame(minHeight: MichaelSize.checkTouch)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)
            .accessibilityHint(String(localized: "calendar.week.openDay", bundle: .module))
            if !habits.isEmpty { HabitChips(habits: habits.filter { $0.startTime == nil } + habits.filter { $0.startTime != nil }) }
            if events.isEmpty && habits.isEmpty {
                Text(String(localized: "calendar.week.empty", bundle: .module)).michaelText(.caption).foregroundStyle(Color.michael.faint)
            }
            ForEach(events) { event in eventRow(event) }
        }
    }

    private func eventRow(_ event: CalendarEvent) -> some View {
        let detail = "\(CalendarFormat.range(event.startAt, event.endAt, clock)) · \(CalendarFormat.kind(EventKind(event.eventType)))"
        return Button {
            onEdit(event)
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: MichaelSpace.md) {
                Text(CalendarFormat.time(event.startAt, clock))
                    .michaelText(.caption)
                    .monospacedDigit()
                    .foregroundStyle(Color.michael.muted)
                    .frame(width: MichaelSize.calendarGutter, alignment: .leading)
                VStack(alignment: .leading, spacing: 0) {
                    Text(event.title).michaelText(.label).foregroundStyle(Color.michael.text).lineLimit(2)
                    Text(detail).michaelText(.caption).foregroundStyle(Color.michael.muted)
                }
                Spacer(minLength: 0)
            }
            .padding(MichaelSpace.md)
            .background(Color.michael.raise, in: RoundedRectangle(cornerRadius: MichaelRadius.button))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(String(localized: "calendar.event.editHint", bundle: .module))
    }
}

/// The month as a grid of days, each with a mark per event (at most three). Tapping a day opens it.
struct MonthGrid: View {
    let month: CalendarMonth
    let today: LocalDate
    let selected: LocalDate
    let model: CalendarModel
    let onPick: (LocalDate) -> Void

    private static let marks = 3
    // `SwiftUI.GridItem`, because this module's `GridItem` is what the day grid draws.
    private let columns = Array(repeating: SwiftUI.GridItem(.flexible(), spacing: MichaelSpace.xs), count: 7)

    var body: some View {
        ScrollView {
            VStack(spacing: MichaelSpace.xs) {
                HStack(spacing: MichaelSpace.xs) {
                    ForEach(CalendarWeek(containing: month.first).days, id: \.self) { date in
                        Text(CalendarFormat.weekdayShort(date))
                            .michaelText(.caption)
                            .foregroundStyle(Color.michael.faint)
                            .frame(maxWidth: .infinity)
                    }
                }
                .accessibilityHidden(true)
                LazyVGrid(columns: columns, spacing: MichaelSpace.xs) {
                    ForEach(month.days, id: \.self) { date in
                        cell(date)
                    }
                }
            }
            .padding(.bottom, MichaelSpace.xl)
        }
    }

    private func cell(_ date: LocalDate) -> some View {
        let events = model.events(on: date)
        let habits = model.habits(on: date)
        let inMonth = month.contains(date)
        return Button {
            onPick(date)
        } label: {
            VStack(spacing: MichaelSpace.xs) {
                Text(CalendarFormat.dayNumber(date))
                    .michaelText(.label)
                    .monospacedDigit()
                    .foregroundStyle(
                        date == selected
                            ? Color.michael.onfill
                            : date == today ? Color.michael.atext : inMonth ? Color.michael.text : Color.michael.faint
                    )
                    .frame(width: MichaelSpace.xxl, height: MichaelSpace.xxl)
                    .background(date == selected ? Color.michael.fill : Color.clear, in: Circle())
                HStack(spacing: MichaelSpace.xs / 2) {
                    ForEach(events.prefix(Self.marks)) { event in
                        Circle().fill(MonthGrid.color(EventKind(event.eventType))).frame(width: MichaelSpace.xs, height: MichaelSpace.xs)
                    }
                    if events.count > Self.marks {
                        Text("+\(events.count - Self.marks)").michaelText(.caption).foregroundStyle(Color.michael.faint)
                    }
                }
                .frame(minHeight: MichaelSpace.sm)
            }
            .frame(maxWidth: .infinity, minHeight: MichaelSize.weekDay)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(
            [
                CalendarFormat.fullDate(date),
                String(localized: "calendar.month.events \(events.count)", bundle: .module),
                String(localized: "calendar.month.habits \(habits.count)", bundle: .module),
            ]
            .joined(separator: ", ")
        )
        .accessibilityAddTraits(date == selected ? .isSelected : [])
    }

    static func color(_ kind: EventKind) -> Color {
        switch kind {
        case .commitment: Color.michael.info
        case .session: Color.michael.accent
        case .unavailable: Color.michael.faint
        }
    }
}
