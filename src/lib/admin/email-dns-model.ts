/** Reads a sending domain's SPF, DKIM and DMARC answers into pass / problem, in words. Pure. */
export type DnsCheck = { record: "SPF" | "DKIM" | "DMARC"; host: string; state: "ok" | "warn" | "bad"; detail: string };

/** The domain of `Name <hello@example.com>` or `hello@example.com`; null when there is none. */
export function senderDomain(from: string | undefined) {
  const domain = /@([a-z0-9.-]+\.[a-z]{2,})>?\s*$/i.exec(from?.trim() ?? "")?.[1]?.toLowerCase();
  return domain ?? null;
}

export function judgeDns(domain: string, answers: { spfHost: string; spf: readonly string[]; dkim: readonly string[]; dmarc: readonly string[] }): DnsCheck[] {
  const spf = answers.spf.find((text) => text.toLowerCase().startsWith("v=spf1"));
  const dkim = answers.dkim.find((text) => /(^|;)\s*p=[a-z0-9+/=]+/i.test(text));
  const dmarc = answers.dmarc.find((text) => text.toLowerCase().startsWith("v=dmarc1"));
  const policy = /(^|;)\s*p=(none|quarantine|reject)/i.exec(dmarc ?? "")?.[2]?.toLowerCase();
  return [
    { record: "SPF", host: answers.spfHost, state: spf ? "ok" : "bad", detail: spf ? "Published: receivers can check which servers may send." : "No SPF record. Receivers may mark the email as spam." },
    { record: "DKIM", host: `resend._domainkey.${domain}`, state: dkim ? "ok" : "bad", detail: dkim ? "Published: messages are signed." : "No DKIM key. Add the record Resend shows for this domain." },
    { record: "DMARC", host: `_dmarc.${domain}`, state: !dmarc ? "bad" : policy === "none" || !policy ? "warn" : "ok", detail: !dmarc ? "No DMARC policy. Gmail and Yahoo ask bulk senders for one." : policy === "none" || !policy ? "Published, but p=none only reports; it does not stop spoofing." : `Published with p=${policy}.` },
  ];
}
