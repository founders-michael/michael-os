import Foundation
import Models

/// Consent to AI processing (Apple 5.1.2(i)). The server refuses a message until the user agrees, so nothing is sent
/// to the model before they have: the refused message waits, and is sent once they agree.
extension AssistantModel {
    func askConsent(for message: String) async {
        do {
            let terms = try await repositories.consent.consent()
            update {
                $0.turn = nil
                $0.consent = ConsentPrompt(message: message, terms: terms)
            }
        } catch is CancellationError {
            update { $0.turn = nil }
        } catch {
            finishTurn(failure: .refused(error as? AppError ?? .server(ServerMessage()), message: message, now: now()))
        }
    }

    public func agreeToAI() async {
        guard let prompt = content?.consent, !prompt.saving else { return }
        update {
            $0.consent?.saving = true
            $0.consent?.failed = false
        }
        do {
            _ = try await repositories.consent.agree()
            update { $0.consent = nil }
            send(prompt.message)
        } catch {
            update {
                $0.consent?.saving = false
                $0.consent?.failed = !(error is CancellationError)
            }
        }
    }

    /// Not now: the message goes back to the composer and nothing is sent.
    public func declineAI() {
        guard let prompt = content?.consent, !prompt.saving else { return }
        composer = prompt.message
        update { $0.consent = nil }
    }
}
