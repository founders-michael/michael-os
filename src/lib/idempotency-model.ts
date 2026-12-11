import { createHash } from "node:crypto";

/**
 * E7 (PR 3, Feature F): the pure half of retry-safe writes. A client that may retry a create (the chat's draft
 * Save, an approved scenario) sends an `Idempotency-Key`; the server reserves it with a hash of the request body
 * (idempotency.ts). These helpers define a valid key and the body hash, so the reservation and the tests agree.
 */
export { IDEMPOTENCY_HEADER } from "@/lib/idempotency-header";
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,100}$/;
/** A pending reservation older than this is reported as stuck rather than waited on. */
export const IDEMPOTENCY_PENDING_MS = 2 * 60 * 1000;
/** Rows older than this are pruned by the reminder job. */
export const IDEMPOTENCY_RETENTION_DAYS = 7;

export type IdempotencyDecision =
  | { action: "run" }
  | { action: "replay"; status: number; body: unknown }
  | { action: "refuse"; status: 409 | 422; code: "IDEMPOTENCY_IN_PROGRESS" | "IDEMPOTENCY_UNFINISHED" | "IDEMPOTENCY_KEY_REUSED"; message: string };

export function validIdempotencyKey(value: string | null): value is string {
  return typeof value === "string" && IDEMPOTENCY_KEY_PATTERN.test(value);
}

/** JSON with object keys sorted at every level, so the same body always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

export function requestHash(body: unknown) {
  return createHash("sha256").update(canonicalJson(body)).digest("hex");
}

/**
 * What to do when a key is already reserved: replay a finished response for the same operation and body; refuse
 * a different operation or body (a client bug or a reused key); refuse a reservation still running, with a
 * message that never invites a blind second save. A reservation pending past IDEMPOTENCY_PENDING_MS is no longer
 * running: its outcome was never recorded (the process stopped, or the result could not be stored), so it gets its
 * own code, IDEMPOTENCY_UNFINISHED, rather than "still being saved" for the rest of the retention window.
 */
export function decideExisting(existing: { operation: string; requestHash: string; responseStatus: number | null; responseBody: unknown; createdAt: Date }, operation: string, hash: string, now = new Date()): IdempotencyDecision {
  if (existing.operation !== operation || existing.requestHash !== hash) {
    return { action: "refuse", status: 422, code: "IDEMPOTENCY_KEY_REUSED", message: "This request was already used for something else. Nothing was saved." };
  }
  if (existing.responseStatus !== null) return { action: "replay", status: existing.responseStatus, body: existing.responseBody };
  if (now.getTime() - existing.createdAt.getTime() > IDEMPOTENCY_PENDING_MS) {
    return { action: "refuse", status: 409, code: "IDEMPOTENCY_UNFINISHED", message: "An earlier attempt to save this did not finish, so it may or may not have been saved. Check whether it was saved before trying again." };
  }
  return { action: "refuse", status: 409, code: "IDEMPOTENCY_IN_PROGRESS", message: "This is still being saved. Wait a moment before trying again." };
}
