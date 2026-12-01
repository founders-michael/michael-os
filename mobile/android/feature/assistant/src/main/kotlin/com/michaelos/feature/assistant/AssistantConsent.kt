package com.michaelos.feature.assistant

import androidx.lifecycle.viewModelScope
import com.michaelos.core.model.Outcome
import kotlinx.coroutines.launch

// Consent to AI processing (Apple 5.1.2(i)). The server refuses a message until the user agrees, so nothing is sent
// to the model before they have: the refused message waits, and is sent once they agree.

internal suspend fun AssistantViewModel.askConsent(message: String) {
    when (val terms = repositories.consent.consent()) {
        is Outcome.Success -> update { it.copy(turn = null, consent = ConsentPrompt(message, terms.value)) }
        is Outcome.Failure -> finishTurn(ChatFailure.refused(terms.error, message, clock.instant()))
    }
}

fun AssistantViewModel.agreeToAI() {
    val prompt = content?.consent ?: return
    if (prompt.saving) return
    update { it.copy(consent = it.consent?.copy(saving = true, failed = false)) }
    viewModelScope.launch {
        when (repositories.consent.agree()) {
            is Outcome.Success -> {
                update { it.copy(consent = null) }
                send(prompt.message)
            }

            is Outcome.Failure -> {
                update { it.copy(consent = it.consent?.copy(saving = false, failed = true)) }
            }
        }
    }
}

/** Not now: the message goes back to the composer and nothing is sent. */
fun AssistantViewModel.declineAI() {
    val prompt = content?.consent ?: return
    if (prompt.saving) return
    type(prompt.message)
    update { it.copy(consent = null) }
}
