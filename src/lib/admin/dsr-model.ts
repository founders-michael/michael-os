/**
 * The steps of a data subject request. Pure.
 *
 *   RECEIVED ─verify→ VERIFIED ─approve→ APPROVED ─complete→ COMPLETED      (export, rectification)
 *                              └approve→ SCHEDULED ─complete→ COMPLETED     (deletion, after the grace period)
 *   any open status ─reject→ REJECTED
 */
export type DsrKind = "EXPORT" | "DELETION" | "RECTIFICATION";
export type DsrStatus = "RECEIVED" | "VERIFIED" | "APPROVED" | "SCHEDULED" | "COMPLETED" | "REJECTED";
export type DsrAction = "verify" | "approve" | "complete" | "reject";

export type DsrTransition = { ok: true; status: DsrStatus } | { ok: false; message: string };

const OPEN: readonly DsrStatus[] = ["RECEIVED", "VERIFIED", "APPROVED", "SCHEDULED"];

export function nextDsrStatus(request: { kind: DsrKind; status: DsrStatus; scheduledFor: Date | null }, action: DsrAction, now: Date): DsrTransition {
  if (!OPEN.includes(request.status)) return { ok: false, message: "This request is closed." };
  switch (action) {
    case "reject":
      return { ok: true, status: "REJECTED" };
    case "verify":
      return request.status === "RECEIVED" ? { ok: true, status: "VERIFIED" } : { ok: false, message: "Only a received request can be verified." };
    case "approve":
      if (request.status !== "VERIFIED") return { ok: false, message: "Verify the requester's identity before approving." };
      return { ok: true, status: request.kind === "DELETION" ? "SCHEDULED" : "APPROVED" };
    case "complete":
      if (request.kind === "DELETION") {
        if (request.status !== "SCHEDULED") return { ok: false, message: "A deletion must be approved and scheduled first." };
        if (!request.scheduledFor || request.scheduledFor > now) return { ok: false, message: "The grace period has not ended. The user can still withdraw the request." };
        return { ok: true, status: "COMPLETED" };
      }
      return request.status === "APPROVED" ? { ok: true, status: "COMPLETED" } : { ok: false, message: "Approve the request first." };
  }
}

/** Days until a deadline (negative when overdue), for the queue's SLA column. */
export function daysUntil(deadline: Date, now: Date) {
  return Math.ceil((deadline.getTime() - now.getTime()) / 86_400_000);
}
