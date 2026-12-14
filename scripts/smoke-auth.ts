/**
 * Creates a signed-in test account for smoke scripts under strict email
 * verification.
 *
 * Sign-up no longer returns a session: the address must be verified first. A
 * smoke script cannot click an email link, so this signs up through the real
 * endpoint, marks the throwaway user verified in the (disposable) database,
 * then signs in through the real endpoint. The returned Response is the
 * sign-in's, so callers read its status and Set-Cookie exactly as they read
 * the sign-up's before.
 */
import type { PrismaClient } from "../src/generated/prisma/client";

/** A production server limits sign-ups and sign-ins per address; wait as long as it asks, three times at most. */
async function patient(send: () => Promise<Response>, attempts = 3): Promise<Response> {
  const response = await send();
  if (response.status !== 429 || attempts <= 1) return response;
  const seconds = Number(response.headers.get("x-retry-after") ?? response.headers.get("retry-after")) || 10;
  await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
  return patient(send, attempts - 1);
}

type SignUpBody = { name: string; email: string; password: string; callbackURL?: string };

export async function smokeSignUp(base: string, prisma: PrismaClient, body: SignUpBody, options: { aiConsent?: boolean } = {}): Promise<Response> {
  const headers = { "content-type": "application/json", origin: base };
  const signUp = await patient(() => fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers, body: JSON.stringify(body) }));
  if (!signUp.ok) return signUp;
  await prisma.user.update({ where: { email: body.email.toLowerCase() }, data: { emailVerified: true } });
  const signIn = await patient(() => fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST", headers,
    body: JSON.stringify({ email: body.email, password: body.password, ...(body.callbackURL ? { callbackURL: body.callbackURL } : {}) }),
  }));
  // Chat and suggestions refuse an account that has not agreed to AI processing, so smoke accounts agree through
  // the real endpoint unless the script is testing that refusal. A server without AI configured answers 503; the
  // account then simply has no consent.
  if (signIn.ok && options.aiConsent !== false) {
    const cookie = signIn.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; ");
    await fetch(`${base}/api/account/ai-consent`, { method: "PUT", headers: { origin: base, cookie } });
  }
  return signIn;
}
