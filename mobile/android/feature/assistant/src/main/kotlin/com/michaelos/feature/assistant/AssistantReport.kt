package com.michaelos.feature.assistant

import androidx.lifecycle.viewModelScope
import com.michaelos.core.model.AppError
import com.michaelos.core.model.Outcome
import com.michaelos.core.model.ReplyReport
import com.michaelos.core.model.ReplyReportReason
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Report a reply (S9): a reason, an optional note, then the report goes to the team. Nothing is sent until Send. */
data class ReportUiState(
    val reply: String,
    val message: String?,
    val conversationId: String?,
    val reason: ReplyReportReason? = null,
    val note: String = "",
    val sending: Boolean = false,
    val sent: Boolean = false,
    val failure: AppError? = null,
) {
    val canSend: Boolean get() = reason != null && !sending && !sent && note.length <= NOTE_LIMIT

    companion object {
        const val NOTE_LIMIT = 1000
    }
}

/** Opens the sheet for one of Michael's replies, with the message before it, as the user saw them. */
fun AssistantViewModel.startReport(entryId: String) {
    val entries = content?.entries ?: return
    val index = entries.indexOfFirst { it.id == entryId }
    val reply = entries.getOrNull(index) as? ChatEntry.Michael ?: return
    val message = (entries.getOrNull(index - 1) as? ChatEntry.User)?.text
    mutableReport.value = ReportUiState(ReplyFormat.plain(reply.reply.lines), message, conversationId)
}

fun AssistantViewModel.pickReportReason(reason: ReplyReportReason) = mutableReport.update { it?.copy(reason = reason) }

fun AssistantViewModel.editReportNote(note: String) = mutableReport.update { it?.copy(note = note) }

fun AssistantViewModel.closeReport() {
    if (report.value?.sending != true) mutableReport.value = null
}

fun AssistantViewModel.sendReport() {
    val state = report.value ?: return
    val reason = state.reason ?: return
    if (!state.canSend) return
    mutableReport.update { it?.copy(sending = true, failure = null) }
    val note = state.note.trim().ifEmpty { null }
    viewModelScope.launch {
        val outcome = repositories.assistant.report(ReplyReport(reason, state.reply, state.conversationId, note, state.message))
        mutableReport.update {
            when (outcome) {
                is Outcome.Success -> it?.copy(sending = false, sent = true)
                is Outcome.Failure -> it?.copy(sending = false, failure = outcome.error)
            }
        }
    }
}
