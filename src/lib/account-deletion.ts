import "server-only";

import { APIError } from "better-auth/api";
import { prisma } from "@/lib/prisma";
import { lifestyleInvalidationTags } from "@/lib/resource-cache";
import { invalidateCacheTags } from "@/lib/server-cache";
import { cancelForAccountDeletion } from "@/lib/billing-service";

export const ORGANIZATION_MEMBERSHIP_BLOCKS_DELETION = "ORGANIZATION_MEMBERSHIP_BLOCKS_DELETION";
export const SUBSCRIPTION_BLOCKS_DELETION = "SUBSCRIPTION_BLOCKS_DELETION";

/**
 * Refuses to delete an account that has ever belonged to an organization.
 *
 * Personal data cascades from the user row, so a LifestyleOS-only account
 * deletes cleanly. Organization records do not: a membership is kept after
 * someone leaves because work tasks, assignments and the audit trail point at
 * it, and the schema restricts deleting a user it references. Removing or
 * anonymizing a person inside an organization's records is a decision about
 * that organization's data, so it is refused here with a code rather than
 * guessed at. Checked before the delete so the caller gets a clear answer
 * instead of a foreign-key error. Then every paid subscription is cancelled at
 * the gateway; payment records stay (an invoice is kept for tax) without the
 * person's link.
 */
export async function assertAccountCanBeDeleted(userId: string) {
  const memberships = await prisma.organizationMembership.count({ where: { userId } });
  if (memberships > 0) {
    throw new APIError("CONFLICT", {
      code: ORGANIZATION_MEMBERSHIP_BLOCKS_DELETION,
      message: "This account belongs to an organization, so it can't be deleted here yet. Contact support to delete it.",
    });
  }
  // Nobody is charged after they have gone: every subscription stops at the gateway first, or nothing is deleted.
  try {
    await cancelForAccountDeletion(userId);
  } catch {
    throw new APIError("CONFLICT", { code: SUBSCRIPTION_BLOCKS_DELETION, message: "Your subscription could not be stopped, so your account was not deleted. Please try again in a few minutes." });
  }
}

/**
 * Removes what the cascade cannot reach: Better Auth's `verification` rows are
 * not tied to the user row, so a pending email-verification, password-reset or
 * deletion token would otherwise outlive the account. They are matched by the
 * user's id (reset and deletion tokens store it as the value) or their email
 * (verification identifiers). Runs after the delete; a failure is logged, and
 * the tokens expire on their own.
 */
export async function removeAuthLeftovers(user: { id: string; email: string }) {
  try {
    await prisma.verification.deleteMany({ where: { OR: [{ value: user.id }, { identifier: user.email }, { identifier: user.email.toLowerCase() }] } });
  } catch {
    console.error("[account-deletion] Account deleted, but its pending sign-in tokens could not be removed.");
  }
}

/**
 * What an admin's work holds about the person outside the user row: their
 * support conversation (kept by address, so somebody without an account can
 * write too) and their place on a feature's or a beta's list. The audit log
 * keeps that things happened, never what they wrote.
 */
export async function removeSupportAndFeatureTraces(user: { id: string; email: string }) {
  try {
    await Promise.all([
      prisma.supportTicket.deleteMany({ where: { OR: [{ userId: user.id }, { requesterEmail: { in: [...new Set([user.email, user.email.toLowerCase()])] } }] } }),
      prisma.$executeRaw`UPDATE "FeatureFlag" SET "allowUserIds" = array_remove("allowUserIds", ${user.id}), "blockUserIds" = array_remove("blockUserIds", ${user.id}) WHERE ${user.id} = ANY("allowUserIds") OR ${user.id} = ANY("blockUserIds")`,
    ]);
  } catch {
    console.error("[account-deletion] Account deleted, but its support tickets or feature lists could not be cleared.");
  }
}

/** Drops cached personal reads so nothing outlives the account. A cache failure never blocks the deletion. */
export async function purgeDeletedAccountCache(userId: string) {
  const tags = new Set([
    ...lifestyleInvalidationTags.taskMutation(userId),
    ...lifestyleInvalidationTags.goalMutation(userId),
    ...lifestyleInvalidationTags.habitMutation(userId),
    ...lifestyleInvalidationTags.availabilityMutation(userId),
    ...lifestyleInvalidationTags.memoryMutation(userId),
  ]);
  try { await invalidateCacheTags([...tags]); }
  catch { console.error("[account-deletion] Account deleted, but its cached reads could not be cleared."); }
}
