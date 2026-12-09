/**
 * A refusal a LifestyleOS domain service raises on purpose (PR 2 onward): an HTTP status, a stable code for the
 * client and a user-facing message. Never carries internal detail; routes map it with `lifeErrorResponse`.
 */
export class DomainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
