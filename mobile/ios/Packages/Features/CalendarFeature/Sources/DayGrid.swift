import DesignSystem
import Models
import SwiftUI

/// What the grid draws: a saved event, a session of the plan under review, or a habit with a time of day.
enum GridItem: Timed, Identifiable {
    case event(CalendarEvent)
    case proposed(ProposedSession, title: String, kept: Bool)
    case habit(CalendarHabit, start: Date, end: Date)

    var id: String {
        switch self {
        case .event(let event): "event-\(event.id)"
        case .proposed(let session, _, _): "proposed-\(session.selectionId)"
        case .habit(let habit, _, _): "habit-\(habit.id)"
        }
    }

    var startAt: Date {
        switch self {
        case .event(let event): event.startAt
        case .proposed(let session, _, _): session.startAt
        case .habit(_, let start, _): start
        }
    }

    var endAt: Date {
        switch self {
        case .event(let event): event.endAt
        case .proposed(let session, _, _): session.endAt
        case .habit(_, _, let end): end
        }
    }
}

/// One day of 24 wall-clock hours on the profile's clock, opened an hour before the first item.
struct DayGrid: View {
    let day: LocalDate
    let clock: ZonedClock
    let items: [GridItem]
    let onEdit: (CalendarEvent) -> Void
    let onToggle: (ProposedSession) -> Void
    /// A dragged event's new start, in minutes of the day; nil while a move is being saved.
    let onMove: ((CalendarEvent, Int) -> Void)?

    @ScaledMetric(relativeTo: .body) private var hourHeight = MichaelSize.calendarHour
    @GestureState private var drag: Drag?

    private struct Drag: Equatable {
        let id: String
        var translation: CGFloat
    }

    var body: some View {
        let placed = DayLayout.place(items, on: day, clock: clock)
        let first = DayLayout.firstMinute(placed.map(\.startMinute))
        ScrollViewReader { reader in
            ScrollView {
                ZStack(alignment: .topLeading) {
                    hours
                    GeometryReader { geometry in
                        let width = max(0, geometry.size.width - MichaelSize.calendarGutter - MichaelSpace.sm)
                        ForEach(placed, id: \.item.id) { entry in
                            let start = draggedStart(entry)
                            block(entry, start: start)
                                .frame(
                                    width: max(0, width / CGFloat(entry.columns) - MichaelSpace.xs),
                                    height: max(0, CGFloat(entry.endMinute - entry.startMinute) / 60 * hourHeight - MichaelSpace.xs)
                                )
                                .offset(
                                    x: MichaelSize.calendarGutter + MichaelSpace.sm + width / CGFloat(entry.columns)
                                        * CGFloat(entry.column),
                                    y: CGFloat(start) / 60 * hourHeight + MichaelSpace.xs / 2
                                )
                                .zIndex(drag?.id == entry.item.id ? 1 : 0)
                                .shadow(color: drag?.id == entry.item.id ? Color.black.opacity(0.3) : .clear, radius: MichaelSpace.sm)
                        }
                        if day == clock.today() {
                            nowLine(width: geometry.size.width)
                        }
                    }
                }
                .frame(height: hourHeight * 24)
            }
            .onAppear { reader.scrollTo(first / 60, anchor: .top) }
            .onChange(of: day) { reader.scrollTo(first / 60, anchor: .top) }
            // Again when the day's first item moves, so an event just added above the view comes into it.
            .onChange(of: first) { reader.scrollTo(first / 60, anchor: .top) }
        }
    }

    private var hours: some View {
        VStack(spacing: 0) {
            ForEach(0..<24, id: \.self) { hour in
                HStack(alignment: .top, spacing: MichaelSpace.sm) {
                    Text(CalendarFormat.hour(hour))
                        .michaelText(.caption)
                        .monospacedDigit()
                        .foregroundStyle(Color.michael.faint)
                        .frame(width: MichaelSize.calendarGutter, alignment: .leading)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .padding(.top, MichaelSpace.xs)
                    Spacer(minLength: 0)
                }
                .frame(height: hourHeight, alignment: .top)
                .overlay(alignment: .top) { Rectangle().fill(Color.michael.border).frame(height: 1) }
                .id(hour)
            }
        }
        .accessibilityHidden(true)
    }

    private func nowLine(width: CGFloat) -> some View {
        let minute = clock.minuteOfDay(.now)
        return HStack(spacing: 0) {
            Circle().fill(Color.michael.accent).frame(width: MichaelSpace.sm, height: MichaelSpace.sm)
            Rectangle().fill(Color.michael.accent).frame(height: 2)
        }
        .frame(width: max(0, width - MichaelSize.calendarGutter))
        .offset(x: MichaelSize.calendarGutter + MichaelSpace.xs, y: CGFloat(minute) / 60 * hourHeight - MichaelSpace.xs)
        .accessibilityHidden(true)
    }

    /// The minute an entry is drawn at: its own, or where the drag in progress would put it.
    private func draggedStart(_ entry: PlacedItem<GridItem>) -> Int {
        guard let drag, drag.id == entry.item.id else { return entry.startMinute }
        let minutes = Double(drag.translation / hourHeight * 60)
        return EventMove.startMinute(from: entry.startMinute, dragged: minutes, length: entry.endMinute - entry.startMinute)
    }

    private func moveGesture(_ entry: PlacedItem<GridItem>, event: CalendarEvent) -> some Gesture {
        LongPressGesture(minimumDuration: 0.4)
            .sequenced(before: DragGesture(minimumDistance: 0))
            .updating($drag) { value, state, _ in
                if case .second(true, let moved) = value { state = Drag(id: entry.item.id, translation: moved?.translation.height ?? 0) }
            }
            .onEnded { value in
                guard case .second(true, let moved?) = value else { return }
                let length = entry.endMinute - entry.startMinute
                let start = EventMove.startMinute(
                    from: entry.startMinute, dragged: Double(moved.translation.height / hourHeight * 60), length: length)
                if start != entry.startMinute { onMove?(event, start) }
            }
    }

    @ViewBuilder private func eventBlock(_ entry: PlacedItem<GridItem>, event: CalendarEvent, start: Int) -> some View {
        let shown = start == entry.startMinute ? event : EventMove.moved(event, toMinute: start, on: day, clock: clock)
        let movable = onMove != nil && EventMove.canMove(entry)
        let length = entry.endMinute - entry.startMinute
        Button {
            onEdit(event)
        } label: {
            EventBlock(event: shown, clock: clock, short: length < 45)
        }
        .buttonStyle(.plain)
        .simultaneousGesture(movable ? moveGesture(entry, event: event) : nil)
        .accessibilityLabel(
            [shown.title, CalendarFormat.range(shown.startAt, shown.endAt, clock), CalendarFormat.kind(EventKind(shown.eventType))]
                .joined(separator: ", ")
        )
        .accessibilityHint(String(localized: "calendar.event.editHint", bundle: .module))
        .accessibilityActions {
            if movable {
                Button(String(localized: "calendar.move.earlier", bundle: .module)) {
                    onMove?(event, EventMove.startMinute(from: entry.startMinute, dragged: -Double(EventMove.step), length: length))
                }
                Button(String(localized: "calendar.move.later", bundle: .module)) {
                    onMove?(event, EventMove.startMinute(from: entry.startMinute, dragged: Double(EventMove.step), length: length))
                }
            }
        }
    }

    @ViewBuilder private func block(_ entry: PlacedItem<GridItem>, start: Int) -> some View {
        switch entry.item {
        case .event(let event):
            eventBlock(entry, event: event, start: start)
        case .proposed(let session, let title, let kept):
            Button {
                onToggle(session)
            } label: {
                ProposedBlock(title: title, time: CalendarFormat.range(session.startAt, session.endAt, clock), kept: kept)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(title), \(CalendarFormat.range(session.startAt, session.endAt, clock))")
            .accessibilityValue(
                kept
                    ? String(localized: "calendar.proposed.kept", bundle: .module)
                    : String(localized: "calendar.proposed.dismissed", bundle: .module)
            )
            .accessibilityHint(
                kept
                    ? String(localized: "calendar.proposed.dismiss", bundle: .module)
                    : String(localized: "calendar.proposed.keep", bundle: .module)
            )
        case .habit(let habit, let start, let end):
            HabitBlock(habit: habit, time: CalendarFormat.range(start, end, clock))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(
                    [habit.title, CalendarFormat.range(start, end, clock), CalendarFormat.habitState(habit.state)].joined(separator: ", "))
        }
    }
}

private struct HabitBlock: View {
    let habit: CalendarHabit
    let time: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: MichaelSpace.sm) {
                Text(habit.title)
                    .michaelText(.label)
                    .foregroundStyle(Color.michael.text)
                    .strikethrough(habit.state == .done)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Text(CalendarFormat.habitState(habit.state)).michaelText(.caption).foregroundStyle(HabitStyle.color(habit.state))
            }
            Text("\(time) · \(String(localized: "calendar.habit", bundle: .module))")
                .michaelText(.caption)
                .monospacedDigit()
                .foregroundStyle(Color.michael.muted)
                .lineLimit(1)
        }
        .padding(.horizontal, MichaelSpace.md)
        .padding(.vertical, MichaelSpace.xs)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.michael.raise, in: RoundedRectangle(cornerRadius: MichaelRadius.button))
        .overlay(RoundedRectangle(cornerRadius: MichaelRadius.button).strokeBorder(Color.michael.border))
    }
}

enum HabitStyle {
    static func color(_ state: CalendarHabit.State) -> Color {
        switch state {
        case .done: Color.michael.atext
        case .due: Color.michael.warn
        case .missed: Color.michael.danger
        case .upcoming, .unknown: Color.michael.muted
        }
    }
}

private struct EventBlock: View {
    let event: CalendarEvent
    let clock: ZonedClock
    let short: Bool

    var body: some View {
        let kind = EventKind(event.eventType)
        VStack(alignment: .leading, spacing: 0) {
            Text(event.title)
                .michaelText(.label)
                .foregroundStyle(kind == .commitment ? Color.michael.info : kind == .unavailable ? Color.michael.muted : Color.michael.text)
                .lineLimit(short ? 1 : 2)
            if !short {
                Text("\(CalendarFormat.range(event.startAt, event.endAt, clock)) · \(CalendarFormat.kind(kind))")
                    .michaelText(.caption)
                    .monospacedDigit()
                    .foregroundStyle(Color.michael.muted)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, MichaelSpace.md)
        .padding(.vertical, MichaelSpace.xs)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(background(kind), in: RoundedRectangle(cornerRadius: MichaelRadius.button))
        .overlay {
            if kind != .commitment {
                RoundedRectangle(cornerRadius: MichaelRadius.button).strokeBorder(
                    kind == .session ? Color.michael.border2 : Color.michael.border)
            }
        }
        .overlay(alignment: .leading) {
            if kind == .session {
                Rectangle().fill(Color.michael.accent).frame(width: MichaelSpace.xs / 1.5)
                    .clipShape(UnevenRoundedRectangle(topLeadingRadius: MichaelRadius.button, bottomLeadingRadius: MichaelRadius.button))
            }
        }
        .contentShape(Rectangle())
    }

    private func background(_ kind: EventKind) -> Color {
        switch kind {
        case .commitment: Color.michael.infoBg
        case .unavailable, .session: Color.michael.raise
        }
    }
}

private struct ProposedBlock: View {
    let title: String
    let time: String
    let kept: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: MichaelSpace.sm) {
                Text(title)
                    .michaelText(.label)
                    .foregroundStyle(kept ? Color.michael.text : Color.michael.faint)
                    .strikethrough(!kept)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Text(
                    kept
                        ? String(localized: "calendar.proposed.label", bundle: .module)
                        : String(localized: "calendar.proposed.dismissed", bundle: .module)
                )
                .michaelText(.caption)
                .foregroundStyle(kept ? Color.michael.atext : Color.michael.faint)
            }
            Text(time).michaelText(.caption).monospacedDigit().foregroundStyle(Color.michael.muted).lineLimit(1)
        }
        .padding(.horizontal, MichaelSpace.md)
        .padding(.vertical, MichaelSpace.xs)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(kept ? Color.michael.chip : Color.clear, in: RoundedRectangle(cornerRadius: MichaelRadius.button))
        .overlay {
            RoundedRectangle(cornerRadius: MichaelRadius.button)
                .strokeBorder(
                    kept ? Color.michael.chipBorder : Color.michael.border2,
                    style: StrokeStyle(lineWidth: 1.5, dash: [MichaelSpace.xs, MichaelSpace.xs]))
        }
        .contentShape(Rectangle())
    }
}
