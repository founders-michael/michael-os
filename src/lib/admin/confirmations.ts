import { z } from "zod";

/**
 * What a sensitive admin action must carry: a reason (stored in its audit
 * row), and for a destructive one the exact phrase the admin typed. The
 * dialog and the route both take the phrase from here, so the server checks
 * the same words the admin was asked to type. Pure.
 */

export const reasonSchema = z.string().trim().min(8, "Give a reason of at least 8 characters.").max(500, "Keep the reason under 500 characters.");

export const confirmPhrases = {
  bulkSuspend: (count: number) => `SUSPEND ${count} ${count === 1 ? "USER" : "USERS"}`,
  suspend: () => "SUSPEND",
  disableFeature: (key: string) => `DISABLE ${key.toUpperCase()}`,
  disableTool: (key: string) => `DISABLE ${key.toUpperCase()}`,
  purgeMemories: () => "PURGE MEMORIES",
  deleteFlag: (key: string) => `DELETE ${key.toUpperCase()}`,
  pauseNotification: (name: string) => `PAUSE ${name.toUpperCase()}`,
  disconnectIntegration: (name: string) => `DISCONNECT ${name.toUpperCase()}`,
  maintenance: (on: boolean) => (on ? "ENABLE MAINTENANCE" : "DISABLE MAINTENANCE"),
  readOnly: (on: boolean) => (on ? "ENABLE READ ONLY" : "DISABLE READ ONLY"),
  signups: (open: boolean) => (open ? "OPEN SIGN-UPS" : "CLOSE SIGN-UPS"),
  michaelSwitch: (on: boolean) => (on ? "RESUME MICHAEL" : "PAUSE MICHAEL"),
  connectIntegration: (name: string) => `CONNECT ${name.toUpperCase()}`,
  rollback: (version: number) => `ROLLBACK TO V${version}`,
  purge: (what: string) => `PURGE ${what.toUpperCase()}`,
  removeAdmin: () => "REMOVE ADMIN",
  revokeSessions: () => "REVOKE SESSIONS",
  deleteAccount: () => "DELETE ACCOUNT",
  retirePlan: (key: string) => `RETIRE ${key.toUpperCase()}`,
  deletePlan: (key: string) => `DELETE ${key.toUpperCase()}`,
} as const;

/** Compared after trimming and ignoring case, so a stray space or caps lock is not a refusal. */
export function phraseMatches(typed: string | undefined | null, expected: string) {
  return typeof typed === "string" && typed.trim().toUpperCase() === expected.toUpperCase();
}
