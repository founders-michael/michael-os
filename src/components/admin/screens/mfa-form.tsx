"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, ShieldCheck } from "lucide-react";
import { authClient } from "@/lib/auth-client";

/**
 * Enrolment (secret, then a code to prove the app has it) or the challenge
 * (a code). The code is posted to /api/admin/mfa, which checks it, counts
 * failures and records the result; nothing is decided here.
 */
export function MfaForm({ name, email, roleName, enrolment }: { name: string; email: string; roleName: string; enrolment: { secret: string; uri: string } | null }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const codeId = useId();
  const errorId = useId();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) { setError("Enter the 6-digit code from your authenticator app."); return; }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/mfa", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(typeof payload.error === "string" ? payload.error : "That code did not work.");
        setCode("");
        return;
      }
      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const grouped = enrolment?.secret.match(/.{1,4}/g)?.join(" ");
  return <div className="adm-card adm-auth-card">
    <div className="adm-card-body" style={{ display: "grid", gap: 18, padding: 24 }}>
      <div className="adm-row" style={{ gap: 12 }}>
        <span className="adm-icon-tile" style={{ width: 40, height: 40 }}><ShieldCheck aria-hidden="true" /></span>
        <div>
          <h1 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>{enrolment ? "Set up your authenticator" : "Verify it's you"}</h1>
          <p className="adm-muted" style={{ margin: "2px 0 0", fontSize: 13 }}>{name} · {roleName}</p>
        </div>
      </div>
      {enrolment ? <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 10, fontSize: 13.5 }} className="adm-ink2">
        <li>Open an authenticator app (1Password, Google Authenticator, Authy, Microsoft Authenticator).</li>
        <li>Add an account with this setup key — it is shown only until you confirm it:
          <div className="adm-secret" style={{ marginTop: 8 }} aria-label="Setup key">{grouped}</div>
          <span className="adm-help" style={{ display: "block", marginTop: 6 }}>Account: {email} · Issuer: MichaelOS Admin · Time-based, 6 digits, 30 seconds. On a phone, <a href={enrolment.uri} style={{ textDecoration: "underline" }}>open it in your authenticator</a>.</span>
        </li>
        <li>Enter the code the app shows.</li>
      </ol> : <p className="adm-ink2" style={{ margin: 0, fontSize: 13.5 }}>The admin console asks for a code from your authenticator app once per sign-in, at most every 12 hours.</p>}
      <form onSubmit={submit} style={{ display: "grid", gap: 10 }} noValidate>
        <div className="adm-field">
          <label htmlFor={codeId}>6-digit code</label>
          <input id={codeId} className="adm-input adm-otp" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} autoFocus
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} />
        </div>
        {error && <p id={errorId} className="adm-error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        <button type="submit" className="adm-btn adm-btn-primary" disabled={busy || code.length !== 6} style={{ height: 40 }}>
          <KeyRound aria-hidden="true" />{busy ? "Checking…" : enrolment ? "Confirm and continue" : "Continue"}
        </button>
      </form>
      <button type="button" className="adm-btn adm-btn-ghost" onClick={async () => { await authClient.signOut(); router.replace("/lifestyle/login"); }}>Sign out</button>
    </div>
  </div>;
}
