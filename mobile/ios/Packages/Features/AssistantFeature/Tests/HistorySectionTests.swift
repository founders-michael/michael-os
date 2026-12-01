import Foundation
import Models
import Testing

@testable import AssistantFeature

struct HistorySectionTests {
    @Test func theLastSevenDaysAreThisWeekAndTheRestEarlierInOrder() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "Asia/Kolkata"))
        let now = try Date("2026-12-02T10:00:00+05:30", strategy: .iso8601)
        func conversation(_ id: String, _ used: String) throws -> Conversation {
            Conversation(
                id: id, title: id, messageCount: 2, lastMessageAt: try Date(used, strategy: .iso8601), archivedAt: nil,
                createdAt: .distantPast)
        }
        let list = [
            try conversation("today", "2026-12-02T09:00:00+05:30"),
            try conversation("sixDaysAgo", "2026-11-26T00:30:00+05:30"),
            try conversation("sevenDaysAgo", "2026-11-25T23:30:00+05:30"),
        ]
        let groups = HistorySection.group(list, now: now, calendar: calendar)
        #expect(groups.map(\.0) == [.thisWeek, .earlier])
        #expect(groups[0].1.map(\.id) == ["today", "sixDaysAgo"] && groups[1].1.map(\.id) == ["sevenDaysAgo"])
        #expect(HistorySection.group(Array(list.prefix(1)), now: now, calendar: calendar).map(\.0) == [.thisWeek])
    }
}
