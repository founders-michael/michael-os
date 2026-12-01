import Foundation
import Models
import Networking

/// The user's consent to AI processing, read and changed by the chat and Settings. Every call throws `AppError` or
/// `CancellationError`.
public protocol AIConsentRepository: Sendable {
    func consent() async throws -> AIConsent
    func agree() async throws -> AIConsent
    func withdraw() async throws -> AIConsent
}

public struct RemoteAIConsentRepository: AIConsentRepository {
    private let client: APIClient
    private static let path = "/api/account/ai-consent"

    public init(client: APIClient) {
        self.client = client
    }

    public func consent() async throws -> AIConsent {
        try await client.send(APIRequest<AIConsentResponse>.get(Self.path)).value.consent
    }

    public func agree() async throws -> AIConsent {
        try await client.send(APIRequest<AIConsentResponse>.put(Self.path, body: Empty())).value.consent
    }

    public func withdraw() async throws -> AIConsent {
        try await client.send(APIRequest<AIConsentResponse>.delete(Self.path)).value.consent
    }

    private struct Empty: Encodable {}
}
