package com.michaelos.core.data

import com.michaelos.core.model.AIConsent
import com.michaelos.core.model.AIConsentResponse
import com.michaelos.core.model.Outcome
import com.michaelos.core.network.ApiClient
import com.michaelos.core.network.ApiRequest
import com.michaelos.core.network.EmptyBody
import javax.inject.Inject

/** The user's consent to AI processing, read and changed by the chat and Settings. */
interface AIConsentRepository {
    suspend fun consent(): Outcome<AIConsent>

    suspend fun agree(): Outcome<AIConsent>

    suspend fun withdraw(): Outcome<AIConsent>
}

class RemoteAIConsentRepository
    @Inject
    constructor(
        private val client: ApiClient,
    ) : AIConsentRepository {
        override suspend fun consent(): Outcome<AIConsent> = client.send(ApiRequest.get<AIConsentResponse>(PATH)).value().map { it.consent }

        override suspend fun agree(): Outcome<AIConsent> =
            client
                .send(
                    ApiRequest.put<AIConsentResponse, EmptyBody>(PATH, EmptyBody),
                ).value()
                .map {
                    it.consent
                }

        override suspend fun withdraw(): Outcome<AIConsent> =
            client.send(ApiRequest.delete<AIConsentResponse>(PATH)).value().map { it.consent }

        private companion object {
            const val PATH = "/api/account/ai-consent"
        }
    }
