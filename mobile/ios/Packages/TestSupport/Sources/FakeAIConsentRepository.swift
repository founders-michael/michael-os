import Foundation
import Models
import Repositories
import os

/// Holds one consent answer. `fail(with:)` makes the next call fail.
public final class FakeAIConsentRepository: AIConsentRepository {
    public static let recipient = "Google, through the Gemini API."
    public static let note = "Google does not use it to train its models."

    private struct State {
        var granted: Bool
        var failures: [AppError] = []
        var agreed = 0
    }

    private let lock: OSAllocatedUnfairLock<State>

    public init(granted: Bool = true) {
        lock = OSAllocatedUnfairLock(initialState: State(granted: granted))
    }

    public var granted: Bool { lock.withLock { $0.granted } }
    public var agreedCount: Int { lock.withLock { $0.agreed } }

    public func fail(with errors: AppError...) { lock.withLock { $0.failures = errors } }

    public func consent() async throws -> AIConsent { try change { _ in } }

    public func agree() async throws -> AIConsent {
        try change {
            $0.granted = true
            $0.agreed += 1
        }
    }

    public func withdraw() async throws -> AIConsent { try change { $0.granted = false } }

    private func change(_ apply: @Sendable (inout State) -> Void) throws -> AIConsent {
        try lock.withLock { state in
            if !state.failures.isEmpty { throw state.failures.removeFirst() }
            apply(&state)
            return AIConsent(
                granted: state.granted, recipient: Self.recipient, recipientNote: Self.note,
                grantedAt: state.granted ? "2026-12-01T09:00:00.000Z" : nil)
        }
    }
}
