# LifestyleOS Admin Console — delivery report

The console at `/admin` is built: 23 screens behind one shell, in light and dark, for LifestyleOS only (nothing for
WorkOS, organisations, teams or projects). It shipped in five pull requests, each cut from `main` and merged after
`npm run verify`, a production build and the end-to-end suite:

| PR | Group | Screens |
| --- | --- | --- |
| #91 | Foundation | Shell, admin guard, authenticator, roles and audit; Dashboard, Users, Security & Audit, Roles & Permissions |
| #92 | Operations | Platform Health, Background Jobs, Integrations, Infrastructure, Logs & Incidents, Platform Settings |
| #93 | People and product | Customer Support, User Engagement, Analytics, Features & Entitlements, Product Configuration, Notifications, Email Templates |
| #94 | Michael AI and revenue | AI Control Center, Models & Tools, AI Usage & Budgets, Memory & Context, Subscriptions & Billing, Referrals & Rewards |
| this branch | Finish | Seed script, component tests, phone and accessibility pass, this report |

How each screen works, table by table, is in [admin-console-plan.md](admin-console-plan.md). This report is the summary.

## What is real and what is sample data

Most of the console reads real data or new tables that the app now uses. Sample data appears only where no backend
exists. Every sample figure carries a **Sample data** badge, and its service file starts with
`/* MOCK: replace with real source */` naming what it needs (`src/lib/admin/mock/`).

| Sample data | Where | What replaces it |
| --- | --- | --- |
| Revenue: coupons and refund requests on Subscriptions & Billing; MRR trend, plan mix and conversion on the Dashboard and Engagement | Subscriptions & Billing (Coupons, Refunds), Dashboard, Engagement's conversion | Razorpay offers at checkout and refunds through its API. Plans, subscribers, payments and the billing overview are real since the plans PR (`docs/billing.md`); the Dashboard's MRR trend needs a history of MRR, which is not kept yet |
| Referrals: referrers, rewards, fraud signals, payouts, rules | Referrals & Rewards | Referral codes, a rewards table, payout through the gateway, and device or payment fingerprints from the gateway |
| API p95 and request rate, deployments | Platform Health, Infrastructure, Dashboard | The host's API or an APM |
| Emails opened, clicked and bounced | Notifications | A Resend webhook |

The coupon, refund and referral buttons go through the same confirmation dialog as real actions. They change only
the page: nothing is charged, sent, saved or written to the audit log, and a reload restores the sample. Plans,
subscriptions and payments are real (`docs/billing.md`).

Some things are shown as unavailable rather than invented:
- Push and SMS are not connected.
- There is no queue depth (there is no queue).
- Raw server logs need a log store.
- There is no per-model latency, injection-attempt counter or embedding similarity threshold.

## Security decisions

The spec's rules are enforced on the server and tested. The decisions behind them:

- **MFA is a console step-up.** Every admin session must pass a TOTP code before the console answers, whatever the sign-in path. A Google or GitHub sign-in would skip better-auth's own two-factor check.
- **Seven roles, checked on every handler.** `withAdminApi` and `requireAdminPage` are the only guards. The same `can()` rule drives the locked states and the "request access" paths. One permission was added beyond the spec: `support.manage`, for answering tickets.
- **No self-escalation.** Nobody changes their own role or assignment. Super Admin can only be created from the command line and is immutable in the console. A restricted permission needs a second approver.
- **No private content.** Admin queries select ids, times, statuses and counts, never titles, notes, AI messages or memories. Memory & Context shows counts; erasing memories never shows them. "View as" (15 minutes, a reason, a banner) hides content too.
- **Secrets are write-only.** Keys stay in the environment. The console shows presence and a mask, and "rotate" records a request.
- **The audit log is append-only and hash-chained.** A trigger refuses updates and deletes. Every sensitive or mutating call writes a row with actor, action, target, category, result, reason, IP and user agent, including denied and failed attempts.
- **Confirmations.** A required reason for every sensitive action, plus a typed phrase for destructive ones. Both are checked on the server, not just in the dialog.
- **Data requests (DPDP Act 2023 / GDPR).** Verification, Security Admin approval, and a 30-day grace period for deletion.
- **Rate limits and validation.** Every admin API has a rate limit (read, write, model) and zod validation.
- **Michael's provider is not switchable from the console.** A person's AI consent names one provider. Prompts are drafted, tried and evaluated in the console, but released only with the engine, at a pinned version.
- **Small groups are hidden.** Engagement groups, cohorts and rates under 50 people are suppressed. Whole-platform totals are shown as they are.

## How to run it

1. `npm run admin:grant -- --email <your address> --role SUPER_ADMIN` makes the first Super Admin.
2. Sign in to the app, open `/admin`, and set up an authenticator (any TOTP app).
3. `npm run seed:admin` adds 720 fictional accounts (Indian names, `seed-NNN@example.test`, IST), so the console has something to show. A re-run replaces them; `npm run seed:admin -- --clean` removes them. The script refuses to run in production.
4. For Michael's screens, run the engine (`services/intelligence`). The screens say when it cannot be reached.

## Tests

| Command | What it covers |
| --- | --- |
| `npm run verify` | Typecheck, lint, unit tests (including the console's rules and the DataTable and ConfirmDialog component tests in jsdom), planner and engine tests, Prisma validation |
| `npm run test:components` | The two component suites alone |
| `npm run test:admin-authorization` | Every admin API refuses no session (401), a non-admin, an admin without a code, and an Analyst; each refusal is audited |
| `npm run test:e2e` | A throwaway Super Admin signs in with a real authenticator. Every route and tab is walked in light and dark with no console errors, and at phone width with no sideways scrolling and every control named. The screens are driven through their buttons. It removes what it made |

## Not verified

- **Colour contrast** was checked by eye in both themes, not measured by a tool. An automated WCAG audit (axe) needs a new dependency, which was not added.
- **Screen readers.** Keyboard and screen-reader use were not tried by a person. The tests check names, roles and focus handling that Radix provides.
- **Live models.** No live model call ran in the end-to-end suite. Gemini has still not been checked live.
- **Real payments and referrals.** None exist, so none were tested.
