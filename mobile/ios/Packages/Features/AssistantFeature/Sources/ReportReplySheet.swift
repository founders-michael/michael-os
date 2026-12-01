import DesignSystem
import Models
import SwiftUI

/// The `ReportReply` mock: the reply quoted, what is wrong with it, an optional note, and Send report.
struct ReportReplySheet: View {
    @Bindable var model: ReportModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                if model.phase == .sent { sent } else { form }
            }
            .background(MichaelBackground())
            .navigationTitle(String(localized: "report.title", bundle: .module))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if model.phase != .sent {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(String(localized: "report.cancel", bundle: .module)) { dismiss() }
                    }
                }
            }
        }
        .presentationDetents([.large])
        .interactiveDismissDisabled(model.phase == .sending)
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: MichaelSpace.lg) {
            Text(model.target.reply)
                .michaelText(.body)
                .foregroundStyle(Color.michael.muted)
                .lineLimit(4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(MichaelSpace.md)
                .background(Color.michael.raise, in: RoundedRectangle(cornerRadius: MichaelRadius.card))
            Text(String(localized: "report.reason", bundle: .module))
                .michaelText(.heading)
                .foregroundStyle(Color.michael.text)
                .accessibilityAddTraits(.isHeader)
            VStack(spacing: MichaelSpace.xs) {
                ForEach(ReplyReport.Reason.allCases, id: \.self) { reason in
                    reasonRow(reason)
                }
            }
            Text(String(localized: "report.note", bundle: .module))
                .michaelText(.label)
                .foregroundStyle(Color.michael.muted)
            TextField(String(localized: "report.note", bundle: .module), text: $model.note, axis: .vertical)
                .lineLimit(3...6)
                .michaelText(.body)
                .michaelFieldFrame()
            Text(String(localized: "report.disclosure", bundle: .module))
                .michaelText(.caption)
                .foregroundStyle(Color.michael.muted)
            if model.failure != nil {
                Text(String(localized: "report.failed", bundle: .module))
                    .michaelText(.caption)
                    .foregroundStyle(Color.michael.danger)
            }
            MichaelButton(String(localized: "report.send", bundle: .module)) { _Concurrency.Task { await model.send() } }
                .disabled(!model.canSend)
        }
        .padding(MichaelSpace.screenGutter)
    }

    private func reasonRow(_ reason: ReplyReport.Reason) -> some View {
        let picked = model.reason == reason
        return Button {
            model.reason = reason
        } label: {
            HStack(spacing: MichaelSpace.md) {
                Image(systemName: picked ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(picked ? Color.michael.accent : Color.michael.faint)
                    .accessibilityHidden(true)
                Text(Self.label(reason)).michaelText(.body).foregroundStyle(Color.michael.text)
                Spacer()
            }
            .padding(.vertical, MichaelSpace.sm)
            .frame(minHeight: MichaelSize.checkTouch)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? [.isSelected] : [])
    }

    private var sent: some View {
        VStack(alignment: .leading, spacing: MichaelSpace.lg) {
            Text(String(localized: "report.sent.title", bundle: .module))
                .michaelText(.title)
                .foregroundStyle(Color.michael.text)
                .accessibilityAddTraits(.isHeader)
            Text(String(localized: "report.sent.body", bundle: .module))
                .michaelText(.body)
                .foregroundStyle(Color.michael.muted)
            MichaelButton(String(localized: "report.done", bundle: .module)) { dismiss() }
        }
        .padding(MichaelSpace.screenGutter)
    }

    static func label(_ reason: ReplyReport.Reason) -> String {
        switch reason {
        case .wrong: String(localized: "report.reason.wrong", bundle: .module)
        case .offensive: String(localized: "report.reason.offensive", bundle: .module)
        case .falseSaveClaim: String(localized: "report.reason.falseSave", bundle: .module)
        case .other: String(localized: "report.reason.other", bundle: .module)
        }
    }
}
