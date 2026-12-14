import type { EmailKind } from "@/emails/theme";

/**
 * The words of every MichaelOS email, as an admin may edit them: subject,
 * preheader, heading, body and button. What each email adds by itself (a
 * task's details, the list of habits) is not editable and always present, and
 * the button's address is set by the code that sends it, so an edit can change
 * how an email reads but never where it leads or whose data it carries. Pure:
 * the sender, the editor and the tests read the same list.
 */
export type EmailCopy = { subject: string; preheader: string; heading: string; body: string; ctaLabel: string };
export const EMAIL_COPY_LIMITS: Record<keyof EmailCopy, number> = { subject: 200, preheader: 200, heading: 200, body: 4000, ctaLabel: 60 };

export type EmailVariable = { name: string; description: string; sample: string };

export const EMAIL_CATEGORIES = ["Account", "Reminders", "Planning", "Announcements", "Support", "Billing"] as const;
export type EmailCategory = (typeof EMAIL_CATEGORIES)[number];

export type EmailTemplateSpec = {
  key: string; name: string; category: EmailCategory; kind: EmailKind;
  /** When it goes out. */
  trigger: string;
  /** Whether LifestyleOS sends it today. The others are ready, but nothing triggers them yet. */
  live: boolean;
  /** What the email adds under the body by itself. */
  adds?: string;
  variables: readonly EmailVariable[];
  defaults: EmailCopy;
};

const firstName: EmailVariable = { name: "firstName", description: "The person's preferred or first name; “there” when none is saved", sample: "Asha" };

const templates = [
  {
    key: "welcome", name: "Welcome", category: "Account", kind: "account", live: false, trigger: "After someone finishes setting up LifestyleOS.",
    variables: [firstName],
    defaults: { subject: "Welcome to MichaelOS, {{firstName}}", preheader: "Three small steps to a calmer week.", heading: "Welcome, {{firstName}}", body: "It is good to have you here.\n\nAdd the tasks on your mind, choose one goal that matters this month, and let Michael find time for both.", ctaLabel: "Open my day" },
  },
  {
    key: "emailVerification", name: "Email verification", category: "Account", kind: "account", live: true, trigger: "When someone signs up, or signs in before verifying.", adds: "The verification link in full, and how long it stays valid",
    variables: [firstName, { name: "expiresIn", description: "How long the link works", sample: "1 hour" }],
    defaults: { subject: "Verify your email for MichaelOS", preheader: "Confirm your address to finish setting up.", heading: "Verify your email", body: "Hi {{firstName}},\n\nConfirm this is your email address to finish setting up MichaelOS.\n\nThe link works once and expires in {{expiresIn}}. If you didn't create a MichaelOS account, you can ignore this email.", ctaLabel: "Verify email" },
  },
  {
    key: "passwordReset", name: "Password reset", category: "Account", kind: "account", live: false, trigger: "When someone asks to reset their password. The reset flow is not built yet.", adds: "The reset link in full",
    variables: [firstName, { name: "expiresIn", description: "How long the link works", sample: "1 hour" }],
    defaults: { subject: "Reset your MichaelOS password", preheader: "The link works once.", heading: "Reset your password", body: "Hi {{firstName}},\n\nUse the button to choose a new password. The link works once and expires in {{expiresIn}}.\n\nIf you didn't ask for this, you can ignore this email and your password stays the same.", ctaLabel: "Choose a new password" },
  },
  {
    key: "dailyBriefing", name: "Daily briefing", category: "Planning", kind: "planning", live: false, trigger: "Each morning. The briefing is shown in the app today, not emailed.",
    variables: [firstName, { name: "dayLabel", description: "The day, on the person's clock", sample: "Monday, 14 Dec" }, { name: "taskCount", description: "How many tasks are due", sample: "4" }],
    defaults: { subject: "Your day: {{dayLabel}}", preheader: "{{taskCount}} tasks due today.", heading: "Good morning, {{firstName}}", body: "You have {{taskCount}} tasks due today. Open My Day for what comes first.", ctaLabel: "Open my day" },
  },
  {
    key: "taskReminder", name: "Task reminder", category: "Reminders", kind: "task", live: true, trigger: "At the time someone set on a task.", adds: "Due date, reminder time, priority, repeat, goals and the first lines of the task's notes",
    variables: [firstName, { name: "taskTitle", description: "The task's title", sample: "Submit the quarterly tax form" }, { name: "reminderTime", description: "The reminder's time and zone", sample: "09:00 (Asia/Kolkata)" }],
    defaults: { subject: "Reminder: {{taskTitle}}", preheader: "Reminder: {{taskTitle}}", heading: "{{taskTitle}}", body: "Hi {{firstName}}, here's the reminder you set.", ctaLabel: "Open task" },
  },
  {
    key: "habitDigest", name: "Habit reminder", category: "Reminders", kind: "habit", live: true, trigger: "Morning or evening, at the time each person chose.", adds: "The habits, with their time and streak",
    variables: [firstName, { name: "headline", description: "How many are left", sample: "Today's habits: 3 to do" }, { name: "dayLabel", description: "The day, on the person's clock", sample: "Monday, 14 Dec" }],
    defaults: { subject: "{{headline}}", preheader: "{{headline}}", heading: "{{headline}}", body: "Hi {{firstName}}, here's what's on for {{dayLabel}}.", ctaLabel: "Open habits" },
  },
  {
    key: "habitStreak", name: "Habit streak", category: "Reminders", kind: "habit", live: false, trigger: "When a streak reaches a milestone. Streaks are shown in the app today.",
    variables: [firstName, { name: "habitName", description: "The habit's title", sample: "Morning walk" }, { name: "streakDays", description: "Days in a row", sample: "30" }],
    defaults: { subject: "{{streakDays}} days of {{habitName}}", preheader: "A streak worth noticing.", heading: "{{streakDays}} days in a row", body: "{{firstName}}, you have kept up {{habitName}} for {{streakDays}} days. Keep the next one small and it stays easy.", ctaLabel: "Open habits" },
  },
  {
    key: "goalDigest", name: "Goal check-in", category: "Reminders", kind: "goal", live: true, trigger: "Daily, weekly or monthly, as each person chose.", adds: "Every active goal: progress, target date, milestones and next step",
    variables: [firstName, { name: "headline", description: "How many goals are in progress", sample: "Your goals: 3 in progress" }, { name: "periodLabel", description: "Today, This week or This month", sample: "This week" }],
    defaults: { subject: "{{periodLabel}}'s goal check-in", preheader: "{{headline}}", heading: "{{headline}}", body: "Hi {{firstName}}, here's where your goals stand, and the next step for each.", ctaLabel: "Open goals" },
  },
  {
    key: "goalMilestone", name: "Goal milestone", category: "Planning", kind: "goal", live: false, trigger: "When a milestone is completed. Milestones are shown in the app today.",
    variables: [firstName, { name: "goalName", description: "The goal's title", sample: "Run a half marathon" }, { name: "milestoneName", description: "The milestone's title", sample: "Run 15 km without stopping" }],
    defaults: { subject: "Milestone reached: {{milestoneName}}", preheader: "One step closer to {{goalName}}.", heading: "Milestone reached", body: "Well done, {{firstName}}. “{{milestoneName}}” is complete, and “{{goalName}}” is one step closer.", ctaLabel: "See the next step" },
  },
  {
    key: "weeklySummary", name: "Weekly summary", category: "Planning", kind: "planning", live: false, trigger: "Sunday evening. The weekly review is shown in the app today.",
    variables: [firstName, { name: "completedCount", description: "Tasks completed in the week", sample: "18" }, { name: "weekLabel", description: "The week", sample: "7–13 Dec" }],
    defaults: { subject: "Your week: {{completedCount}} tasks done", preheader: "A look back at {{weekLabel}}.", heading: "Your week, {{weekLabel}}", body: "{{firstName}}, you completed {{completedCount}} tasks this week. Open the review to see what moved and what to carry forward.", ctaLabel: "Open the review" },
  },
  {
    key: "scheduleConflict", name: "Schedule conflict", category: "Planning", kind: "planning", live: false, trigger: "When two events overlap. It arrives as an in-app alert today.",
    variables: [firstName, { name: "dayLabel", description: "The day of the overlap", sample: "Tuesday, 15 Dec" }],
    defaults: { subject: "Two things at once on {{dayLabel}}", preheader: "Your calendar has an overlap.", heading: "Your calendar overlaps", body: "{{firstName}}, two events overlap on {{dayLabel}}. Move one while there is still time.", ctaLabel: "Open calendar" },
  },
  {
    key: "subscriptionConfirmation", name: "Subscription confirmation", category: "Billing", kind: "billing", live: false, trigger: "After a payment. There is no payment gateway yet.",
    variables: [firstName, { name: "planName", description: "The plan", sample: "Pro" }, { name: "amount", description: "What was charged, with GST", sample: "₹699" }, { name: "renewsOn", description: "The next renewal date", sample: "14 Jan 2027" }],
    defaults: { subject: "You're on {{planName}}", preheader: "Your receipt and renewal date.", heading: "You're on {{planName}}", body: "Thank you, {{firstName}}. We charged {{amount}}, including GST. Your plan renews on {{renewsOn}}; you can cancel any time before then.", ctaLabel: "See my plan" },
  },
  {
    key: "paymentFailure", name: "Payment failure", category: "Billing", kind: "billing", live: false, trigger: "When a renewal fails. There is no payment gateway yet.",
    variables: [firstName, { name: "planName", description: "The plan", sample: "Pro" }, { name: "retryOn", description: "When we try again", sample: "17 Dec 2026" }],
    defaults: { subject: "We couldn't renew {{planName}}", preheader: "Update your payment method to keep your plan.", heading: "Your payment didn't go through", body: "Hi {{firstName}},\n\nWe couldn't renew {{planName}}. We will try again on {{retryOn}}. Nothing you have saved is affected.", ctaLabel: "Update payment method" },
  },
  {
    key: "announcement", name: "Announcement", category: "Announcements", kind: "news", live: true, trigger: "When an admin sends an announcement by email, to people who asked for product news.",
    variables: [firstName, { name: "title", description: "The announcement's title", sample: "Plan your month in a minute" }, { name: "message", description: "The announcement's text", sample: "Month planning now splits each goal into weeks you can keep." }, { name: "buttonLabel", description: "The announcement's button", sample: "Try it" }],
    defaults: { subject: "{{title}}", preheader: "{{title}}", heading: "{{title}}", body: "Hi {{firstName}},\n\n{{message}}", ctaLabel: "{{buttonLabel}}" },
  },
  {
    key: "supportReply", name: "Support reply", category: "Support", kind: "support", live: true, trigger: "When an admin answers a support ticket.", adds: "The ticket number in the subject line",
    variables: [firstName, { name: "ticketSubject", description: "What the ticket is about", sample: "Reminders arrive twice" }, { name: "reply", description: "The admin's answer", sample: "Thanks for the details. We found the cause and it is fixed now." }],
    defaults: { subject: "Re: {{ticketSubject}}", preheader: "An answer from MichaelOS support.", heading: "{{ticketSubject}}", body: "Hi {{firstName}},\n\n{{reply}}\n\nJust reply to this email if it isn't solved.", ctaLabel: "Open MichaelOS" },
  },
] as const satisfies readonly EmailTemplateSpec[];

export type EmailTemplateKey = (typeof templates)[number]["key"];
export const EMAIL_TEMPLATES: ReadonlyArray<EmailTemplateSpec & { key: EmailTemplateKey }> = templates;
export const EMAIL_TEMPLATE_KEYS = templates.map((template) => template.key) as [EmailTemplateKey, ...EmailTemplateKey[]];

export function emailTemplateSpec(key: EmailTemplateKey) {
  return EMAIL_TEMPLATES.find((template) => template.key === key)!;
}

const VARIABLE = /\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g;

/** Every `{{…}}` in the copy that this email does not have; publishing refuses them, or a person would see the braces. */
export function unknownVariables(copy: EmailCopy, spec: Pick<EmailTemplateSpec, "variables">) {
  const known = new Set(spec.variables.map((variable) => variable.name));
  const found = new Set<string>();
  for (const text of Object.values(copy)) for (const match of text.matchAll(VARIABLE)) if (!known.has(match[1]!)) found.add(match[1]!);
  return [...found];
}

/** Braces that are not a variable: `{{first name}}`, `{{name`. */
export function brokenBraces(copy: EmailCopy) {
  return Object.values(copy).some((text) => /\{\{|\}\}/.test(text.replaceAll(VARIABLE, "")));
}

/**
 * Puts the values in. One pass, so a value that itself contains `{{…}}` (a
 * task's title can) is shown as written and never expanded.
 */
export function fillCopy(copy: EmailCopy, values: Record<string, string>): EmailCopy {
  const fill = (text: string) => text.replaceAll(VARIABLE, (_, name: string) => values[name] ?? "");
  return { subject: fill(copy.subject).replace(/\s+/g, " ").trim().slice(0, 200), preheader: fill(copy.preheader), heading: fill(copy.heading), body: fill(copy.body), ctaLabel: fill(copy.ctaLabel) };
}

export function sampleValues(spec: Pick<EmailTemplateSpec, "variables">) {
  return Object.fromEntries(spec.variables.map((variable) => [variable.name, variable.sample]));
}
