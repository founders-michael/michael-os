package com.michaelos.feature.assistant

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import com.michaelos.core.designsystem.component.MichaelButton
import com.michaelos.core.designsystem.component.MichaelButtonStyle
import com.michaelos.core.designsystem.component.MichaelOrb
import com.michaelos.core.designsystem.component.MichaelOrbSize
import com.michaelos.core.designsystem.theme.MichaelRadius
import com.michaelos.core.designsystem.theme.MichaelSpace
import com.michaelos.core.designsystem.theme.MichaelText
import com.michaelos.core.designsystem.theme.MichaelTextStyle
import com.michaelos.core.designsystem.theme.MichaelTheme

/** Before the first message reaches Michael: what is sent, who receives it, and what never is. The `AIConsent` mock. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AIConsentSheet(
    prompt: ConsentPrompt,
    onAgree: () -> Unit,
    onDecline: () -> Unit,
) {
    val colors = MichaelTheme.colors
    ModalBottomSheet(
        onDismissRequest = onDecline,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.solid,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MichaelSpace.screenGutter, vertical = MichaelSpace.md),
            verticalArrangement = Arrangement.spacedBy(MichaelSpace.lg),
        ) {
            MichaelOrb(MichaelOrbSize.Small)
            MichaelText(stringResource(R.string.consent_title), MichaelTextStyle.Title, colors.text, Modifier.semantics { heading() })
            MichaelText(stringResource(R.string.consent_intro), MichaelTextStyle.Body, colors.muted)
            Column(verticalArrangement = Arrangement.spacedBy(MichaelSpace.sm)) {
                Fact(stringResource(R.string.consent_sent_title), stringResource(R.string.consent_sent))
                Fact(stringResource(R.string.consent_recipient_title), "${prompt.terms.recipient} ${prompt.terms.recipientNote}")
                Fact(stringResource(R.string.consent_never_title), stringResource(R.string.consent_never))
            }
            MichaelText(stringResource(R.string.consent_withdraw), MichaelTextStyle.Caption, colors.muted)
            if (prompt.failed) MichaelText(stringResource(R.string.consent_failed), MichaelTextStyle.Caption, colors.danger)
            Column(verticalArrangement = Arrangement.spacedBy(MichaelSpace.sm)) {
                MichaelButton(
                    stringResource(R.string.consent_agree),
                    onAgree,
                    Modifier.fillMaxWidth().semantics { testTag = "consent.agree" },
                    enabled = !prompt.saving,
                )
                MichaelButton(
                    stringResource(R.string.consent_decline),
                    onDecline,
                    Modifier.fillMaxWidth(),
                    style = MichaelButtonStyle.Ghost,
                    enabled = !prompt.saving,
                )
            }
        }
    }
}

@Composable
private fun Fact(
    title: String,
    text: String,
) {
    val colors = MichaelTheme.colors
    Column(
        Modifier
            .fillMaxWidth()
            .background(colors.raise, RoundedCornerShape(MichaelRadius.card))
            .padding(MichaelSpace.md)
            .semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(MichaelSpace.xs),
    ) {
        MichaelText(title, MichaelTextStyle.Label, colors.muted)
        MichaelText(text, MichaelTextStyle.Body, colors.text)
    }
}
