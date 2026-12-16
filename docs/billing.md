# Plans and subscriptions

People choose a LifestyleOS plan in **Settings → Plan & billing** (`/settings/plan`). Admins manage plans in
**Admin → Subscriptions & Billing**. Payments go through Razorpay Subscriptions, using its server SDK only. Card,
UPI and bank details stay with Razorpay; MichaelOS stores the payment id, amount, status, method name and a failure
reason in our own words.

## What a plan is

`BillingPlan` holds the key, name, tagline, the lines its card lists, trial days, order, whether it is offered or
retired, and whether it is recommended. `BillingPrice` holds one price for one interval (monthly or yearly), in
paise, GST included.

- **Keys** are fixed once made: 2 to 12 small letters, numbers or hyphens. Plan limits (Admin → Features &
  Entitlements → Plan entitlements), AI usage and Razorpay all refer to a plan by its key.
- **The free plan** is the plan of everyone who has no subscription that entitles them. There is exactly one free
  plan (a partial unique index). It has no price and no trial, and it cannot be retired.
- **Prices** cannot be edited in place. A new price adds a new `BillingPrice` row and marks the old one
  `current = false`. People already subscribed keep the price they signed up at. New subscriptions pay the new
  one. Razorpay plans are immutable too, so the gateway plan for a price is made the first time anyone subscribes
  at that price.
- **Removing a plan.** A plan nobody ever subscribed to is deleted, along with its prices and limits. A plan anyone
  chose is retired: hidden from people choosing a plan, and kept for those on it until they change or cancel. A
  retired plan can be restored. It comes back hidden.
- **Plan limits** (records per section, Michael messages a day, sections left out) are per plan key. A plan with
  no published limits has none. Adding a plan can copy another plan's limits, published as a new version of the
  plan limits.

Seeded plans: Free; Plus at ₹299 a month or ₹2,990 a year, with a 14-day trial and marked recommended; Pro at ₹699
a month or ₹6,990 a year, with a 14-day trial.

## Rules for people

`billing-model.ts` holds the rules as pure functions, with tests in `billing-model.test.ts`.

- **Subscribing.** Checkout creates a `CREATED` row and a Razorpay subscription with a UPI Autopay or card mandate.
  Nothing changes until the person approves. An unfinished checkout expires after 30 minutes.
- **Trials.** Only a person's first subscription gets the plan's trial. During it the subscription is
  `AUTHENTICATED`: the mandate is in place and the first charge is at the trial's end.
- **Changing plan.** A switch between paid plans takes effect when the current period ends. The new subscription
  is approved now, scheduled to start at the period end (Razorpay `start_at`). The current one is cancelled at the
  end of its cycle, at Razorpay first, so nobody is charged twice. A later switch replaces a scheduled one.
- **Cancelling.** A paid period runs to its end, then the person is on the free plan. Cancelling during a trial
  ends the trial now. A subscription whose payments are failing ends now. Nothing the person saved is deleted. If
  they are over the free plan's limits, they can still read and delete, but cannot add more.
- **Who is on what.** `ACTIVE` and `PENDING` entitle until the period end plus a 3-day grace for a late renewal.
  `AUTHENTICATED` entitles only while a trial runs. A scheduled subscription entitles nothing until it starts.
  `currentPlanFor` (`billing-service.ts`, cached per person) is the one answer. Plan limits (`plan-service.ts`) and
  the features a plan leaves out (`feature-access.ts` and `src/proxy.ts`) use it.

## Where the code is

| Part | File |
| --- | --- |
| Rules (pure) | `src/lib/billing-model.ts` |
| The plans everyone reads (cached) | `src/lib/billing-catalog.ts` (`getPlanCatalog`) |
| Razorpay and the test gateway | `src/lib/billing-gateway.ts` |
| The only writer of `Subscription` and `BillingPayment` | `src/lib/billing-service.ts` |
| Admin reads and plan writes | `src/lib/admin/billing-admin-service.ts` |
| Personal routes | `src/app/api/billing/*` (session and LifestyleOS access, 10 changes a minute) |
| Admin routes | `src/app/api/admin/billing/*` (`billing.read`, `billing.plans`, `billing.refund`) |
| Screens | `src/components/settings/plan-settings.tsx`, `src/components/admin/screens/billing-plans.tsx` |
| Upkeep | the `billing-upkeep` scheduled job: expires stale checkouts, asks Razorpay about subscriptions whose period ended without word from it (20 a run) |

Every admin change asks for a reason and writes an audit row in the same transaction. Retiring or deleting a plan
also needs the typed phrase (`RETIRE KEY` or `DELETE KEY`). An edit made against an old copy of a plan is refused
(`expectedUpdatedAt`). Only the Finance admin role has `billing.plans` and `billing.refund` by default. Other admins
see the screens read-only.

## Setting up Razorpay

Set these on the server. The admin Integrations screen shows whether they are set, never their values.

| Variable | What it is |
| --- | --- |
| `RAZORPAY_KEY_ID` | The key id (public; Checkout uses it in the browser) |
| `RAZORPAY_KEY_SECRET` | The key secret (server only) |
| `RAZORPAY_WEBHOOK_SECRET` | The secret you choose when you add the webhook |

In the Razorpay Dashboard → Webhooks, add `https://<your domain>/api/billing/webhook` with the secret above and
these events: `subscription.authenticated`, `subscription.activated`, `subscription.charged`,
`subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`,
`payment.failed`, `refund.processed`. Pausing is not used: a paused subscription's events are recorded and ignored.

The webhook checks the signature (HMAC-SHA256 of the raw body, compared in constant time), takes at most 256 KB,
and records each event id once (`BillingWebhookEvent`), so a repeated delivery changes nothing. An event it could
not apply answers 500, so Razorpay retries it. Without `RAZORPAY_WEBHOOK_SECRET` it answers 503. Maintenance mode
does not refuse it, because it reports money that already moved.

Refunds are made in the Razorpay Dashboard for now. The payment shows as refunded when Razorpay reports it.

## Without keys: the test checkout

With no Razorpay keys, a development server uses a test gateway. Checkout shows **Approve test payment** and
**Fail the payment** buttons, and no money moves. It is never used when Razorpay keys are set, when
`VERCEL_ENV=production`, or when `BILLING_TEST_GATEWAY=off`. A production build without keys allows it only with
`BILLING_TEST_GATEWAY=on`. Otherwise people see paid plans as not open yet.

## Tests

- `npm run test:unit`: `billing-model.test.ts` (rules), `plan-limits-model.test.ts`, `features.test.ts` (a plan's
  exclusions apply to its own subscribers only).
- `npm run test:billing` (dev server running, no Razorpay keys): authorization, isolation between two people, the
  flow through the test checkout, the unsigned webhook, and admin plan changes with their audit rows.
- `npm run test:admin-authorization`: every admin billing route refuses non-admins, admins without a code and
  admins without the permission.

## Not verified

Live Razorpay has not been exercised: no real checkout, mandate, renewal or webhook delivery. The Razorpay
code follows its documented API (subscriptions with `start_at`, `total_count`, `expire_by`; the checkout signature
on `payment_id|subscription_id`; the webhook signature on the raw body). Test it in Razorpay's test mode before
taking real payments. The mobile apps do not offer plans. Selling plans inside the iOS or Android app would come
under the stores' in-app purchase rules.

## Account deletion

Deleting an account cancels its subscriptions at Razorpay first. If that fails, deletion is refused with
`SUBSCRIPTION_BLOCKS_DELETION`, so nobody keeps being charged for an account that no longer exists. The person's
subscriptions are deleted with the account. Their payments are kept without the person (`userId` set to null),
because they are tax records.
