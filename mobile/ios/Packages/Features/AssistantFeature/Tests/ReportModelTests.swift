import Foundation
import Models
import TestSupport
import Testing

@testable import AssistantFeature

@MainActor
struct ReportModelTests {
    let chat = ChatHarness()

    @Test func aReportCarriesTheReplyAndTheMessageBeforeIt() async throws {
        chat.assistant.script(.event(.message(ChatHarness.reply)))
        let model = chat.model()
        await chat.sent(model, "What first?")
        let replyID = try #require(model.content?.entries.last?.id)
        let target = try #require(model.reportTarget(replyID))
        let report = ReportModel(target: target, assistant: chat.assistant)
        #expect(!report.canSend)
        report.reason = .wrong
        report.note = "  It made that up.  "
        await report.send()
        #expect(report.phase == .sent)
        #expect(
            chat.assistant.calls.last
                == .report(
                    ReplyReport(
                        conversationId: "new-1", reason: .wrong, note: "It made that up.", reply: target.reply, message: "What first?")))
    }

    @Test func aFailedReportCanBeSentAgain() async throws {
        let report = ReportModel(target: ReportTarget(reply: "A reply", message: nil, conversationId: nil), assistant: chat.assistant)
        report.reason = .other
        chat.assistant.fail(with: .offline)
        await report.send()
        #expect(report.phase == .editing)
        #expect(report.failure == .offline)
        await report.send()
        #expect(report.phase == .sent)
    }
}
