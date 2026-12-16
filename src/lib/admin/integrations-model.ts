import type { DisconnectableIntegration } from "@/lib/admin/platform-settings-model";
import type { ServiceKey } from "@/lib/service-checks-model";

/**
 * The integrations LifestyleOS uses, and those it has no connection to yet.
 * Keys live in the environment and change with a deploy: the console can test
 * one, record that a rotation started, and switch some off, but it never
 * receives or shows a key. Pure.
 */
export type Integration = {
  key: string; name: string; category: string; description: string;
  /** Set in the environment when the integration is configured. */
  env: readonly string[];
  /** The one masked on screen; null when its last characters would give something away (a URL). */
  secretEnv: string | null;
  service: ServiceKey | null;
  disconnect: DisconnectableIntegration | null;
  rotate: { where: string; url: string | null; also?: string } | null;
  /** What people notice while it is off. */
  without: string;
};

export const INTEGRATIONS: readonly Integration[] = [
  { key: "resend", name: "Resend", category: "Email", description: "Verification links, reminders, digests.", env: ["RESEND_API_KEY", "EMAIL_FROM"], secretEnv: "RESEND_API_KEY", service: "email", disconnect: "resend", rotate: { where: "Resend → API Keys", url: "https://resend.com/api-keys" }, without: "No email is sent: new accounts cannot verify their address, and reminders arrive in the app only." },
  { key: "engine", name: "Michael's engine", category: "Michael", description: "The Python service that runs every chat turn. The model provider's key lives there, not here.", env: ["INTELLIGENCE_SERVICE_URL", "INTELLIGENCE_SERVICE_TOKEN"], secretEnv: "INTELLIGENCE_SERVICE_TOKEN", service: "engine", disconnect: null, rotate: { where: "a new random token of 32+ characters", url: null, also: "Set the same value in services/intelligence, then deploy both." }, without: "Michael cannot answer. Use the kill switch in Platform Settings to pause it." },
  { key: "planner", name: "Planner", category: "Planning", description: "The solver that schedules sessions around a person's calendar.", env: ["PLANNER_SERVICE_URL", "PLANNER_SERVICE_TOKEN"], secretEnv: "PLANNER_SERVICE_TOKEN", service: "planner", disconnect: "planner", rotate: { where: "a new random token of 32+ characters", url: null, also: "Set the same value in services/planner, then deploy both." }, without: "Planning and replanning say they are unavailable. Saved sessions stay in the calendar." },
  { key: "google", name: "Google sign-in", category: "Sign-in", description: "Continue with Google, on the web and the apps.", env: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], secretEnv: "GOOGLE_CLIENT_SECRET", service: null, disconnect: "google", rotate: { where: "Google Cloud → APIs & Services → Credentials", url: "https://console.cloud.google.com/apis/credentials" }, without: "The button disappears and Google sign-ins are refused." },
  { key: "github", name: "GitHub sign-in", category: "Sign-in", description: "Continue with GitHub.", env: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"], secretEnv: "GITHUB_CLIENT_SECRET", service: null, disconnect: "github", rotate: { where: "GitHub → Settings → Developer settings → OAuth Apps", url: "https://github.com/settings/developers" }, without: "The button disappears and GitHub sign-ins are refused." },
  { key: "upstash", name: "Upstash Redis", category: "Infrastructure", description: "Shared cache and rate limits.", env: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"], secretEnv: "UPSTASH_REDIS_REST_TOKEN", service: "cache", disconnect: null, rotate: { where: "Upstash → Redis → REST API", url: "https://console.upstash.com/redis" }, without: "Reads go straight to the database. Set REDIS_ENABLED=false to turn it off." },
  { key: "neon", name: "Neon PostgreSQL", category: "Infrastructure", description: "The database.", env: ["DATABASE_URL"], secretEnv: null, service: "database", disconnect: null, rotate: { where: "Neon → Roles → Reset password", url: "https://console.neon.tech", also: "Update DATABASE_URL in every environment that uses this role at the same time." }, without: "Nothing works without it, so it cannot be disconnected here." },
  { key: "razorpay", name: "Razorpay", category: "Billing", description: "Takes payment for paid plans: checkout, renewals by UPI Autopay or card mandate, and the webhooks that keep subscriptions right.", env: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"], secretEnv: "RAZORPAY_KEY_SECRET", service: null, disconnect: null, rotate: { where: "Razorpay Dashboard → Account & Settings → API Keys", url: "https://dashboard.razorpay.com/app/website-app-settings/api-keys", also: "Set the webhook (Dashboard → Webhooks) to /api/billing/webhook with the same RAZORPAY_WEBHOOK_SECRET." }, without: "Paid plans cannot be bought, and people already paying stay on their plan until its period ends; renewals are not heard." },
  { key: "scheduler", name: "Scheduler (cron)", category: "Infrastructure", description: "Calls the job endpoint every 1 to 5 minutes with a shared secret.", env: ["CRON_SECRET"], secretEnv: "CRON_SECRET", service: null, disconnect: null, rotate: { where: "a new random secret of 32+ characters", url: null, also: "The host's cron must send the same value." }, without: "Nothing is sent on time. Pause single jobs in Background Jobs instead." },
];

export const NOT_CONNECTED = [
  { key: "push", name: "Push notifications", category: "Messaging", needs: "Needs APNs and FCM keys, device-token storage and a sender." },
  { key: "sms", name: "SMS", category: "Messaging", needs: "Needs a provider with a DLT-registered sender ID for India." },
  { key: "analytics", name: "Product analytics", category: "Insight", needs: "Nothing for now: engagement is computed from the product's own records." },
  { key: "monitoring", name: "Monitoring (APM)", category: "Insight", needs: "Needs a vendor that receives request metrics: latency percentiles, request rate and logs." },
] as const;

export type IntegrationState = "connected" | "unchecked" | "disconnected" | "failing" | "not_configured";

/**
 * "Connected" needs proof: a live check (`answering`) or, where there is none,
 * the last test. A key that is only present is "unchecked".
 */
export function integrationState(input: { configured: boolean; disconnected: boolean; lastTestOk: boolean | null; answering: boolean | null }): IntegrationState {
  if (!input.configured) return "not_configured";
  if (input.disconnected) return "disconnected";
  const proof = input.answering ?? input.lastTestOk;
  return proof === null ? "unchecked" : proof ? "connected" : "failing";
}

/**
 * What an OAuth token endpoint says about the client when it is sent a code
 * that cannot be valid: a wrong client is named as such, and any complaint
 * about the code means the client itself was accepted.
 */
export function judgeOAuthProbe(error: string | null): { ok: boolean; detail: string } {
  if (error === "invalid_client" || error === "unauthorized_client" || error === "incorrect_client_credentials") return { ok: false, detail: "The provider does not accept this client ID and secret." };
  if (error === "invalid_grant" || error === "bad_verification_code" || error === "redirect_uri_mismatch" || error === "invalid_request") return { ok: true, detail: "The provider accepts this client ID and secret." };
  return { ok: false, detail: "The provider answered in a way this check does not recognise." };
}
