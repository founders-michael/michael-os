import Foundation
import Models
import Observation
import Repositories

/// The reply being reported, with the message before it and its conversation, as the user saw them.
struct ReportTarget: Equatable {
    let reply: String
    let message: String?
    let conversationId: Conversation.ID?
}

extension AssistantModel {
    func reportTarget(_ id: ChatEntry.ID) -> ReportTarget? {
        guard let entries = content?.entries, let index = entries.firstIndex(where: { $0.id == id }),
            case .michael(let reply) = entries[index].body
        else { return nil }
        var message: String?
        if index > 0, case .user(let text) = entries[index - 1].body { message = text }
        return ReportTarget(reply: reply.plainText, message: message, conversationId: conversationID)
    }
}

/// Report a reply (S9): a reason, an optional note, then the report goes to the team. Nothing is sent until Send.
@MainActor
@Observable
final class ReportModel: Identifiable {
    enum Phase: Equatable {
        case editing, sending, sent
    }

    static let noteLimit = 1000

    let id = UUID()
    let target: ReportTarget
    var reason: ReplyReport.Reason?
    var note = ""
    private(set) var phase = Phase.editing
    private(set) var failure: AppError?
    private let assistant: any AssistantRepository

    init(target: ReportTarget, assistant: any AssistantRepository) {
        self.target = target
        self.assistant = assistant
    }

    var canSend: Bool { reason != nil && phase == .editing && note.count <= Self.noteLimit }

    func send() async {
        guard canSend, let reason else { return }
        phase = .sending
        failure = nil
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let report = ReplyReport(
            conversationId: target.conversationId, reason: reason, note: trimmed.isEmpty ? nil : trimmed, reply: target.reply,
            message: target.message)
        do {
            try await assistant.report(report)
            phase = .sent
        } catch is CancellationError {
            phase = .editing
        } catch {
            failure = error as? AppError ?? .server(ServerMessage())
            phase = .editing
        }
    }
}
