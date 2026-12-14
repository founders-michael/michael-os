/**
 * A refusal an admin route reports as-is: a status, a stable code the console
 * reads, and a message safe to show. Anything else becomes a generic 500.
 */
export class AdminError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "AdminError";
  }
}

export const adminRefusal = {
  unauthenticated: () => new AdminError(401, "ADMIN_UNAUTHENTICATED", "Sign in to use the admin console."),
  notAdmin: () => new AdminError(403, "ADMIN_REQUIRED", "This account has no admin access."),
  mfaRequired: () => new AdminError(403, "ADMIN_MFA_REQUIRED", "Confirm your authenticator code to continue."),
  permission: (permission: string) => new AdminError(403, "ADMIN_PERMISSION_DENIED", `Your role does not include ${permission}.`),
  rateLimited: (retryAfterSeconds: number) => new AdminError(429, "ADMIN_RATE_LIMITED", `Too many requests. Try again in ${retryAfterSeconds} seconds.`, retryAfterSeconds),
  invalid: (message = "The request was not valid.") => new AdminError(400, "ADMIN_INVALID_REQUEST", message),
  notFound: (what = "That record") => new AdminError(404, "ADMIN_NOT_FOUND", `${what} was not found.`),
  conflict: (message: string) => new AdminError(409, "ADMIN_CONFLICT", message),
};
