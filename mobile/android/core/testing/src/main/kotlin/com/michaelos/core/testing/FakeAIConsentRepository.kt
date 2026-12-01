package com.michaelos.core.testing

import com.michaelos.core.data.AIConsentRepository
import com.michaelos.core.model.AIConsent
import com.michaelos.core.model.AppError
import com.michaelos.core.model.Outcome

/** Holds one consent answer. [fail] makes the next calls fail, in order. */
class FakeAIConsentRepository(
    var granted: Boolean = true,
) : AIConsentRepository {
    private val failures = ArrayDeque<AppError>()
    var agreedCount = 0
        private set

    fun fail(vararg errors: AppError) {
        failures.clear()
        failures.addAll(errors)
    }

    override suspend fun consent(): Outcome<AIConsent> = change {}

    override suspend fun agree(): Outcome<AIConsent> =
        change {
            granted = true
            agreedCount += 1
        }

    override suspend fun withdraw(): Outcome<AIConsent> = change { granted = false }

    private fun change(apply: () -> Unit): Outcome<AIConsent> {
        failures.removeFirstOrNull()?.let { return Outcome.Failure(it) }
        apply()
        return Outcome.Success(AIConsent(granted, RECIPIENT, NOTE, if (granted) "2026-12-01T09:00:00.000Z" else null))
    }

    companion object {
        const val RECIPIENT = "Google, through the Gemini API."
        const val NOTE = "Google does not use it to train its models."
    }
}
