import "server-only";

import { Resolver } from "node:dns/promises";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { judgeDns, senderDomain, type DnsCheck } from "@/lib/admin/email-dns-model";

/** Looks up the sending domain's SPF, DKIM and DMARC records. Null when EMAIL_FROM has no domain; cached ten minutes. */
export async function emailDnsStatus(): Promise<{ domain: string; checks: DnsCheck[] } | null> {
  const domain = senderDomain(process.env.EMAIL_FROM);
  if (!domain) return null;
  return getCached({
    namespace: "admin", scope: "platform", query: `email-dns:${domain}`, tags: [resourceCacheTags.adminHealth()], ttlSeconds: cacheTtlSeconds.adminDns,
    compute: async () => {
      const resolver = new Resolver({ timeout: 2_000, tries: 1 });
      const text = async (host: string) => { try { return (await resolver.resolveTxt(host)).map((parts) => parts.join("")); } catch { return []; } };
      // Resend publishes SPF on its "send." return-path subdomain; a domain set up elsewhere has it at the root.
      const [sendSpf, rootSpf, dkim, dmarc] = await Promise.all([text(`send.${domain}`), text(domain), text(`resend._domainkey.${domain}`), text(`_dmarc.${domain}`)]);
      const onSend = sendSpf.some((value) => value.toLowerCase().startsWith("v=spf1"));
      return { domain, checks: judgeDns(domain, { spfHost: onSend ? `send.${domain}` : domain, spf: onSend ? sendSpf : rootSpf, dkim, dmarc }) };
    },
  });
}
