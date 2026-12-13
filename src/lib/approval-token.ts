import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * E7 (PR 3, Feature F): one approval lifecycle for consequential writes Michael proposes. The server issues a
 * token when it shows a preview; the user's explicit confirmation sends it back; the write runs only if the token
 * verifies for the same purpose, the same user and within its lifetime, and only once (its nonce is reserved as
 * an idempotency key by the caller, idempotency.ts). The token carries the exact payload that was previewed, so
 * what is written is what was shown — never a body the client rebuilt.
 *
 * Calendar plans keep their own token (planning-approval-token.ts), the first instance of this pattern; new
 * purposes use this module. Server-only: never import it from a client component.
 */
export const APPROVAL_PURPOSES = ["scenario-commit"] as const;
export type ApprovalPurpose = (typeof APPROVAL_PURPOSES)[number];

/** The longest any approval may stay valid. A purpose may choose a shorter lifetime. */
export const MAX_APPROVAL_LIFETIME_MS = 15 * 60 * 1000;
const MAX_TOKEN_LENGTH = 50_000;

type Envelope<T> = { v: 1; purpose: ApprovalPurpose; userId: string; nonce: string; issuedAt: number; expiresAt: number; payload: T };
export type VerifiedApproval<T> = { payload: T; nonce: string; expiresAt: number };

function signingKey(purpose: ApprovalPurpose) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("APPROVAL_NOT_CONFIGURED");
  // One key per purpose, so a token for one action can never verify for another.
  return createHmac("sha256", secret).update(`michaelos:approval:${purpose}:v1`).digest();
}

function sign(purpose: ApprovalPurpose, encoded: string) {
  return createHmac("sha256", signingKey(purpose)).update(encoded).digest("base64url");
}

export function issueApprovalToken<T>(input: { purpose: ApprovalPurpose; userId: string; payload: T; lifetimeMs?: number; now?: number }) {
  const now = input.now ?? Date.now();
  const lifetime = Math.min(input.lifetimeMs ?? MAX_APPROVAL_LIFETIME_MS, MAX_APPROVAL_LIFETIME_MS);
  const nonce = randomUUID();
  const envelope: Envelope<T> = { v: 1, purpose: input.purpose, userId: input.userId, nonce, issuedAt: now, expiresAt: now + lifetime, payload: input.payload };
  const encoded = Buffer.from(JSON.stringify(envelope)).toString("base64url");
  if (encoded.length > MAX_TOKEN_LENGTH) throw new Error("APPROVAL_PAYLOAD_TOO_LARGE");
  return { token: `${encoded}.${sign(input.purpose, encoded)}`, nonce, expiresAt: new Date(envelope.expiresAt).toISOString() };
}

/**
 * The payload, if the token is intact, for this purpose and this user, and still valid. `parse` re-validates the
 * payload's shape (a Zod parse), so even a correctly signed token cannot carry an unexpected body. Null for any
 * failure, without saying which: a caller answers every refusal the same way.
 */
export function verifyApprovalToken<T>(
  token: string, expected: { purpose: ApprovalPurpose; userId: string; now?: number }, parse: (payload: unknown) => T | null,
): VerifiedApproval<T> | null {
  const now = expected.now ?? Date.now();
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return null;
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return null;
  let expectedSignature: string;
  try { expectedSignature = sign(expected.purpose, encoded); }
  catch { return null; }
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expectedSignature);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  let envelope: Envelope<unknown>;
  try {
    const bytes = Buffer.from(encoded, "base64url");
    if (bytes.toString("base64url") !== encoded) return null;
    envelope = JSON.parse(bytes.toString("utf8")) as Envelope<unknown>;
  } catch { return null; }
  if (!envelope || envelope.v !== 1 || envelope.purpose !== expected.purpose || envelope.userId !== expected.userId) return null;
  if (typeof envelope.nonce !== "string" || !/^[0-9a-f-]{36}$/.test(envelope.nonce)) return null;
  if (!Number.isSafeInteger(envelope.expiresAt) || !Number.isSafeInteger(envelope.issuedAt)) return null;
  if (envelope.expiresAt <= now || envelope.expiresAt - envelope.issuedAt > MAX_APPROVAL_LIFETIME_MS || envelope.issuedAt > now + 60_000) return null;
  const payload = parse(envelope.payload);
  if (payload === null) return null;
  return { payload, nonce: envelope.nonce, expiresAt: envelope.expiresAt };
}

/** The idempotency key that makes an approved write happen at most once (idempotency.ts reserves it). */
export function approvalIdempotencyKey(nonce: string) {
  return `approval_${nonce.replaceAll("-", "")}`;
}
