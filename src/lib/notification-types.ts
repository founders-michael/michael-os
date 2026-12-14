import type { EmailTemplateKey } from "@/emails/template-copy";

/**
 * Everything LifestyleOS sends a person, and the channels it uses. An admin
 * can pause a type on one channel for everybody; each person's own settings
 * still apply on top. Pure: the senders, the console and the tests read this
 * one list.
 */
export type DeliveryChannelKey = "inApp" | "email";
export const CHANNEL_NAMES: Record<DeliveryChannelKey, string> = { inApp: "In app", email: "Email" };

export type NotificationTypeSpec = {
  key: string; name: string; trigger: string; channels: readonly DeliveryChannelKey[];
  /** The `Notification.kind` it writes in the bell. */
  kind: "TASK_REMINDER" | "HABIT_DIGEST" | "GOAL_DIGEST" | "CHECK_IN" | "PROACTIVE_ALERT" | "ANNOUNCEMENT" | null;
  template: EmailTemplateKey | null;
  /** Why it has no switch. */
  fixed?: string;
  /** What happens to one that falls due while it is paused. */
  whilePaused: string;
  sample: { title: string; body: string; link: string } | null;
};

const missed = "One that falls due while it is paused is not sent later.";
const types = [
  { key: "taskReminder", name: "Task reminders", trigger: "At the time someone set on a task.", channels: ["inApp", "email"], kind: "TASK_REMINDER", template: "taskReminder", whilePaused: missed, sample: { title: "Submit the quarterly tax form", body: "Reminder", link: "/tasks" } },
  { key: "habitDigest", name: "Habit nudges", trigger: "Morning or evening, at the time each person chose.", channels: ["inApp", "email"], kind: "HABIT_DIGEST", template: "habitDigest", whilePaused: missed, sample: { title: "Today's habits: 3 to do", body: "Your habits for today", link: "/habits" } },
  { key: "goalDigest", name: "Goal check-ins", trigger: "Daily, weekly or monthly, as each person chose.", channels: ["inApp", "email"], kind: "GOAL_DIGEST", template: "goalDigest", whilePaused: missed, sample: { title: "Your goals: 3 in progress", body: "This week's check-in", link: "/goals" } },
  { key: "checkIn", name: "Accountability check-ins", trigger: "Evening or weekly, for people who turned them on.", channels: ["inApp"], kind: "CHECK_IN", template: null, whilePaused: missed, sample: { title: "Your evening check-in", body: "4 tasks completed today. See what moved and what's next.", link: "/check-in" } },
  { key: "proactiveAlert", name: "Proactive alerts", trigger: "Once a day, when one of the seven alert rules finds something.", channels: ["inApp"], kind: "PROACTIVE_ALERT", template: null, whilePaused: missed, sample: { title: "Two events overlap tomorrow", body: "Move one while there is still time.", link: "/calendar" } },
  { key: "announcement", name: "Announcements", trigger: "When an admin sends one from this screen.", channels: ["inApp", "email"], kind: "ANNOUNCEMENT", template: "announcement", whilePaused: "Announcements wait, and go out when it is switched on again.", sample: { title: "Plan your month in a minute", body: "Month planning now splits each goal into weeks you can keep.", link: "/" } },
  { key: "emailVerification", name: "Email verification", trigger: "When someone signs up, or signs in before verifying.", channels: ["email"], kind: null, template: "emailVerification", fixed: "Nobody could finish signing up without it.", whilePaused: "", sample: null },
  { key: "supportReply", name: "Support answers", trigger: "When an admin answers a ticket.", channels: ["email"], kind: null, template: "supportReply", fixed: "An admin sends each one by hand.", whilePaused: "", sample: null },
] as const satisfies readonly NotificationTypeSpec[];

export type NotificationTypeKey = (typeof types)[number]["key"];
export const NOTIFICATION_TYPES: ReadonlyArray<NotificationTypeSpec & { key: NotificationTypeKey }> = types;

/** One switch per pausable type and channel: "taskReminder.email". True sends. */
export type PausableType = "taskReminder" | "habitDigest" | "goalDigest" | "checkIn" | "proactiveAlert" | "announcement";
export type NotificationSwitches = Record<string, boolean>;
export const switchKey = (type: PausableType, channel: DeliveryChannelKey) => `${type}.${channel}`;
export const SWITCH_DEFAULTS: NotificationSwitches = Object.fromEntries(NOTIFICATION_TYPES.flatMap((type) => (type.fixed ? [] : type.channels.map((channel) => [`${type.key}.${channel}`, true] as const))));

/** Stored values, read leniently: an unknown key is dropped, a missing one sends. */
export function readSwitches(values: unknown): NotificationSwitches {
  const stored = values && typeof values === "object" ? values as Record<string, unknown> : {};
  return Object.fromEntries(Object.keys(SWITCH_DEFAULTS).map((key) => [key, typeof stored[key] === "boolean" ? stored[key] : true]));
}

export const sends = (switches: NotificationSwitches, type: PausableType, channel: DeliveryChannelKey) => switches[switchKey(type, channel)] !== false;
