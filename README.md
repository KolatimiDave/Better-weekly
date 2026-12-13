# Better Weekly

A private planning and accountability PWA for two partners. This repository contains the first working slice of the product: annual and monthly goals, weekly priorities, check-ins and responses, individual or combined progress, and private daily to-dos with searchable completion history. See [the release checklist](RELEASE_CHECKLIST.md) for the full v1 criteria.

## Local development

Use Node.js 24.

```sh
npm ci
npm test
npm run dev
```

The test suite runs the database policies against a disposable PostgreSQL instance and test accounts through Chromium desktop and mobile viewports against a local API fixture. `npm run build` produces the Vercel build.

Copy `.env.example` to `.env.local` to point development at an authorized Supabase project. Only use its project URL and publishable key. Supply matching variables in Vercel before deploying. The source repository does not hold workspace content, personal account identifiers, or server credentials.

Apply the SQL migrations in `db/` in order, then deploy the `redeem-invite` Supabase function. Its entry point accepts sign-up requests before sign-in and authorizes them with an expiring seven-character invitation bound to one email and workspace seat. The function uses the platform-provided service role server-side. Never put that key in Vercel or browser config.

For a new pair, an administrator creates the workspace and two invite rows. Generate two cryptographically random uppercase letters and four digits for each person, separated by one hyphen. Store the SHA-256 hex digest of the normalized email, a colon, and the uppercase code. Share the original code privately with the intended recipient. The service allows five guesses per invitation in an hour. Never record raw codes in this repository or logs. Supabase Auth creates the account and the database redeems its invite and pairs the account in the same transaction. The browser only reads its own membership. The workspace and invitation registries have no client-side access policy.

## Deployments

Git-triggered Vercel deployments are disabled in `vercel.json`. Deploy a tested milestone deliberately from its identified commit. Run the live checks in the checklist before marking the release complete.
