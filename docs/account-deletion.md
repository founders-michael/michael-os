# Account deletion

Both app stores require that an account created in the app can be deleted in the app. Deletion uses Better Auth's own endpoint; there is no custom route.

## Endpoint

`POST /api/auth/delete-user` with `{ "password": "…" }`.

- The password is checked when sent. Without one, Better Auth requires a fresh session, which is how an account that only has Google sign-in confirms: the app re-authenticates with the provider, then calls the endpoint.
- 401 with no session, 400 for a wrong password, 200 `{ success: true, message: "User deleted" }` on success.
- 409 with code `ORGANIZATION_MEMBERSHIP_BLOCKS_DELETION` when the account has ever belonged to an organization.

## What is removed

The user row, and by cascade every table that references it: sessions, sign-in accounts, profile, picture, context, tasks and their history, goals and milestones, habits and check-ins, task–goal links (`EntityRelationship`), category classifications, memories and every earlier version of them (`MemoryItem`), feedback outcomes (`OutcomeEvent`), repeating-task series (`TaskRecurrence`), notifications, notification settings and the reminder schedule (`DigestSchedule`), calendar events, availability, daily reviews, conversations and messages, AI consent (`AiConsent`), reports of Michael's replies (`AiReplyReport`), life areas (`LifeArea`), life projects with their history and milestones (`LifeProject`, `LifeProjectEvent`, `GoalMilestone`), captures (`CaptureItem`), month and week allocations (`MonthlyAllocation`, `WeeklyAllocation`), knowledge entries and their links (`KnowledgeEntry`, its `EntityRelationship` rows), focus sessions (`FocusSession`; its link to a task is `NO ACTION`, and the same cascade removes both), retry keys for saves (`IdempotencyRecord`), the per-turn record of which tools Michael ran (`AiToolAuditEvent`), check-in and alert settings (on `DigestSchedule` and `NotificationPreference`) and their notifications, and product permissions. Nothing is soft-deleted. Cached personal reads are cleared afterwards (`purgeDeletedAccountCache`). Organization memories a person wrote stay with the organization; only their name as writer is removed (`createdById` is set to null). The same holds for organization feedback outcomes they caused (`actorUserId` is set to null).

Two things are not tied to the user row and are removed right after it (`removeSupportAndFeatureTraces`): support tickets from the person's address with every message in them (`SupportTicket`, `SupportTicketMessage`), and the person's id on any feature's, flag's or beta's list (`FeatureFlag`). Announcement deliveries (`CampaignDelivery`) go with the user row. The admin audit log keeps that an action happened and to which id, never what the person wrote.

Subscriptions are cancelled at Razorpay before anything is deleted (`cancelForAccountDeletion`); if that fails,
deletion is refused with code `SUBSCRIPTION_BLOCKS_DELETION`, so nobody keeps being charged for an account that is
gone. The person's `Subscription` rows go with the user row. Their `BillingPayment` rows are kept without them
(`userId` set to null): they are tax records, and hold an amount, a status and a method name, never card or UPI
details.

The email address is free again immediately; a new account with it starts empty.

## Organizations: an open decision

`OrganizationMembership.user` is `onDelete: Restrict`, and a membership row is kept after someone leaves because work tasks, assignments and the audit trail reference it. So an account that has ever joined an organization cannot be deleted by cascade. `assertAccountCanBeDeleted` refuses it up front with a clear code.

That refusal does not satisfy the store rule for those users. Before the apps offer WorkOS, or before a WorkOS user is told they can delete their account in the app, the team must decide how a person is removed from an organization's records: anonymize the membership, reassign what they own, or delete the organization when they are its only member. Until then these requests go to support@michaelos.com.

## In the web app

Settings → Account → **Delete account** (`src/components/settings/delete-account-section.tsx`) calls the same
endpoint. It lists what is deleted, asks the person to type DELETE, and confirms identity with the password —
or, for an account that signs in only with Google or GitHub, by signing in again with it (the fresh session is
what the endpoint accepts; the provider returns to `/settings?confirmDelete=1`). An account that belongs to an
organization sees why it can't be deleted yet and the support address instead of the button. After deletion
the browser loads `/account-deleted` in full, so no cached data stays in memory. Better Auth `verification`
rows (pending email-verification, password-reset and deletion tokens), which are not tied to the user row, are
removed in `afterDelete` (`removeAuthLeftovers`).

## Still needed for the store listings

- A public web page where someone can request deletion without the app installed (Google Play requires the link). It names support@michaelos.com (confirmed 2026-11-17).
- The privacy policy must describe deletion and anything retained.

## Tests

`npm run test:account-deletion`, also part of `npm run test:authorization`: anonymous refusal, wrong password, full removal across every personal table, session end, another user untouched, support tickets and beta membership gone, clean re-registration, and the organization guard. `npm run test:advanced-intelligence` deletes an account holding every PR 3 table, including a running focus session on a live task, through the same endpoint.
