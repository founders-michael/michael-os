import { readRazorpayEvent } from "@/lib/billing-model";
import { applyGatewayEvent } from "@/lib/billing-service";
import { webhookConfigured, webhookSignatureMatches } from "@/lib/billing-gateway";

export const instant = false;

const MAX_BODY = 256 * 1024;

/**
 * Razorpay's webhooks (Dashboard → Webhooks → this URL, with RAZORPAY_WEBHOOK_SECRET). No session: a delivery is
 * accepted only when its signature over the raw body matches. Each event is applied once; a retried delivery is
 * acknowledged without changing anything. An event we do not act on is acknowledged too, so it is not retried.
 */
export async function POST(request: Request) {
  if (!webhookConfigured()) return Response.json({ error: "Webhooks are not configured." }, { status: 503 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return Response.json({ error: "Too large." }, { status: 413 });
  const signature = request.headers.get("x-razorpay-signature") ?? "";
  if (!webhookSignatureMatches(raw, signature)) return Response.json({ error: "Signature does not match." }, { status: 400 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return Response.json({ error: "Not JSON." }, { status: 400 }); }
  const eventId = (request.headers.get("x-razorpay-event-id") ?? "").slice(0, 80);
  if (!/^[A-Za-z0-9_]+$/.test(eventId)) return Response.json({ error: "No event id." }, { status: 400 });
  const event = readRazorpayEvent(eventId, body);
  if (!event) return Response.json({ ok: true, applied: false });
  try {
    return Response.json({ ok: true, applied: await applyGatewayEvent(event) });
  } catch {
    console.error("[billing] A webhook could not be applied; Razorpay will retry it.");
    return Response.json({ error: "Not applied." }, { status: 500 });
  }
}
