import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { invalidateCacheTags } from "@/lib/server-cache";
import { adminInvalidationTags } from "@/lib/resource-cache";
import { sendEmail } from "@/lib/email-sender";
import { buildBrandedEmail, buildEmail } from "@/lib/reminder-email";
import { getApplicationOrigin } from "@/lib/organization-invitation-delivery";
import { emailTemplates, renderBrandedEmail, renderEmail, type EmailTemplateName } from "@/emails/render";
import { emailSamples } from "@/emails/samples";
import { MICHAEL_LOGO_PNG_BASE64 } from "@/emails/assets/michael-logo";
import { brokenBraces, EMAIL_COPY_LIMITS, EMAIL_TEMPLATE_KEYS, EMAIL_TEMPLATES, emailTemplateSpec, fillCopy, sampleValues, unknownVariables, type EmailCopy, type EmailTemplateKey } from "@/emails/template-copy";
import { adminTransaction, writeAudit } from "@/lib/admin/audit-service";
import { AdminError, adminRefusal } from "@/lib/admin/admin-errors";
import { confirmPhrases, phraseMatches, reasonSchema } from "@/lib/admin/confirmations";
import type { AdminSessionActor } from "@/lib/admin/admin-context";
import type { RequestMeta } from "@/lib/admin/request-meta";

/**
 * The words of every email: a shared draft, and published versions that are
 * never changed. Publishing writes a new version; restoring publishes an old
 * one again. Where an email goes and whose data it holds is code, not copy.
 */
const actorOf = (actor: AdminSessionActor) => ({ userId: actor.userId, email: actor.email, roleKey: actor.roleKey });
const COPY_FIELDS = ["subject", "preheader", "heading", "body", "ctaLabel"] as const satisfies ReadonlyArray<keyof EmailCopy>;
const copySelect = { subject: true, preheader: true, heading: true, body: true, ctaLabel: true } as const;
const copyOf = (row: EmailCopy): EmailCopy => ({ subject: row.subject, preheader: row.preheader, heading: row.heading, body: row.body, ctaLabel: row.ctaLabel });
const sameCopy = (a: EmailCopy, b: EmailCopy) => COPY_FIELDS.every((field) => a[field] === b[field]);

export function templateKey(value: string): EmailTemplateKey {
  const key = EMAIL_TEMPLATE_KEYS.find((item) => item === value);
  if (!key) throw adminRefusal.notFound("That email");
  return key;
}

/** Line breaks belong in the body only: one in a subject would be a header of its own. */
const line = (max: number) => z.string().max(max).regex(/^[^\r\n]*$/, "Keep this on one line.");
export const copySchema = z.object({
  subject: line(EMAIL_COPY_LIMITS.subject), preheader: line(EMAIL_COPY_LIMITS.preheader), heading: line(EMAIL_COPY_LIMITS.heading),
  body: z.string().max(EMAIL_COPY_LIMITS.body).transform((value) => value.replaceAll("\r\n", "\n")), ctaLabel: line(EMAIL_COPY_LIMITS.ctaLabel),
}).strict();

export async function listTemplates() {
  const [versions, drafts] = await Promise.all([
    prisma.$queryRaw<Array<{ key: string; version: number; publishedAt: Date }>>`SELECT DISTINCT ON ("key") "key", "version", "publishedAt" FROM "EmailTemplateVersion" ORDER BY "key", "version" DESC`,
    prisma.emailTemplateDraft.findMany({ select: { key: true, updatedAt: true }, take: EMAIL_TEMPLATE_KEYS.length }),
  ]);
  const live = new Map(versions.map((row) => [row.key, row]));
  const draft = new Map(drafts.map((row) => [row.key, row.updatedAt]));
  return EMAIL_TEMPLATES.map((spec) => ({
    key: spec.key, name: spec.name, category: spec.category, live: spec.live, trigger: spec.trigger,
    version: live.get(spec.key)?.version ?? 0, publishedAt: live.get(spec.key)?.publishedAt.toISOString() ?? null, draftAt: draft.get(spec.key)?.toISOString() ?? null,
  }));
}
export type TemplateRow = Awaited<ReturnType<typeof listTemplates>>[number];

const HISTORY = 25;

export async function getTemplate(key: EmailTemplateKey) {
  const spec = emailTemplateSpec(key);
  const [rows, draft] = await Promise.all([
    prisma.emailTemplateVersion.findMany({ where: { key }, orderBy: { version: "desc" }, take: HISTORY + 1, select: { ...copySelect, version: true, reason: true, publishedById: true, publishedAt: true } }),
    prisma.emailTemplateDraft.findUnique({ where: { key }, select: { ...copySelect, updatedById: true, updatedAt: true } }),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set([...rows.map((row) => row.publishedById), ...(draft ? [draft.updatedById] : [])])] } }, select: { id: true, email: true } });
  const email = new Map(people.map((person) => [person.id, person.email]));
  const by = (id: string) => email.get(id) ?? "a removed admin";
  return {
    key, spec: { name: spec.name, category: spec.category, live: spec.live, trigger: spec.trigger, adds: spec.adds ?? null, variables: spec.variables.map((variable) => ({ ...variable })) },
    version: rows[0]?.version ?? 0, live: rows[0] ? copyOf(rows[0]) : spec.defaults,
    draft: draft ? { copy: copyOf(draft), by: by(draft.updatedById), at: draft.updatedAt.toISOString() } : null,
    history: rows.slice(0, HISTORY).map((row, index) => {
      const before = rows[index + 1] ? copyOf(rows[index + 1]!) : spec.defaults;
      return { version: row.version, reason: row.reason, by: by(row.publishedById), at: row.publishedAt.toISOString(), live: index === 0, changed: COPY_FIELDS.filter((field) => before[field] !== row[field]), copy: copyOf(row) };
    }),
  };
}
export type TemplateDetail = Awaited<ReturnType<typeof getTemplate>>;

/** Saves the shared draft. A draft may still hold a mistake; publishing may not. */
export async function saveDraft(actor: AdminSessionActor, key: EmailTemplateKey, copy: EmailCopy, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const row = await tx.emailTemplateDraft.upsert({ where: { key }, create: { key, ...copy, updatedById: actor.userId }, update: { ...copy, updatedById: actor.userId }, select: { updatedAt: true } });
    await writeAudit(tx, { actor: actorOf(actor), action: "template.draft.save", category: "templates", result: "SUCCESS", targetType: "template", targetId: key, meta });
    return { key, updatedAt: row.updatedAt.toISOString() };
  });
}

export async function discardDraft(actor: AdminSessionActor, key: EmailTemplateKey, meta: RequestMeta) {
  return adminTransaction(async (tx) => {
    const { count } = await tx.emailTemplateDraft.deleteMany({ where: { key } });
    if (count === 0) throw adminRefusal.notFound("A draft of that email");
    await writeAudit(tx, { actor: actorOf(actor), action: "template.draft.discard", category: "templates", result: "SUCCESS", targetType: "template", targetId: key, meta });
    return { key };
  });
}

/** What stops a version from going out: an empty line, or braces a reader would see. */
export function copyProblem(key: EmailTemplateKey, copy: EmailCopy) {
  const empty = COPY_FIELDS.filter((field) => !copy[field].trim());
  if (empty.length) return "Every field needs text: subject, preheader, heading, body and button.";
  const unknown = unknownVariables(copy, emailTemplateSpec(key));
  if (unknown.length) return `This email does not have ${unknown.map((name) => `{{${name}}}`).join(", ")}. Use the variables listed beside the editor.`;
  if (brokenBraces(copy)) return "There are braces that are not a variable. Write a variable as {{firstName}}.";
  return null;
}

export const publishTemplateSchema = z.object({ copy: copySchema, reason: reasonSchema, expectedVersion: z.number().int().min(0) }).strict();
export const restoreTemplateSchema = z.object({ version: z.number().int().min(0), reason: reasonSchema, confirmation: z.string().max(60) }).strict();

async function publishCopy(actor: AdminSessionActor, key: EmailTemplateKey, input: { copy: EmailCopy | ((tx: Parameters<Parameters<typeof adminTransaction>[0]>[0]) => Promise<EmailCopy>); reason: string; expectedVersion?: number }, action: string, meta: RequestMeta) {
  const result = await adminTransaction(async (tx) => {
    const latest = await tx.emailTemplateVersion.findFirst({ where: { key }, orderBy: { version: "desc" }, select: { version: true, ...copySelect } });
    const current = latest ? copyOf(latest) : emailTemplateSpec(key).defaults;
    if (input.expectedVersion !== undefined && input.expectedVersion !== (latest?.version ?? 0)) throw adminRefusal.conflict("Someone else published this email while you were editing. Reload to see their version, then try again.");
    const next = typeof input.copy === "function" ? await input.copy(tx) : input.copy;
    const problem = copyProblem(key, next);
    if (problem) throw adminRefusal.invalid(problem);
    if (sameCopy(current, next)) throw adminRefusal.conflict("These are the words already in use, so nothing was published.");
    const version = (latest?.version ?? 0) + 1;
    await tx.emailTemplateVersion.create({ data: { key, version, ...next, reason: input.reason, publishedById: actor.userId } });
    await tx.emailTemplateDraft.deleteMany({ where: { key } });
    await writeAudit(tx, { actor: actorOf(actor), action, category: "templates", result: "SUCCESS", targetType: "template", targetId: key, reason: input.reason, details: { version, changed: COPY_FIELDS.filter((field) => current[field] !== next[field]) }, meta });
    return { key, version };
  });
  await invalidateCacheTags(adminInvalidationTags.emailCopyPublished());
  return result;
}

export const publishTemplate = (actor: AdminSessionActor, key: EmailTemplateKey, input: z.infer<typeof publishTemplateSchema>, meta: RequestMeta) => publishCopy(actor, key, input, "template.publish", meta);

/** Publishes an earlier version's words again; version 0 is what MichaelOS came with. */
export async function restoreTemplate(actor: AdminSessionActor, key: EmailTemplateKey, input: z.infer<typeof restoreTemplateSchema>, meta: RequestMeta) {
  const phrase = confirmPhrases.rollback(input.version);
  if (!phraseMatches(input.confirmation, phrase)) throw new AdminError(400, "ADMIN_CONFIRMATION_REQUIRED", `Type ${phrase} to confirm.`);
  return publishCopy(actor, key, {
    reason: input.reason,
    copy: async (tx) => {
      if (input.version === 0) return emailTemplateSpec(key).defaults;
      const row = await tx.emailTemplateVersion.findUnique({ where: { key_version: { key, version: input.version } }, select: copySelect });
      if (!row) throw adminRefusal.notFound(`Version ${input.version}`);
      return copyOf(row);
    },
  }, "template.restore", meta);
}

// ---------------------------------------------------------------- preview and test

/** Where each email's button goes in a preview; the code that sends it decides the real address. */
const PREVIEW_PATH: Partial<Record<EmailTemplateKey, string>> = { emailVerification: "/verify-email", passwordReset: "/reset-password" };
const SAMPLE_NAME = "Asha";
const isComposed = (key: EmailTemplateKey): key is EmailTemplateKey & EmailTemplateName => key in emailTemplates;
const SAMPLE_ORIGIN = "https://app.michaelos.com";

export const previewSchema = z.object({
  copy: copySchema.optional(),
  /** Only for an announcement: what it will say, before it is sent. */
  values: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/), z.string().max(1000)).optional(),
}).strict();

const knownValues = (key: EmailTemplateKey, values: Record<string, string> | undefined) => {
  const spec = emailTemplateSpec(key);
  return { ...sampleValues(spec), ...Object.fromEntries(spec.variables.flatMap((variable) => (values?.[variable.name]?.trim() ? [[variable.name, values[variable.name]!]] : []))) };
};

async function liveCopy(key: EmailTemplateKey) {
  const row = await prisma.emailTemplateVersion.findFirst({ where: { key }, orderBy: { version: "desc" }, select: copySelect });
  return row ? copyOf(row) : null;
}

/** The email as an inbox shows it, with made-up details: no account is read to draw it. */
export async function previewTemplate(key: EmailTemplateKey, input: z.infer<typeof previewSchema>) {
  const logo = { kind: "src" as const, src: `data:image/png;base64,${MICHAEL_LOGO_PNG_BASE64}` };
  const { defaults } = emailTemplateSpec(key);
  const published = await liveCopy(key);
  const copy = input.copy ?? published ?? defaults;
  const values = knownValues(key, input.values);
  const message = isComposed(key)
    // Until someone publishes, these three are sent in their component's own words, so that is what is shown.
    ? await renderEmail(key, { ...emailSamples(SAMPLE_ORIGIN)[key], greetingName: SAMPLE_NAME, extras: undefined } as never, logo, published || !sameCopy(copy, defaults) ? copy : null)
    : await renderBrandedEmail(key, { copy, greetingName: SAMPLE_NAME, values, url: `${SAMPLE_ORIGIN}${PREVIEW_PATH[key] ?? "/my-day"}`, showUrl: key in PREVIEW_PATH, settingsUrl: `${SAMPLE_ORIGIN}/settings/notifications` }, logo);
  return { subject: message.subject, preheader: fillCopy(copy, { ...values, firstName: SAMPLE_NAME }).preheader, html: message.html };
}

/** Who a test may go to: current administrators, nobody else. */
export async function testRecipients() {
  const admins = await prisma.adminAssignment.findMany({ where: { user: { suspension: { is: null } } }, orderBy: { user: { email: "asc" } }, take: 200, select: { userId: true, user: { select: { email: true } } } });
  return admins.map((admin) => ({ id: admin.userId, email: admin.user.email }));
}

export const testSendSchema = z.object({ adminId: z.string().min(1).max(64).optional(), copy: copySchema.optional(), values: previewSchema.shape.values }).strict();

/** Sends one email with made-up details to an administrator. Anyone else's address is refused, whatever the browser sends. */
export async function sendTemplateTest(actor: AdminSessionActor, key: EmailTemplateKey, input: z.infer<typeof testSendSchema>, meta: RequestMeta) {
  const origin = getApplicationOrigin();
  if (!origin) throw adminRefusal.conflict("BETTER_AUTH_URL is not set, so an email has no address to link to.");
  const target = await prisma.adminAssignment.findUnique({ where: { userId: input.adminId ?? actor.userId }, select: { userId: true, user: { select: { email: true } } } });
  if (!target) throw adminRefusal.invalid("A test goes to an administrator's address only.");
  if (input.copy) { const problem = copyProblem(key, input.copy); if (problem) throw adminRefusal.invalid(problem); }
  const values = knownValues(key, input.values);
  const message = isComposed(key)
    ? await buildEmail(key, { ...emailSamples(origin)[key], greetingName: SAMPLE_NAME, extras: undefined } as never, input.copy)
    : await buildBrandedEmail(key, { greetingName: SAMPLE_NAME, values, url: origin, showUrl: key in PREVIEW_PATH, settingsUrl: `${origin}/settings/notifications` }, input.copy);
  let accepted = false;
  try { accepted = (await sendEmail({ to: target.user.email, ...message, subject: `[Test] ${message.subject}`.slice(0, 240) })).accepted; } catch { /* email-sender logged why */ }
  await adminTransaction((tx) => writeAudit(tx, { actor: actorOf(actor), action: "template.test", category: "templates", result: accepted ? "SUCCESS" : "FAILED", targetType: "template", targetId: key, details: { toSelf: target.userId === actor.userId, draft: Boolean(input.copy) }, meta }));
  return { accepted };
}
