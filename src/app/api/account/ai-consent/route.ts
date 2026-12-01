import { AiConsentConfigurationError, getAiConsent, grantAiConsent, withdrawAiConsent, type AiConsentDto } from "@/lib/ai-consent-service";
import { organizationErrorResponse, requireAuthenticatedUser } from "@/lib/organization-authorization";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

// Signed in is enough: the LifestyleOS and WorkOS chats both need consent, so it cannot sit behind either entitlement.
async function respond(action: (userId: string) => Promise<AiConsentDto>) {
  let userId: string;
  try {
    userId = (await requireAuthenticatedUser()).id;
  } catch (error) {
    return organizationErrorResponse(error);
  }
  try {
    return privateJson({ consent: await action(userId) });
  } catch (error) {
    if (error instanceof AiConsentConfigurationError) return Response.json({ error: "Michael is not configured on this server.", code: "AI_CONFIGURATION_ERROR" }, { status: 503 });
    console.error("[ai-consent] Could not read or change AI consent.");
    return Response.json({ error: "We couldn't update your AI consent. Please try again." }, { status: 500 });
  }
}

/** Whether the user has agreed to send their data to the provider this server uses. */
export async function GET() {
  return respond(getAiConsent);
}

/** Agrees, for the provider configured now. Idempotent. */
export async function PUT() {
  return respond(grantAiConsent);
}

/** Withdraws. Michael refuses until the user agrees again; everything else keeps working. */
export async function DELETE() {
  return respond(withdrawAiConsent);
}
