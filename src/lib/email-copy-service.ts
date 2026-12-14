import "server-only";

import { prisma } from "@/lib/prisma";
import { getCached } from "@/lib/server-cache";
import { cacheTtlSeconds, resourceCacheTags } from "@/lib/resource-cache";
import { EMAIL_TEMPLATE_KEYS, type EmailCopy, type EmailTemplateKey } from "@/emails/template-copy";

/**
 * The published words of every email an admin has edited, by template; a
 * template nobody edited is absent and uses the code's own words. One small
 * read for all of them, so a run that sends a hundred emails asks once a
 * minute. A failed read is "nothing published": an email goes out with its
 * default words rather than not at all.
 */
export async function publishedEmailCopy(): Promise<Partial<Record<EmailTemplateKey, EmailCopy & { version: number }>>> {
  try {
    return await getCached({
      namespace: "admin", scope: "platform", query: "email-copy", tags: [resourceCacheTags.adminEmailCopy()], ttlSeconds: cacheTtlSeconds.adminEmailCopy,
      compute: async () => {
        const rows = await prisma.$queryRaw<Array<EmailCopy & { key: EmailTemplateKey; version: number }>>`
          SELECT DISTINCT ON ("key") "key", "version", "subject", "preheader", "heading", "body", "ctaLabel"
          FROM "EmailTemplateVersion" ORDER BY "key", "version" DESC`;
        const known = new Set<string>(EMAIL_TEMPLATE_KEYS);
        return Object.fromEntries(rows.filter((row) => known.has(row.key)).map(({ key, ...copy }) => [key, copy]));
      },
    });
  } catch {
    console.error("[email] Could not read the published email copy; using the defaults.");
    return {};
  }
}
