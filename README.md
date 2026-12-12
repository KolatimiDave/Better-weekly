# Better Weekly

A private planning and accountability PWA for two partners. This repository contains the first working slice of the product: annual and monthly goals, weekly priorities, check-ins and responses, and individual or combined progress. See [the release checklist](RELEASE_CHECKLIST.md) for the full v1 criteria.

## Local development

Use Node.js 24.

```sh
npm ci
npm test
npm run dev
```

The test suite runs the database policies against a disposable PostgreSQL instance and test accounts through Chromium desktop and mobile viewports against a local API fixture. `npm run build` produces the Vercel build.

Copy `.env.example` to `.env.local` to point development at an authorized Supabase project. Only use its project URL and publishable key. Supply matching variables in Vercel before deploying. The source repository does not hold workspace content, personal account identifiers, or server credentials.

Apply `db/001_weekly_loop.sql` to the dedicated database. Create the two accounts in Supabase Auth and create a workspace and membership rows for their exact user IDs as an administrator. The browser can only read its own membership and cannot create or alter memberships. The workspace registry itself is administrator-only, which accounts for its intentional absence of a client-side access policy.

## Deployments

Git-triggered Vercel deployments are disabled in `vercel.json`. Deploy a tested milestone deliberately from its identified commit. Run the live checks in the checklist before marking the release complete.
