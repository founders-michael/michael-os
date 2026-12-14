"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, KeyRound, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";

/**
 * Enrolment (a QR code to scan or a key to type, then a code to prove the app has it) or the challenge
 * (a code). The code is posted to /api/admin/mfa, which checks it, counts
 * failures and records the result; nothing is decided here.
 */
export function MfaForm({ name, email, roleName, enrolment }: { name: string; email: string; roleName: string; enrolment: { secret: string; uri: string; qr: { side: number; path: string } | null } | null }) {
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
      {enrolment ? <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 10, fontSize: 13.5, listStyle: "decimal" }} className="adm-ink2">
        <li>Open an authenticator app (Google Authenticator, Microsoft Authenticator, Authy or 1Password). If it already has a MichaelOS Admin entry, delete that one first.</li>
        {enrolment.qr && <li>Add an account and scan this code:
          <svg className="adm-qr" viewBox={`0 0 ${enrolment.qr.side} ${enrolment.qr.side}`} role="img" aria-label="QR code with your setup key" shapeRendering="crispEdges">
            <rect width={enrolment.qr.side} height={enrolment.qr.side} fill="#fff" /><path d={enrolment.qr.path} fill="#000" />
          </svg>
        </li>}
        <li>{enrolment.qr ? "Cannot scan? " : ""}Add this key by hand, as a time-based entry:
          <div className="adm-secret" style={{ marginTop: 8 }}>{grouped}</div>
          <span className="adm-row" style={{ gap: 8, marginTop: 6 }}>
            <button type="button" className="adm-btn adm-btn-sm" onClick={() => { navigator.clipboard.writeText(enrolment.secret).then(() => toast.success("Key copied."), () => toast.error("Could not copy. Select the key instead.")); }}><Copy aria-hidden="true" />Copy key</button>
            <a className="adm-help" href={enrolment.uri} style={{ textDecoration: "underline" }}>On this phone: open in your authenticator</a>
          </span>
          <span className="adm-help" style={{ display: "block", marginTop: 6 }}>Account: {email}. The key has only the letters A–Z and the digits 2–7.</span>
        </li>
        <li>Enter the 6-digit code the app shows now.</li>
      </ol> : <p className="adm-ink2" style={{ margin: 0, fontSize: 13.5 }}>The admin console asks for a code from your authenticator app once per sign-in, at most every 12 hours.</p>}
      <form onSubmit={submit} style={{ display: "grid", gap: 10 }} noValidate>
        <div className="adm-field">
          <label htmlFor={codeId}>6-digit code</label>
          <input id={codeId} className="adm-input adm-otp" inputMode="numeric" autoComplete="one-time-code" value={code} autoFocus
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
