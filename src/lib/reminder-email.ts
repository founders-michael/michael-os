import "server-only";

import { emailTheme } from "@/emails/theme";
import { MICHAEL_LOGO_PNG_BASE64 } from "@/emails/assets/michael-logo";
import { LOGO_CONTENT_ID, renderBrandedEmail, renderEmail, type EmailTemplateName, type EmailTemplateProps } from "@/emails/render";
import type { EmailCopy, EmailTemplateKey } from "@/emails/template-copy";
import { publishedEmailCopy } from "@/lib/email-copy-service";
import type { InlineAttachment } from "@/lib/email-sender";

/**
 * A template rendered for sending, in the words an admin published (or a
 * draft's, for a test send). The logo
 * travels inside the email as an inline attachment (`cid:`), so it shows in
 * every client without the app being publicly hosted and without remote-image
 * prompts. The logo is bundled as base64 (src/emails/assets/michael-logo.ts),
 * never read from disk.
 */
const LOGO: InlineAttachment = { filename: emailTheme.logo.file, content: MICHAEL_LOGO_PNG_BASE64, contentId: LOGO_CONTENT_ID };
const logo = { kind: "cid", contentId: LOGO_CONTENT_ID } as const;

export async function buildEmail<N extends EmailTemplateName>(name: N, props: EmailTemplateProps[N], draft?: EmailCopy) {
  const copy = draft ?? (await publishedEmailCopy())[name];
  return { ...await renderEmail(name, props, logo, copy), inline: [LOGO] };
}

/** An email of words and a button: announcements, support replies, account notices. */
export async function buildBrandedEmail(key: EmailTemplateKey, input: { greetingName: string | null; values: Record<string, string>; url: string; showUrl?: boolean; settingsUrl: string }, draft?: EmailCopy) {
  const copy = draft ?? (await publishedEmailCopy())[key];
  return { ...await renderBrandedEmail(key, { ...input, copy }, logo), inline: [LOGO] };
}
