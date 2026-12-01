"use client";

import { useState } from "react";
import Link from "next/link";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import type { AiConsentDto } from "@/lib/ai-consent-service";

/**
 * The one-time step before Michael reads anything (Apple 5.1.2(i)): who receives the data and what is sent. The
 * server refuses chat and suggestions without it, so agreeing waits for the server's answer rather than assuming it.
 */
export default function AiConsentPrompt({ consent, onAgreed }: { consent: AiConsentDto; onAgreed: (consent: AiConsentDto) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function agree() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/ai-consent", { method: "PUT" });
      const body = await response.json().catch(() => ({})) as { consent?: AiConsentDto; error?: string };
      if (!response.ok || !body.consent) throw new Error(body.error || "We couldn't save your answer. Please try again.");
      onAgreed(body.consent);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn't save your answer. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="m-ai-consent" aria-labelledby="ai-consent-title">
    <span className="m-ai-consent-icon" aria-hidden="true"><ShieldCheck size={20} /></span>
    <h2 id="ai-consent-title" className="m-h2">Before you talk to Michael</h2>
    <p className="m-muted">Michael is powered by an AI model. To answer you, some of your data is sent to it.</p>
    <dl className="m-ai-consent-facts">
      <div><dt>What is sent</dt><dd>Your message, and the tasks, habits, goals, calendar and context Michael reads to answer it.</dd></div>
      <div><dt>Who receives it</dt><dd>{consent.recipient} {consent.recipientNote}</dd></div>
      <div><dt>What is never sent</dt><dd>Your email address, password and sign-in details.</dd></div>
    </dl>
    <p className="m-muted m-ai-consent-small">You can withdraw this in <Link href="/settings">Settings</Link> at any time. Everything else in the app works without it.</p>
    {error && <p className="m-ai-consent-error" role="alert">{error}</p>}
    <button type="button" className="m-btn m-btn-p" disabled={busy} onClick={() => void agree()}>
      {busy && <LoaderCircle size={15} className="my-day-spin" aria-hidden="true" />}Agree and continue
    </button>
  </section>;
}
