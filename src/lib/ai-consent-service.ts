import "server-only";

import { consentRecipient, getAIConfiguration, type AIConfiguration, type AIProviderName } from "@/lib/ai/config";
import { prisma } from "@/lib/prisma";

/**
 * The user's consent to have their data sent to the AI provider (Apple 5.1.2(i)). Every path that sends personal
 * data to a model checks it on the server: the chat and category suggestions. Consent given to one provider does
 * not carry over to another, so a server that switches provider asks everyone again.
 */

export type AiConsentDto = {
  granted: boolean;
  provider: AIProviderName;
  /** Who receives the data and on what terms, for the consent step to show. */
  recipient: string;
  recipientNote: string;
  grantedAt: string | null;
};

export class AiConsentConfigurationError extends Error {}

function configuration(): AIConfiguration {
  try {
    return getAIConfiguration();
  } catch {
    throw new AiConsentConfigurationError("The AI provider is not configured.");
  }
}

function dto(config: AIConfiguration, grantedAt: Date | null): AiConsentDto {
  return { granted: grantedAt !== null, provider: config.provider, ...consentRecipient(config), grantedAt: grantedAt?.toISOString() ?? null };
}

export async function getAiConsent(userId: string): Promise<AiConsentDto> {
  const config = configuration();
  const row = await prisma.aiConsent.findUnique({ where: { userId }, select: { provider: true, grantedAt: true } });
  return dto(config, row?.provider === config.provider ? row.grantedAt : null);
}

export async function grantAiConsent(userId: string): Promise<AiConsentDto> {
  const config = configuration();
  const row = await prisma.aiConsent.upsert({
    where: { userId },
    create: { userId, provider: config.provider },
    update: { provider: config.provider, grantedAt: new Date() },
    select: { grantedAt: true },
  });
  return dto(config, row.grantedAt);
}

export async function withdrawAiConsent(userId: string): Promise<AiConsentDto> {
  const config = configuration();
  await prisma.aiConsent.deleteMany({ where: { userId } });
  return dto(config, null);
}

export async function hasAiConsent(userId: string, provider: AIProviderName): Promise<boolean> {
  const row = await prisma.aiConsent.findUnique({ where: { userId }, select: { provider: true } });
  return row?.provider === provider;
}

/** For a page deciding whether to show the consent step; false when AI is not configured. */
export async function hasConsentToConfiguredProvider(userId: string): Promise<boolean> {
  try {
    return await hasAiConsent(userId, configuration().provider);
  } catch {
    return false;
  }
}

export const AI_CONSENT_REQUIRED = {
  code: "AI_CONSENT_REQUIRED",
  message: "Agree to share your data with Michael's AI provider before using Michael.",
} as const;
