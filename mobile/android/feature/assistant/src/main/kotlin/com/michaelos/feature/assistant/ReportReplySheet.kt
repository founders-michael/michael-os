package com.michaelos.feature.assistant

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import com.michaelos.core.designsystem.component.MichaelButton
import com.michaelos.core.designsystem.component.MichaelButtonStyle
import com.michaelos.core.designsystem.component.michaelFieldFrame
import com.michaelos.core.designsystem.theme.MichaelRadius
import com.michaelos.core.designsystem.theme.MichaelSize
import com.michaelos.core.designsystem.theme.MichaelSpace
import com.michaelos.core.designsystem.theme.MichaelText
import com.michaelos.core.designsystem.theme.MichaelTextStyle
import com.michaelos.core.designsystem.theme.MichaelTheme
import com.michaelos.core.model.ReplyReportReason

/** The `ReportReply` mock: the reply quoted, what is wrong with it, an optional note, and Send report. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReportReplySheet(
    state: ReportUiState,
    viewModel: AssistantViewModel,
) {
    val colors = MichaelTheme.colors
    ModalBottomSheet(
        onDismissRequest = viewModel::closeReport,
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
            if (state.sent) {
                MichaelText(
                    stringResource(R.string.report_sent_title),
                    MichaelTextStyle.Title,
                    colors.text,
                    Modifier.semantics { heading() },
                )
                MichaelText(stringResource(R.string.report_sent_body), MichaelTextStyle.Body, colors.muted)
                MichaelButton(stringResource(R.string.report_done), viewModel::closeReport, Modifier.fillMaxWidth())
            } else {
                ReportForm(state, viewModel)
            }
        }
    }
}

@Composable
private fun ReportForm(
    state: ReportUiState,
    viewModel: AssistantViewModel,
) {
    val colors = MichaelTheme.colors
    MichaelText(stringResource(R.string.report_title), MichaelTextStyle.Title, colors.text, Modifier.semantics { heading() })
    MichaelText(
        state.reply,
        MichaelTextStyle.Body,
        colors.muted,
        Modifier.fillMaxWidth().background(colors.raise, RoundedCornerShape(MichaelRadius.card)).padding(MichaelSpace.md),
        maxLines = QUOTE_LINES,
    )
    MichaelText(stringResource(R.string.report_reason), MichaelTextStyle.Heading, colors.text, Modifier.semantics { heading() })
    Column {
        ReplyReportReason.entries.forEach { reason ->
            val picked = state.reason == reason
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = MichaelSize.checkTouch)
                    .selectable(picked, role = Role.RadioButton) { viewModel.pickReportReason(reason) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(picked, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = colors.accent))
                MichaelText(stringResource(reason.label), MichaelTextStyle.Body, colors.text, Modifier.padding(start = MichaelSpace.md))
            }
        }
    }
    val noteLabel = stringResource(R.string.report_note)
    MichaelText(noteLabel, MichaelTextStyle.Label, colors.muted)
    BasicTextField(
        value = state.note,
        onValueChange = viewModel::editReportNote,
        minLines = 3,
        textStyle = MichaelTextStyle.Body.textStyle.copy(color = colors.text),
        cursorBrush = SolidColor(colors.accent),
        modifier = Modifier.michaelFieldFrame().semantics { contentDescription = noteLabel },
        decorationBox = { inner -> Box { inner() } },
    )
    MichaelText(stringResource(R.string.report_disclosure), MichaelTextStyle.Caption, colors.muted)
    if (state.failure != null) MichaelText(stringResource(R.string.report_failed), MichaelTextStyle.Caption, colors.danger)
    MichaelButton(stringResource(R.string.report_send), viewModel::sendReport, Modifier.fillMaxWidth(), enabled = state.canSend)
    MichaelButton(
        stringResource(R.string.report_cancel),
        viewModel::closeReport,
        Modifier.fillMaxWidth(),
        style = MichaelButtonStyle.Ghost,
        enabled = !state.sending,
    )
}

private val ReplyReportReason.label: Int
    get() =
        when (this) {
            ReplyReportReason.WRONG -> R.string.report_reason_wrong
            ReplyReportReason.OFFENSIVE -> R.string.report_reason_offensive
            ReplyReportReason.FALSE_SAVE_CLAIM -> R.string.report_reason_false_save
            ReplyReportReason.OTHER -> R.string.report_reason_other
        }

private const val QUOTE_LINES = 4
