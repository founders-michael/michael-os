import "server-only";

import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { consumeAdminRateLimit } from "@/lib/admin/rate-limit";

/**
 * Shared by the personal billing routes: who is asking (LifestyleOS access required) and the limit on starting
 * or changing a subscription, which costs a gateway call each time.
 */
export async function billingUser(): Promise<{ userId: string } | { response: Response }> {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return { response: Response.json({ error: "Sign in to manage your plan.", code: "UNAUTHENTICATED" }, { status: 401 }) };
  return { userId };
}

const CHANGES = { limit: 10, windowSeconds: 60 };

/** Null while within ten plan changes a minute; otherwise the 429 to send. */
export async function billingRateLimited(userId: string) {
  const decision = await consumeAdminRateLimit(`billing:${userId}`, CHANGES);
  if (decision.allowed) return null;
  return Response.json({ error: "Too many tries. Wait a minute and try again.", code: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(decision.retryAfterSeconds) } });
}
