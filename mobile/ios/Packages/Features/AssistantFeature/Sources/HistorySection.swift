import Foundation
import Models

/// The History mock's two groups: conversations last used in the seven days ending today, then everything older. The
/// list arrives newest first, so each group keeps that order.
enum HistorySection: CaseIterable, Equatable {
    case thisWeek, earlier

    static func group(_ conversations: [Conversation], now: Date, calendar: Calendar = .current) -> [(HistorySection, [Conversation])] {
        let start = calendar.date(byAdding: .day, value: -6, to: calendar.startOfDay(for: now)) ?? now
        let recent = conversations.filter { ($0.lastMessageAt ?? $0.createdAt) >= start }
        let older = conversations.filter { ($0.lastMessageAt ?? $0.createdAt) < start }
        return [(.thisWeek, recent), (.earlier, older)].filter { !$0.1.isEmpty }
    }
}
