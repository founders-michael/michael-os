import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { readRazorpayEvent, type BillingInterval, type GatewayEvent } from "@/lib/billing-model";

/**
 * The payment gateway, behind one interface. Razorpay is used only through its server SDK; card, UPI and bank
 * details never reach this server (Razorpay's checkout collects them). Keys live in the environment:
 *
 *   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET   — Dashboard → Account & Settings → API Keys
 *   RAZORPAY_WEBHOOK_SECRET                — Dashboard → Webhooks, for /api/billing/webhook
 *
 * Without keys, a development server uses the test gateway: checkout is a dialog in the app, no money moves and
 * nothing leaves this machine. It is never used in production (`VERCEL_ENV=production` or a production build
 * without BILLING_TEST_GATEWAY=on), where paid plans then say they are not open yet.
 */

export type GatewayName = "razorpay" | "test";

export type CreatedSubscription = { gatewayId: string };

export interface PaymentGateway {
  name: GatewayName;
  /** The public key the browser's checkout needs; null for the test gateway. */
  checkoutKey: string | null;
  /** The gateway's plan for one exact price. Prices are never edited at the gateway: a new price is a new plan. */
  createPlan(input: { planKey: string; planName: string; interval: BillingInterval; amountPaise: number }): Promise<string>;
  /** A subscription the person then approves in checkout. `startAt` delays the first charge (a trial, or a plan change). */
  createSubscription(input: { gatewayPlanId: string; totalCount: number; startAt: Date | null; expireBy: Date; notes: Record<string, string> }): Promise<CreatedSubscription>;
  cancelSubscription(gatewayId: string, atCycleEnd: boolean): Promise<void>;
  /** The subscription as the gateway has it now, for catching up when a webhook was missed. Null when it cannot say. */
  fetchSubscription(gatewayId: string): Promise<GatewayEvent["subscription"]>;
  /** Checkout's proof that this person approved this subscription. */
  verifyCheckout(input: { gatewaySubscriptionId: string; paymentId: string; signature: string }): boolean;
}

const set = (name: string) => (process.env[name] ?? "").trim().length > 0;

export const razorpayConfigured = () => set("RAZORPAY_KEY_ID") && set("RAZORPAY_KEY_SECRET");

/** Whether this server may stand in a pretend gateway. Never in production, and never beside real keys. */
export function testGatewayAllowed() {
  if (razorpayConfigured() || process.env.VERCEL_ENV === "production") return false;
  if (process.env.BILLING_TEST_GATEWAY === "off") return false;
  return process.env.NODE_ENV !== "production" || process.env.BILLING_TEST_GATEWAY === "on";
}

/** HMAC-SHA256 in hex, compared in constant time: Razorpay's checkout and webhook signatures. */
export function signatureMatches(message: string, signature: string, secret: string) {
  if (!secret || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

/** A webhook delivery is Razorpay's when its signature over the raw body matches the webhook secret. */
export const webhookSignatureMatches = (rawBody: string, signature: string) => signatureMatches(rawBody, signature, process.env.RAZORPAY_WEBHOOK_SECRET ?? "");
export const webhookConfigured = () => set("RAZORPAY_WEBHOOK_SECRET");

let client: Razorpay | null = null;
const razorpay = () => (client ??= new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID!, key_secret: process.env.RAZORPAY_KEY_SECRET! }));
const unix = (date: Date) => Math.floor(date.getTime() / 1000);

const RAZORPAY: PaymentGateway = {
  name: "razorpay",
  get checkoutKey() { return process.env.RAZORPAY_KEY_ID ?? null; },
  async createPlan(input) {
    const plan = await razorpay().plans.create({
      period: input.interval === "MONTHLY" ? "monthly" : "yearly", interval: 1,
      item: { name: `${input.planName} (${input.interval === "MONTHLY" ? "monthly" : "yearly"})`.slice(0, 120), amount: input.amountPaise, currency: "INR", description: "LifestyleOS plan, GST included" },
      notes: { plan: input.planKey },
    });
    return plan.id;
  },
  async createSubscription(input) {
    const created = await razorpay().subscriptions.create({
      plan_id: input.gatewayPlanId, total_count: input.totalCount, customer_notify: 1, expire_by: unix(input.expireBy), notes: input.notes,
      ...(input.startAt ? { start_at: unix(input.startAt) } : {}),
    });
    return { gatewayId: created.id };
  },
  async cancelSubscription(gatewayId, atCycleEnd) {
    await razorpay().subscriptions.cancel(gatewayId, atCycleEnd);
  },
  async fetchSubscription(gatewayId) {
    const found = await razorpay().subscriptions.fetch(gatewayId);
    return readRazorpayEvent("fetch", { event: "subscription.fetched", payload: { subscription: { entity: found } } })?.subscription ?? null;
  },
  verifyCheckout(input) {
    return signatureMatches(`${input.paymentId}|${input.gatewaySubscriptionId}`, input.signature, process.env.RAZORPAY_KEY_SECRET ?? "");
  },
};

const TEST: PaymentGateway = {
  name: "test",
  checkoutKey: null,
  async createPlan(input) { return `test_plan_${input.planKey}_${randomUUID().slice(0, 8)}`; },
  async createSubscription() { return { gatewayId: `test_sub_${randomUUID().replaceAll("-", "").slice(0, 18)}` }; },
  async cancelSubscription() {},
  async fetchSubscription() { return null; },
  verifyCheckout() { return false; },
};

/** The gateway new subscriptions use, or null when paid plans cannot be bought on this server. */
export function billingGateway(): PaymentGateway | null {
  if (razorpayConfigured()) return RAZORPAY;
  return testGatewayAllowed() ? TEST : null;
}

/** The gateway an existing subscription was made with, to cancel it there. */
export function gatewayNamed(name: string): PaymentGateway | null {
  if (name === "razorpay") return razorpayConfigured() ? RAZORPAY : null;
  return name === "test" ? TEST : null;
}

/** Whether the Razorpay keys answer: lists one plan. For the Integrations screen's test. */
export async function probeRazorpay(): Promise<{ ok: boolean; detail: string }> {
  if (!razorpayConfigured()) return { ok: false, detail: "RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are not set." };
  try {
    await razorpay().plans.all({ count: 1 });
    return { ok: true, detail: webhookConfigured() ? "Razorpay accepts these keys." : "Razorpay accepts these keys, but RAZORPAY_WEBHOOK_SECRET is not set, so renewals and failures are not heard." };
  } catch {
    return { ok: false, detail: "Razorpay refused these keys, or could not be reached." };
  }
}
