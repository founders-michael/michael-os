# LifestyleOS Admin Console — plan

Scope: LifestyleOS only. Nothing here reads or manages WorkOS, organisations, teams or projects.

## Where it lives

| Part | Location | Notes |
| --- | --- | --- |
| Routes | `src/app/(admin)/admin/**` | Own route group and layout, outside the workspace shell. One URL per screen; tabs sync to `?tab=`. |
| Guard | `src/app/(admin)/admin/layout.tsx` → `requireAdminPage()` | Session → admin assignment → MFA step-up, all server-side, before any child renders. |
| APIs | `src/app/api/admin/**` | Every handler: `requireAdminApi(permission)` → shared rate limit → zod → admin service → audit → `privateJson`. |
| Services | `src/lib/admin/*` (`server-only`) | The only code that touches the database for the console. Wraps existing domain services, selects counts and operational metadata only, never content columns. |
| Pure rules | `src/lib/admin/*-model.ts` | Permissions, role rules, formatting, metric arithmetic. Unit-tested with `node:test` like the rest of `src/lib`. |
| UI kit | `src/components/admin/ui/*` | AppShell, Sidebar, Header, DataTable (TanStack Table, already a dependency), charts (Recharts), dialogs, etc. |
| Screens | `src/components/admin/screens/*` | One client module per screen; data arrives from server components or React Query. |
| Styles | `src/app/styles/admin.css`, imported by the admin layout only | `adm-` prefixed classes and tokens. Tokens are RGB triplets (`--adm-brand: 79 70 229`) so `rgb(var(--adm-brand) / .12)` works. |

Conventions kept: the theme class stays the project's (`m-dark` / `m-light` on `<html>`, set before paint by `THEME_BOOT_SCRIPT`, persisted in `localStorage`, defaulting to the system preference), so the spec's `.dark` is `.m-dark` here. Plain CSS classes like the rest of the app (Tailwind is installed but the app styles with classes); no second component library. Icons are lucide-react, toasts sonner, tables TanStack Table, validation zod, data Prisma. New dependencies, approved: `recharts`, `@playwright/test`, `@testing-library/react` with `jsdom`.

The console has its own palette (indigo/violet "Hybrid Premium", from the spec), defined once as `--adm-*` tokens. Console UI uses those tokens and never a hex value, the same rule `michael-theme.css` sets for the app.

## Security model

- **Admin identity.** A person is an admin only through an `AdminAssignment` row (one role each). The first Super Admin is created from the command line (`npm run admin:grant -- --email … --role SUPER_ADMIN`); the console cannot create, change or remove a Super Admin.
- **MFA is a console step-up, not a sign-in setting.** better-auth's two-factor plugin only challenges email/password sign-in; a Google or GitHub sign-in skips it. So every admin session must pass a TOTP code before the console answers, whatever the sign-in path: `AdminMfaFactor` (secret encrypted with AES-256-GCM, last used time step kept to refuse replays) and `AdminMfaSession` (tied to the better-auth session id, 12 hours). Consumer sign-in and the mobile apps are unchanged.
- **RBAC.** Seven built-in roles stored as `AdminRole` rows (inserted by migration from `ADMIN_ROLE_DEFAULTS`; a test keeps them equal). Permission keys are the spec's list plus `support.manage` (the spec has a support screen but no key for answering it). Every API handler checks its key on the server; the UI shows locked states from the same `can()` rule.
- **No self-escalation.** Nobody edits their own role or their own assignment; Super Admin is immutable; adding a restricted permission to a role creates an `AdminApprovalRequest` that a different admin with `roles.manage` must approve.
- **No private content.** Admin queries select ids, timestamps, statuses and counts. Titles, notes, descriptions, AI messages, memories and Personal Context are never selected; a test inspects the admin DTO builders for content fields.
- **Secrets are write-only.** Keys come from the environment; the console shows presence and a mask (last four characters at most), never the value. "Rotate" records a request and tells the operator what to change, because env secrets cannot be changed at runtime.
- **Audit.** `AdminAuditLog` is append-only (a trigger refuses UPDATE and DELETE) and hash-chained (each row's SHA-256 covers the previous hash; each writer takes a table lock as its first statement, so admin writes queue and the chain never forks). Every mutating or sensitive call writes one row — success, denied or failed — with actor, action, category, target, reason, IP and user agent. Denials are logged before the 403 is returned.
- **Confirmation.** Sensitive actions require a reason (sent to the server and stored in the audit row); destructive ones also require typing a phrase, checked on the server too.
- **Impersonation is "view as", never a session.** A time-limited (15 min), reasoned, audited `AdminImpersonation` grant opens a read-only diagnostic view of that account with a persistent banner. No session is minted for the user, so nothing the console cannot already see becomes visible.
- **Suspension.** `UserSuspension` row; suspending deletes the user's sessions (cookie and bearer) and a better-auth `session.create` hook refuses new ones.
- **Data requests (DPDP Act 2023 / GDPR).** `DataSubjectRequest`: received → verified → approved by a Security Admin → (deletion) scheduled 30 days later → completed. Export and rectification follow the same approval.
- **Rate limits.** Admin APIs share a Redis-backed fixed-window limiter (per admin and per route), falling back to process memory when Redis is absent.

## Data map

R = real data from existing tables. N = real, from a table this work adds. S = labelled sample data (`/* MOCK: replace with real source */` service + a visible "Sample data" badge), with the backend each needs.

| Screen | Real | Sample (and what it needs) |
| --- | --- | --- |
| Dashboard | R: registrations, DAU/WAU/MAU and D30 retention (from dated activity records: sessions, task history, habit check-ins, AI messages, focus sessions, captures), AI requests, onboarding funnel, feature adoption. N: admin activity, incidents | MRR, conversion, subscription mix (billing); service/infra metrics (monitoring source) |
| Platform Health | R: live checks of Postgres, Redis, the engine and the planner; email judged by real sends. N: 90-day uptime and hourly answer times (`OpsMetricHour`, one sample per scheduler call), caught server errors, job states, incidents | API p95 and request rate (request metrics from the host or an APM) |
| Users | R: users, profile, verification, last active, product access, AI message counts. N: suspension, impersonation, DSR | Plan and subscription (billing) |
| Features & Entitlements | N: 18 feature switches with rollout and beta label, plan limits per plan (any plan Billing defines), flags, beta programmes. All enforced in the app, each person by their own plan | — |
| Product Configuration | N: versioned defaults for new accounts, notifications, region, limits and retention, read by the app | — |
| AI Control Center | R: turns, tool calls and outcomes, reply reports, the live instruction by section, guards and the engine's reading of a test message. N: routing (a model per kind of message, one fallback, a time limit), tool switches, prompt drafts with a word diff, a try against the model and an evaluation run, all versioned in `ConfigVersion` scope `ai` | — (latency per model is not measured; injection attempts are not counted) |
| Models & Tools | R: the configured provider and model, tool declarations and their calls. N: models with their prices and settings, tested live | Key rotation (keys stay in the engine's environment, never in the console) |
| AI Usage & Budgets | N: tokens and requests per hour, model, plan and feature (`AiUsageHour`, from this release); cost from the prices entered; a monthly budget with three alerts and optional economy and pause stages | — (WorkOS use is not counted) |
| Memory & Context | R: memory counts by owner kind and sensitivity, consent rate, retrieval contract values. N: erasing one account's memories (Security Admin, phrase, audited) | — (no embeddings, so no similarity threshold or recency weight) |
| Notifications | R: in-app volume and reads, opt-in rates, emails accepted and failed. N: a switch per type and channel, announcements and their delivery log | Emails opened, clicked and bounced (a Resend webhook). Push and SMS are not connected |
| Email Templates | N: the words of every email as drafts and versions, used by the sender; live preview; tests to admins only | — |
| Engagement / Analytics | R: activity, funnels, cohorts, adoption (aggregates; segments under 50 accounts suppressed, `MIN_SEGMENT_SIZE`) | Conversion (billing) |
| Subscriptions & Billing | R: overview (MRR, ARR, paying, trials, collected, failures, plan mix), subscribers, transactions. N: plans (add, edit, price, order, retire or delete, restore), cancel a subscription. See `docs/billing.md` | Coupons and refund requests (Razorpay offers and refunds API) |
| Referrals & Rewards | — | All, behind `ReferralSource` (`revenue-model.ts`). Needs referral codes, a rewards table and a payout route. Its buttons change the page only |
| Background Jobs | N: runs, failures, throughput, pause and run-now for the seven scheduled jobs | — (there is no queue, so no queue depth or cancel) |
| Integrations | R: what is configured, a live test of each, linked sign-in accounts. N: emails sent and refused, recorded rotations, disconnect (Resend, planner, Google, GitHub) | — (payments, push, SMS and monitoring are listed as not connected) |
| Infrastructure | R: this server (CPU, memory, runtime, commit), PostgreSQL statistics, largest tables, applied migrations, cache hit rate, server errors | API latency and deployments (the host's API). No rollback or scale button until one exists |
| Logs & Incidents | N: incidents with timeline, time to acknowledge and resolve. R: one log of caught server errors, job runs, service checks, Michael's tool calls and refused or failed admin actions | — (raw server output needs a log store and is not shown) |
| Security & Audit | N: audit log, admin sessions, MFA status, DSRs. R: sign-in history | Security incidents feed |
| Customer Support | N: tickets, messages, notes | Inbound email channel |
| Platform Settings | N: versioned settings, each enforced: maintenance and read-only (`src/proxy.ts`), Michael's switch, sign-ups, view-as minutes, deletion grace. R: live SPF, DKIM and DMARC lookup | — |
| Roles & Permissions | N: roles, assignments, approvals, history | — |

## New tables

`AdminRole`, `AdminAssignment`, `AdminApprovalRequest`, `AdminAuditLog`, `AdminMfaFactor`, `AdminMfaSession`, `AdminImpersonation`, `UserSuspension`, `DataSubjectRequest`, `FeatureFlag`, `ConfigVersion`, `SupportTicket`, `SupportTicketMessage`, `EmailTemplateDraft`, `EmailTemplateVersion`, `Campaign`, `CampaignDelivery`, `JobRun`, `JobControl`, `OpsMetricHour`, `ServerErrorEvent`, `Incident`, `IncidentUpdate`, `AiUsageHour`, `AiPromptDraft`, `AiEvaluationRun`, `AiBudgetAlert`. All join the account-deletion rules: rows about a deleted user keep only what the audit trail needs (ids, no content).

## Operations (how the six screens get their data)

- **Scheduler.** `src/lib/scheduled-jobs.ts` runs the seven jobs; every run adds to `OpsMetricHour` and updates `JobControl`. The scheduler is late after ten minutes without a run (cron may call every 1 to 5 minutes).
- **Server errors.** `onRequestError` (`src/instrumentation.ts`) stores route pattern, method, error name, digest and stack frames. Never the message or the URL: both can hold what a person typed. At most 30 a minute per process, kept 30 days.
- **Maintenance and read-only.** `src/proxy.ts` applies `platform-gate.ts` to the signed-in pages and their APIs. The console, sign-in, the landing pages and the job endpoint are never gated, or nobody could switch it off again. APIs answer 503 with the admin's message; pages show `/maintenance`. A change reaches the publishing server within 10 seconds and others within 30.
- **Switches.** Each one is a setting in a `ConfigVersion`, published alone with its own typed phrase, and enforced where the work happens: sign-up in `auth.ts`, email in `email-sender.ts`, the planner in `planner-client.ts`, Michael in the chat route and the suggestion gate (503 `AI_DISABLED`, the code the apps already handle).
- **Prefetching.** `requireAdminPage` waits for `connection()`, so a prefetched link runs no query or service check and records no refusal.

## People and product (how the six screens take effect)

- **Support.** Tickets are written down by an admin; nothing arrives by itself until an inbound address exists. An answer goes out by email, and says "Not emailed" when it could not. Deleting an account deletes its tickets.
- **Engagement and Analytics.** Counts of dated activity, never titles. A group, cohort or rate under 50 people (`MIN_SEGMENT_SIZE`) is hidden; whole-platform totals are not.
- **Features.** `src/lib/features.ts` defines the 18 features; `feature-access.ts` answers whether one is on for a person, and `src/proxy.ts`, the sidebar and the chat route ask it. A feature that is off can still be read and deleted from, not added to. Plan limits are checked where the record is created (`plan-service.ts`).
- **Configuration.** `product-config.ts` is what the app reads. A default changes new accounts only, never a setting somebody already has.
- **Emails.** `email-copy-service.ts` gives the sender the published words, or the built-in ones when there are none. A draft can use only the variables that email has, and a draft with a problem cannot be published.
- **Announcements.** Written in the console, sent by the `announcements` job (`campaigns-service.ts`), once per person and channel. Above 10,000 people a second admin approves. In the app product news is on until somebody turns it off; by email it is off until they ask for it. A link can open only a page of the app.
- **Pausing a type.** `notification-switches.ts` is read by every sender. What happens to one that falls due while paused is said on the screen (`whilePaused` in `notification-types.ts`). Email verification cannot be paused.

## Michael and revenue (how the six screens take effect)

- **Routing.** `ai-config.ts` reads the published `ai` scope; `engineRouting` (`ai-config-model.ts`) turns it into the `routing` the chat route sends with each LifestyleOS turn, or nothing when nothing differs from the engine. The engine picks the kind of message, calls that model, and tries the fallback once when failover is on. A time limit of 0 keeps the engine's own; a local model is never given less. Deploy the engine before publishing a routing that names a new model.
- **Provider.** Stays an environment setting: consent names one recipient (`consentRecipient`), so the console never switches it.
- **Tools.** A switched-off tool is left out of the turn's declarations; switching one off needs its phrase.
- **Budget.** Usage is counted per hour by the engine's metered provider and stored by the route. Cost is tokens at today's entered price. The `ops-upkeep` job records an `AiBudgetAlert` when a percentage is crossed and the inbox shows it to `ai.budget` holders. With throttling on, Free accounts then everyone move to the quick model, and at the pause percentage Michael answers 503 `AI_DISABLED`.
- **Prompts.** Drafted, compared, tried and evaluated in the console, then proposed; never published from it. A release puts the text in `services/intelligence/app/prompts/` with a new pinned version, and the draft shows Live when the engine reports that text.
- **Billing.** Plans, subscriptions and payments are real (Razorpay, or a test checkout without keys). Coupons, refund requests and referrals are sample data, marked on every screen, with confirmations that record nothing.

## Build order and delivery

Each group is one branch cut from `main`, merged by PR after `npm run verify`, a production build and the end-to-end suite. Nav items for screens not yet built stay hidden until their group lands.

1. Done: shell, shared components, admin guard, authenticator, RBAC, audit log, impersonation; Dashboard, Users, Security & Audit, Roles & Permissions.
2. Done, operations: Platform Health, Background Jobs, Integrations, Infrastructure, Logs & Incidents, Platform Settings.
3. Done, people and product: Customer Support, Engagement/Analytics, Features & Entitlements, Product Configuration, Notifications, Email Templates.
4. Done, Michael and revenue: AI Control Center, Models & Tools, AI Usage & Budgets, Memory & Context, Subscriptions & Billing, Referrals & Rewards.
5. Done: seed script, component tests, phone and accessibility pass, [final report](admin-console-report.md).

## Tests

`npm run test:e2e` walks every built screen and tab in both themes and drives the operations, the people and product, and the Michael and revenue screens through their buttons (no test calls a model; parts that need the engine skip when it is down). It makes a throwaway Super Admin and removes it, with everything it created, at the end. `E2E_PLATFORM_SWITCHES=1` also turns read-only and maintenance on and off; that stops every user of the database the server points at for a few seconds, so it is off by default. `E2E_BASE_URL` points the suite at another server, such as a local production build. The walk also loads every route at 390 px and fails when a page scrolls sideways or a visible control has no name.

`npm run test:components` runs DataTable and ConfirmDialog in jsdom (`src/components/admin/ui/tests/`); they also run with `npm run test:unit`. `npm run seed:admin` fills a development database with 720 fictional accounts on IST (`--clean` removes them; refuses in production).
