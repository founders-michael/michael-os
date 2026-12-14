import { Link, Text } from "@react-email/components";
import { EmailLayout, Paragraphs } from "@/emails/components";
import { emailTheme, type EmailKind } from "@/emails/theme";
import type { EmailBase, FilledCopy } from "@/emails/types";

/**
 * An email that is only words and a button: announcements, support replies,
 * account and billing notices. The published copy is the whole content; the
 * address comes from the code that sends it.
 */
export type BrandedEmailProps = EmailBase & {
  kind: EmailKind;
  copy: FilledCopy;
  url: string;
  /** Also prints the address itself, for a link the person must be able to copy (verification). */
  showUrl?: boolean;
};

export default function BrandedEmail({ kind, copy, url, showUrl, ...base }: BrandedEmailProps) {
  const theme = emailTheme.kinds[kind];
  return <EmailLayout kind={kind} preview={copy.preheader} title={copy.heading} base={{ ...base, copy }} action={{ label: copy.ctaLabel, href: url }}>
    <Paragraphs text={copy.body} />
    {showUrl && <Text style={{ margin: 0, color: emailTheme.colors.muted, fontSize: 13, lineHeight: "20px", wordBreak: "break-all" }}>If the button doesn&apos;t work, paste this into your browser: <Link href={url} style={{ color: theme.accent }}>{url}</Link></Text>}
  </EmailLayout>;
}
