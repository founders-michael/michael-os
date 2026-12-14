import { createElement, type ComponentType } from "react";
import { render } from "@react-email/render";
import TaskReminderEmail, { type TaskReminderEmailProps } from "@/emails/task-reminder";
import GoalDigestEmail, { goalDigestTitle, type GoalDigestEmailProps } from "@/emails/goal-digest";
import HabitDigestEmail, { habitDigestTitle, type HabitDigestEmailProps } from "@/emails/habit-digest";
import BrandedEmail from "@/emails/branded";
import { emailTheme } from "@/emails/theme";
import { emailTemplateSpec, fillCopy, type EmailCopy, type EmailTemplateKey } from "@/emails/template-copy";
import type { LogoSource } from "@/emails/types";

/**
 * Every email template, by name: its component and its subject line. Adding a
 * template is one entry here plus its file; sending, previews and tests pick
 * it up from this table.
 */
type WithoutLogo<P> = Omit<P, "logo">;
export const emailTemplates = {
  taskReminder: { component: TaskReminderEmail, subject: (p: WithoutLogo<TaskReminderEmailProps>) => `Reminder: ${p.title}` },
  goalDigest: { component: GoalDigestEmail, subject: (p: WithoutLogo<GoalDigestEmailProps>) => `${p.periodLabel}'s goal check-in: ${goalDigestTitle(p).replace("Your goals: ", "")}` },
  habitDigest: { component: HabitDigestEmail, subject: (p: WithoutLogo<HabitDigestEmailProps>) => habitDigestTitle(p) },
} as const;

export type EmailTemplateName = keyof typeof emailTemplates;
export type EmailTemplateProps = {
  taskReminder: WithoutLogo<TaskReminderEmailProps>;
  goalDigest: WithoutLogo<GoalDigestEmailProps>;
  habitDigest: WithoutLogo<HabitDigestEmailProps>;
};

/** The logo's content id when it travels as an inline attachment (`cid:` in the HTML). */
export const LOGO_CONTENT_ID = "michael-logo";

/** What each template's `{{variables}}` stand for, from the same props its details are drawn from. */
const copyValues: { [N in EmailTemplateName]: (props: EmailTemplateProps[N]) => Record<string, string> } = {
  taskReminder: (p) => ({ taskTitle: p.title, reminderTime: p.reminderLabel }),
  goalDigest: (p) => ({ headline: goalDigestTitle(p), periodLabel: p.periodLabel }),
  habitDigest: (p) => ({ headline: habitDigestTitle(p), dayLabel: p.dayLabel }),
};

export const greetingValue = (name: string | null | undefined) => name?.trim() || "there";

/**
 * Subject, HTML and plain text for one email. The caller decides where the
 * logo comes from, and passes the published copy when an admin has edited it.
 */
export async function renderEmail<N extends EmailTemplateName>(name: N, props: EmailTemplateProps[N], logo: LogoSource, published?: EmailCopy | null) {
  const template = emailTemplates[name];
  const copy = published ? fillCopy(published, { firstName: greetingValue(props.greetingName), ...copyValues[name](props) }) : undefined;
  // The table pairs each name with its own props type; TypeScript cannot follow that through the generic.
  const component = template.component as unknown as ComponentType<Record<string, unknown>>;
  const element = createElement(component, { ...(props as Record<string, unknown>), logo, ...(copy ? { copy } : {}) });
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  const subject = copy?.subject || (template.subject as (p: EmailTemplateProps[N]) => string)(props).slice(0, 200);
  return { subject, html, text };
}

/** An email that is only words and a button (branded.tsx): its published copy, or the catalogue's default. */
export async function renderBrandedEmail(key: EmailTemplateKey, input: { copy?: EmailCopy | null; greetingName: string | null; values: Record<string, string>; url: string; showUrl?: boolean; settingsUrl: string }, logo: LogoSource) {
  const spec = emailTemplateSpec(key);
  const copy = fillCopy(input.copy ?? spec.defaults, { firstName: greetingValue(input.greetingName), ...input.values });
  const element = createElement(BrandedEmail, { kind: spec.kind, copy, url: input.url, showUrl: input.showUrl, greetingName: input.greetingName, settingsUrl: input.settingsUrl, logo });
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject: copy.subject, html, text };
}

export { emailTheme };
