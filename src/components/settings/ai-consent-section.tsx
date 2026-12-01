"use client";

import { useId, useState } from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import type { AiConsentDto } from "@/lib/ai-consent-service";

/** Gives or withdraws consent to send data to Michael's AI provider. Waits for the server: the chat obeys only what is stored. */
export default function AiConsentSection({ initialConsent, timeZone }: { initialConsent: AiConsentDto; timeZone: string }) {
  const id = useId();
  const [consent, setConsent] = useState(initialConsent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function change(method: "PUT" | "DELETE") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/ai-consent", { method });
      const body = await response.json().catch(() => ({})) as { consent?: AiConsentDto; error?: string };
      if (!response.ok || !body.consent) throw new Error(body.error || "We couldn't change your AI consent. Please try again.");
      setConsent(body.consent);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn't change your AI consent. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="settings-section" aria-labelledby={`${id}-heading`}>
    <div className="settings-section-heading">
      <span className="settings-section-icon"><ShieldCheck size={17} aria-hidden="true" /></span>
      <div><h2 id={`${id}-heading`}>AI processing</h2><p>Your message and the data Michael reads to answer it are sent to an AI model. Who receives it: {consent.recipient} {consent.recipientNote}</p></div>
    </div>
    <p className="m-muted" role="status">{consent.granted && consent.grantedAt
      ? `You agreed on ${new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone }).format(new Date(consent.grantedAt))}.`
      : "You haven't agreed. Michael asks before your first message; everything else works without it."}</p>
    {error && <p className="m-ai-consent-error" role="alert">{error}</p>}
    <div className="settings-save-row">
      {consent.granted
        ? <button type="button" className="m-btn m-btn-g" disabled={busy} onClick={() => void change("DELETE")}>{busy && <LoaderCircle size={15} className="my-day-spin" aria-hidden="true" />}Withdraw consent</button>
        : <button type="button" className="m-btn m-btn-p" disabled={busy} onClick={() => void change("PUT")}>{busy && <LoaderCircle size={15} className="my-day-spin" aria-hidden="true" />}Agree</button>}
    </div>
  </section>;
}
