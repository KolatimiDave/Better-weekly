# Better Weekly

A private planning and accountability PWA for two partners. The app covers goals, weekly priorities and rollover, check-ins, habits, shared activities, reviews, inbox, reminder settings and private daily to-dos. Previously opened weeks, priority edits and to-do capture remain available offline. The release checklist records device and delivery evidence still required. See [the release checklist](RELEASE_CHECKLIST.md) for the full v1 criteria.

## Local development

Use Node.js 24.

```sh
npm ci
npm test
npm run dev
```

The test suite runs the database policies against a disposable PostgreSQL instance and test accounts through Chromium desktop and mobile viewports against a local API fixture. `npm run build` produces the Vercel build.

Copy `.env.example` to `.env.local` to point development at an authorized Supabase project. Only use its project URL and publishable key. Supply matching variables in Vercel before deploying. The source repository does not hold workspace content, personal account identifiers, or server credentials.

Apply the SQL migrations in `db/` in order, then deploy the `redeem-invite` Supabase function. Migration 009 schedules in-app reminders on hosted Supabase. Local tests omit that hosting-only migration and verify reminder rules directly. Its entry point accepts sign-up requests before sign-in and authorizes them with an expiring seven-character invitation bound to one email and workspace seat. The function uses the platform-provided service role server-side. Never put that key in Vercel or browser config.

For a new pair, an administrator creates the workspace and two invite rows. Generate two cryptographically random uppercase letters and four digits for each person, separated by one hyphen. Store the SHA-256 hex digest of the normalized email, a colon, and the uppercase code. Share the original code privately with the intended recipient. The service allows five guesses per invitation in an hour. Never record raw codes in this repository or logs. Supabase Auth creates the account and the database redeems its invite and pairs the account in the same transaction. The browser only reads its own membership. The workspace and invitation registries have no client-side access policy.

## Deployments

Git-triggered Vercel deployments are disabled in `vercel.json`. Deploy a tested milestone deliberately from its identified commit. Run the live checks in the checklist before marking the release complete.

## Reminder delivery

In-app reminders run on the hosted Postgres scheduler. Check-ins can also be downloaded as individual calendar events. Push uses the hosted delivery worker and server-held VAPID keys; availability is read from the authenticated public-key RPC. The settings screen enables/disables this device and can queue a self-test notification. The hosted-only migration 015 prepares push delivery; its cron worker is configured separately against the project's exact Edge Function URL. Email uses the same hosted delivery worker with a dedicated sending-only Resend key and authorized sender stored in Supabase Vault as `better_weekly_email_key` and `better_weekly_email_from`. Migration 022 exposes only readiness and the signed-in member's test status; email reminders are opt-in and the test action queues a message only to that account address. Provider acceptance is not proof of inbox delivery. Migration 023 and the send-partner-invite Edge Function let the first member email a fresh invitation to the reserved, unoccupied partner seat from Settings. The server validates the caller, limits sends, stores only a hash of the code and never accepts an arbitrary recipient. A send attempt rotates the old code; a rejected email requires retrying after fixing the sender. Google Calendar uses a dedicated calendar, the calendar.app.created scope, server-side OAuth with PKCE, encrypted refresh tokens and one-way synchronization. Set GOOGLE_CALENDAR_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_SECRET in Supabase Edge Function Secrets, register https://better-weekly.vercel.app/api/google-calendar/callback as the exact redirect URI, apply migration 017 and deploy google-calendar with internal user and runner authorization. Schedule its worker every five minutes with the existing runner token. Users independently select events and reminder lead time. Check-ins cover a rolling 12-week window; agreed activities and quarter-end reviews cover 180 days. Disconnect revokes authorization, erases the encrypted refresh token, and leaves existing Google Calendar events intact. The saved calendar ID allows reuse if the same Google account reconnects; calendar access is checked before reuse. Apply migration 018 for reconnection support. Rotating the OAuth secret requires reconnecting. Google Testing mode requires reauthorization after seven days. The .ics export remains a fallback.

The service worker caches public app assets. Account-scoped copies of opened weeks and queued priority or to-do edits are stored on the device and removed on sign-out. Reconnection submits each queued edit with an idempotency key. Earlier conflicting priority versions can be restored from commitment history.
