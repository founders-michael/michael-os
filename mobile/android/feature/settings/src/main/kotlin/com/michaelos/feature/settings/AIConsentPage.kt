package com.michaelos.feature.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.michaelos.core.data.AIConsentRepository
import com.michaelos.core.designsystem.component.ErrorBanner
import com.michaelos.core.designsystem.component.FailureStateView
import com.michaelos.core.designsystem.component.MichaelButton
import com.michaelos.core.designsystem.component.MichaelButtonStyle
import com.michaelos.core.designsystem.component.MichaelCard
import com.michaelos.core.designsystem.theme.MichaelSpace
import com.michaelos.core.designsystem.theme.MichaelText
import com.michaelos.core.designsystem.theme.MichaelTextStyle
import com.michaelos.core.designsystem.theme.MichaelTheme
import com.michaelos.core.model.AIConsent
import com.michaelos.core.model.AppError
import com.michaelos.core.model.Outcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import javax.inject.Inject

data class AIConsentUiState(
    val consent: AIConsent? = null,
    val loadFailure: AppError? = null,
    val saving: Boolean = false,
    val failure: AppError? = null,
)

/** Consent to AI processing: the server's answer, and Agree or Withdraw. Nothing is optimistic. */
@HiltViewModel
class AIConsentViewModel
    @Inject
    constructor(
        private val consents: AIConsentRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(AIConsentUiState())
        val uiState: StateFlow<AIConsentUiState> = mutableState.asStateFlow()

        init {
            load()
        }

        fun load() {
            mutableState.update { it.copy(loadFailure = null) }
            viewModelScope.launch {
                when (val outcome = consents.consent()) {
                    is Outcome.Success -> mutableState.update { it.copy(consent = outcome.value) }
                    is Outcome.Failure -> mutableState.update { it.copy(loadFailure = outcome.error) }
                }
            }
        }

        fun agree() = change { consents.agree() }

        fun withdraw() = change { consents.withdraw() }

        private fun change(work: suspend () -> Outcome<AIConsent>) {
            if (uiState.value.saving) return
            mutableState.update { it.copy(saving = true, failure = null) }
            viewModelScope.launch {
                when (val outcome = work()) {
                    is Outcome.Success -> mutableState.update { it.copy(saving = false, consent = outcome.value) }
                    is Outcome.Failure -> mutableState.update { it.copy(saving = false, failure = outcome.error) }
                }
            }
        }
    }

/** Who receives what Michael reads, whether the user agreed, and Agree or Withdraw. */
@Composable
internal fun AIConsentPage(
    onBack: () -> Unit,
    viewModel: AIConsentViewModel = hiltViewModel(),
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val colors = MichaelTheme.colors
    SettingsPageFrame(stringResource(R.string.settings_ai), onBack) {
        val consent = state.consent
        val loadFailure = state.loadFailure
        when {
            loadFailure != null -> {
                FailureStateView(loadFailure.message(), viewModel::load, Modifier.align(Alignment.Center))
            }

            consent == null -> {
                Loading()
            }

            else -> {
                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = MichaelSpace.screenGutter, vertical = MichaelSpace.md),
                    verticalArrangement = Arrangement.spacedBy(MichaelSpace.md),
                ) {
                    MichaelText(stringResource(R.string.settings_ai_intro), MichaelTextStyle.Body, colors.muted)
                    MichaelCard {
                        Column(
                            Modifier.fillMaxWidth().padding(MichaelSpace.md).semantics(mergeDescendants = true) {},
                            verticalArrangement = Arrangement.spacedBy(MichaelSpace.xs),
                        ) {
                            MichaelText(stringResource(R.string.settings_ai_recipient), MichaelTextStyle.Label, colors.muted)
                            MichaelText("${consent.recipient} ${consent.recipientNote}", MichaelTextStyle.Body, colors.text)
                        }
                    }
                    MichaelText(consentStatus(consent), MichaelTextStyle.Body, colors.text)
                    state.failure?.let { ErrorBanner(it.message()) }
                    if (consent.granted) {
                        MichaelButton(
                            stringResource(R.string.settings_ai_withdraw),
                            viewModel::withdraw,
                            Modifier.fillMaxWidth(),
                            style = MichaelButtonStyle.Secondary,
                            enabled = !state.saving,
                        )
                        MichaelText(stringResource(R.string.settings_ai_withdraw_note), MichaelTextStyle.Caption, colors.muted)
                    } else {
                        MichaelButton(
                            stringResource(R.string.settings_ai_agree),
                            viewModel::agree,
                            Modifier.fillMaxWidth(),
                            enabled = !state.saving,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun consentStatus(consent: AIConsent): String {
    val grantedAt = consent.grantedAt?.takeIf { consent.granted } ?: return stringResource(R.string.settings_ai_not_granted)
    val date =
        runCatching {
            DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).format(Instant.parse(grantedAt).atZone(ZoneId.systemDefault()))
        }.getOrNull() ?: return stringResource(R.string.settings_ai_not_granted)
    return stringResource(R.string.settings_ai_granted, date)
}
