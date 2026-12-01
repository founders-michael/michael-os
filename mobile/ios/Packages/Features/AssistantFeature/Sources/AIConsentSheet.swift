import DesignSystem
import Models
import SwiftUI

/// Before the first message reaches Michael: what is sent, who receives it, and what never is. The `AIConsent` mock.
struct AIConsentSheet: View {
    let prompt: ConsentPrompt
    let onAgree: () -> Void
    let onDecline: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MichaelSpace.lg) {
                MichaelOrb(activity: .idle, size: .small)
                    .accessibilityHidden(true)
                Text(String(localized: "consent.title", bundle: .module))
                    .michaelText(.title)
                    .foregroundStyle(Color.michael.text)
                    .accessibilityAddTraits(.isHeader)
                Text(String(localized: "consent.intro", bundle: .module))
                    .michaelText(.body)
                    .foregroundStyle(Color.michael.muted)
                VStack(spacing: MichaelSpace.sm) {
                    fact("consent.sent.title", String(localized: "consent.sent", bundle: .module))
                    fact("consent.recipient.title", "\(prompt.terms.recipient) \(prompt.terms.recipientNote)")
                    fact("consent.never.title", String(localized: "consent.never", bundle: .module))
                }
                Text(String(localized: "consent.withdraw", bundle: .module))
                    .michaelText(.caption)
                    .foregroundStyle(Color.michael.muted)
                if prompt.failed {
                    Text(String(localized: "consent.failed", bundle: .module))
                        .michaelText(.caption)
                        .foregroundStyle(Color.michael.danger)
                }
                VStack(spacing: MichaelSpace.sm) {
                    MichaelButton(String(localized: "consent.agree", bundle: .module), action: onAgree)
                        .disabled(prompt.saving)
                        .accessibilityIdentifier("consent.agree")
                    MichaelButton(String(localized: "consent.decline", bundle: .module), style: .ghost, action: onDecline)
                        .disabled(prompt.saving)
                }
            }
            .padding(MichaelSpace.screenGutter)
        }
        .background(MichaelBackground())
        .presentationDetents([.large])
        .interactiveDismissDisabled(prompt.saving)
    }

    private func fact(_ title: String.LocalizationValue, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: MichaelSpace.xs) {
            Text(String(localized: title, bundle: .module))
                .michaelText(.label)
                .foregroundStyle(Color.michael.muted)
            Text(text)
                .michaelText(.body)
                .foregroundStyle(Color.michael.text)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(MichaelSpace.md)
        .background(Color.michael.raise, in: RoundedRectangle(cornerRadius: MichaelRadius.card))
        .accessibilityElement(children: .combine)
    }
}
