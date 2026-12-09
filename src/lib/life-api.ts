import "server-only";

/** Shared pieces of the LifestyleOS core routes (PR 2 onward): the caller's local "today" and error mapping. */
import { localDateAt } from "@/lib/calendar-date";
import { DomainError } from "@/lib/domain-error";
import { getProfileForUser } from "@/lib/profile-service";
import { effectiveTimeZone } from "@/lib/time-zone";

export { readJson } from "@/lib/goal-api";

/** The user's own time zone and local date: every "overdue" and "upcoming" is judged on their clock (rule 8). */
export async function userClock(userId: string, now = new Date()) {
  const profile = await getProfileForUser(userId);
  const timeZone = effectiveTimeZone(profile?.timeZone);
  return { timeZone, today: localDateAt(timeZone, now) };
}

export function invalidRequest(message: string, fields?: unknown) {
  return Response.json({ error: message, code: "INVALID_REQUEST", ...(fields ? { fields } : {}) }, { status: 400 });
}

/** A DomainError keeps its status and code; anything else is logged by tag (no detail) and answered 500. */
export function lifeErrorResponse(error: unknown, tag: string, message: string) {
  if (error instanceof DomainError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
  console.error(`[${tag}] ${message}`);
  return Response.json({ error: message }, { status: 500 });
}
