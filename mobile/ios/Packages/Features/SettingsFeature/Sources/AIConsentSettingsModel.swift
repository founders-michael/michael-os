import Models
import Observation
import Repositories

/// Consent to AI processing: the server's answer, and Agree or Withdraw. Nothing is optimistic; the chat obeys only
/// what is stored.
@MainActor
@Observable
final class AIConsentSettingsModel {
    enum State: Equatable {
        case loading
        case content(AIConsent)
        case failed(AppError)
    }

    private(set) var state = State.loading
    private(set) var saving = false
    private(set) var failure: AppError?
    private let consents: any AIConsentRepository

    init(consents: any AIConsentRepository) {
        self.consents = consents
    }

    func load() async {
        do {
            state = .content(try await consents.consent())
        } catch is CancellationError {
        } catch {
            if state == .loading { state = .failed(AppError(error)) }
        }
    }

    func agree() async { await change { try await self.consents.agree() } }

    func withdraw() async { await change { try await self.consents.withdraw() } }

    private func change(_ work: () async throws -> AIConsent) async {
        guard !saving else { return }
        saving = true
        failure = nil
        defer { saving = false }
        do {
            state = .content(try await work())
        } catch is CancellationError {
        } catch {
            failure = AppError(error)
        }
    }
}
