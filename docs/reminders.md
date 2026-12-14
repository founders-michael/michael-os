# Task reminders and notifications

A task can carry a **Remind me** date and time (on the owner's clock). When it comes due, the owner gets an
in-app notification under the bell and/or an email, as set in **Settings → Notifications**.

Settings are per channel (in-app, email) and per category (tasks, goals, habits), all on by default
(`src/lib/notification-preferences.ts`). A channel's main switch is derived: on while any of its categories is
on, off when all are; switching it sets every category of that channel. Task reminders follow each channel's
Tasks switch; habit nudges and goal check-ins follow the Habits and Goals switches.

## Habit nudges and goal check-ins

Scheduled digests, configured under **Settings → Notifications → Schedule** (`src/lib/digest-schedule.ts`,
stored in `DigestSchedule`, on the profile's clock):

- **Habit nudges:** Off, every morning (default 08:00), every evening (default 20:00), or both. Morning lists the
  habits scheduled today; evening lists only those still open. Nothing is sent on a day with nothing to list.
- **Goal check-ins:** Off, daily, weekly (default Monday 09:00) or monthly (the 1st). Each active goal's progress,
  target date and time left, milestones and next step (the next unfinished milestone). Nothing is sent without
  an active goal.
- **Defaults:** created when onboarding completes; existing onboarded users were given them by the migration.
- **How they are sent** (`src/lib/digest-service.ts`, from the same job): each run first gives a send time to any
  schedule that is on but has none (new users, a time-zone change, a crash), then claims due sends in one
  statement (`FOR UPDATE SKIP LOCKED`), sets the next times in one statement, loads habits or goals for the whole
  batch in one query, and delivers per the switches. A send more than six hours late is skipped and rescheduled.
- Changing the time zone (profile or routine) clears the stored times; the next run recomputes them.

## Accountability check-ins (PR 3)

Configured on the **Check-in** screen (`src/lib/check-in-schedule.ts`, stored on `DigestSchedule`, in-app only
through `NotificationPreference.inAppCheckIns`):

- **Off by default.** Daily (default 20:30), weekly (default Sunday 18:00), or both — on the weekly day the weekly
  check-in replaces the daily one, so there is at most one a day. A pause skips every day through a chosen date
  (at most 90 days ahead); turning them off clears the schedule.
- **The notification is short and factual** (how many tasks were completed in the period); the check-in itself is
  computed when the user opens it (`getCheckIn`, `src/lib/check-in-service.ts`) from the Daily and Weekly Review,
  goals, projects, habits, focus sessions and the ranking — facts kept apart from suggestions, no blame
  (`accountability-model.ts`, tested against a list of words it never uses). It is never stored and never written
  by a model.
- **How they are sent:** `runDueCheckIns`, after the digests, with the digests' claim (`FOR UPDATE SKIP LOCKED`)
  and next-time writer; the batch's completion counts are one statement. Each notification has a dedupe key
  (`check-in:<period>:<date>`, partial unique index on `Notification`), so a rerun or an overlapping run never
  sends one twice. Not delivered: no LifestyleOS, the bell switch off, or more than six hours late.

## Proactive alerts (PR 3)

Configured under **Settings → Notifications → Alerts** (`src/lib/proactive-model.ts`, stored on `DigestSchedule`,
in-app only through `NotificationPreference.inAppAlerts`). Seven deterministic triggers, each stating the figures
it fired on and one in-app action: an overlap on tomorrow's calendar, tasks due tomorrow with no time planned (or
more than tomorrow's availability), a milestone due within three days, an open habit with a streak of three or
more (from midday), a high-priority task past its date, a week whose estimates exceed availability (only when
availability is set), and a goal whose forecast says its pace won't reach the date. No model runs.

- **On by default**, evaluated once a day at the chosen time (default 18:00); each trigger can be muted, and
  alerts can be turned off. Never in the user's sleep hours (profile bedtime → wake-up): a time inside them moves
  to wake-up, and a late run that lands in them is skipped.
- **Frequency:** at most one alert per trigger and three a day. Dedupe keys carry a period — a goal or habit at
  most once a week, a milestone once per target date, tomorrow's plan once per day — so the same alert never
  repeats inside its period.
- **How they are sent:** `runDueAlerts` (`src/lib/proactive-service.ts`), after check-ins, with the same claim;
  the whole batch's records are loaded in a fixed set of `userId IN …` queries, evaluated, and written with
  `skipDuplicates`. Settings → Notifications shows the same evaluation for the user ("Right now"), writing nothing.
- Existing users got the default schedule on the first run after the migration; on the shared dev database that
  includes real dev accounts.

## Announcements

Product news an admin writes in the console (Notifications → Announcements), sent by the `announcements` job
(`src/lib/admin/campaigns-service.ts`). In the app it is on until the user turns it off; by email it is off until
they ask for it (Settings → Notifications → Product news). Each person gets one at most: one delivery row per
channel, and one bell notification per announcement (`campaign:<id>`, the same partial unique index as check-ins).

## Pausing a type

An admin can pause a type on a channel for everybody (`src/lib/notification-switches.ts`, published as product
configuration). Every sender reads it. Pausing one never changes what a user chose in their own settings.

## How a reminder is sent

`/api/internal/reminders/run` (`src/lib/reminder-service.ts`) sends every due reminder. It is called by a
scheduler, never by a browser:

- **Production:** the host's cron, every 1–5 minutes, sending `Authorization: Bearer $CRON_SECRET`. On Vercel,
  set `CRON_SECRET` on the project and add a cron for `/api/internal/reminders/run` in `vercel.json`
  (Vercel sends the header itself). Not configured yet: deployment is still to be decided.
- **Locally:** `npm run dev` runs the job every minute by itself (`src/instrumentation.ts` →
  `src/lib/dev-reminder-loop.ts`, calling the same endpoint with `CRON_SECRET`, development only). Set
  `DEV_REMINDER_LOOP=off` in `.env.local` to stop it; `npm run reminders:run` still runs it once on demand.

The endpoint refuses every caller when `CRON_SECRET` is unset or shorter than 32 characters.

One call runs every job in order (`src/lib/scheduled-jobs.ts`; names and rules in `scheduled-jobs-model.ts`): task
reminders, digests, check-ins, alerts, announcements, retry-key clean-up, then service checks and log pruning. A job that fails does
not stop the ones after it, but the call answers 500 and names it in `failed`. An admin can pause a job that is not
critical or run one now from Background Jobs; a paused job is skipped and named in `paused`. Each run adds to the
hourly totals (`OpsMetricHour`); only a run that sent something, failed or was started by hand gets its own `JobRun` row.

Guarantees:

- **Never twice.** Due reminders are claimed in one statement (`FOR UPDATE SKIP LOCKED`) that stamps
  `reminderSentAt` before delivery, so overlapping runs never take the same one. A crash after the claim loses
  that reminder rather than sending it twice.
- **Not delivered** (but claimed, so they are not retried): the task is completed; the reminder is more than a
  day late (the job was down); the owner no longer has LifestyleOS; the channel is off.
- **At most 100 per run**, read through the partial index `Task_due_reminder_idx`.
- **Changing a reminder re-arms it**; clearing removes it. A repeating task's next occurrence gets a reminder at
  the same time, relative to its due date.

## Email

Every email is a React Email template in `src/emails/`, rendered to HTML and plain text and sent through Resend
by the existing `sendEmail` (`RESEND_API_KEY`, `EMAIL_FROM`).

- **Look, in one place:** `src/emails/theme.ts`: brand name, fonts, colours, corner radii, the logo, and each
  kind's accent and kicker (task green, goal blue, habit amber). Change it there and every email follows.
- **Frame:** `src/emails/components.tsx` (`EmailLayout`): the Michael logo on top of every email, the card with
  its kicker, title and button, and the footer with the Settings → Notifications link. Templates never restyle it.
- **Templates:** `task-reminder.tsx`, `habit-digest.tsx`, `goal-digest.tsx`, listed with their subject lines
  in `src/emails/render.ts`. Each renders only the fields it is given.
- **Extra content without a new template:** every template accepts `extras` (`src/emails/types.ts`): a different
  opening line, more labelled details, a highlighted note, a second link and a line above the footer.
- **The logo** is attached inline (`cid:michael-logo`, `src/lib/reminder-email.ts`), so it shows in every client
  without the app being hosted and without "show images" prompts. Source: `src/emails/assets/michael-logo.png`.
- **Iterating:** `npm run email:preview` writes each template with sample content (`src/emails/samples.ts`) to
  `.email-previews/` to open in a browser; `npm run email:send-samples -- you@example.com` sends all of them.

Templates: `task-reminder.tsx`, `habit-digest.tsx`, `goal-digest.tsx`. Each email links to Tasks and to Settings → Notifications, and carries a
`List-Unsubscribe` header pointing there. Only verified addresses are emailed; `@example.test` and other
reserved test domains never are.

## Tests

`npm run test:reminders` (dev server running, `CRON_SECRET` in `.env.local`): authorization on every route and
on the job, exactly-once delivery under overlapping runs, settings, isolation, re-arming, the not-delivered
cases, repeating tasks, and the database rules. The job processes every due reminder in the database it runs
against, so on the shared dev database it may also deliver a real dev user's due reminder.
`npm run test:announcements` covers the product-news setting and delivery: once per person under overlapping runs,
opt-outs, suspension, approval and schedule.
`npm run test:advanced-intelligence` covers check-in and alert delivery: once per key under reruns, the bell
switch, sleep hours, muting, off, and isolation between users.
