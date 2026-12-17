# Multi-workspace release staging

**Status: BACKEND MIGRATED; RELEASE INCOMPLETE. 89/89 previously reported automated tests pass. Production frontend promotion remains gated on hosted end-to-end acceptance.**

## Binding invitation requirement

Exactly two uppercase letters, one hyphen and four digits (seven characters), e.g. OD-1839. Seven-day expiry, single-use, intended verified email, workspace scope. The namespace has 6,760,000 values (~22.7 bits); use an unbiased cryptographic generator, independent server-only HMAC pepper (at least 32 random bytes), persistent issuance/guessing limits and transactional redemption. Never persist/log raw codes. Manual sharing is independent of email delivery.

## Implemented on this branch

- 024–026: multi-membership and account profiles; personal to-dos; workspace-scoped snapshots/actions, priority links, offline receipts and reminders; service-only invitation issuance, listing, rotation, revocation and redemption.
- 027: one Google Calendar connection per account, workspace-specific event identities, legacy event-key continuity, push-device fanout, scoped reminder links and email self-test.
- 028: rename, personal archive/restore, relationship ending, blocking/unblocking; restrictive RLS and write guards on ended workspaces; revoked invites, suppressed delivery and offline quarantine. Ending prevents both members accessing shared records without deleting them; archiving affects only the actor.
- 029: authored account export without partner-private content, credentials or invitation digests; account revision stream; password change reauthentication and recovery route guard.
- 030: workspace-scoped full-quarter Wrapped metrics and missing-history handling; password-confirmed deletion request/cancellation/status. Requests are not automatic deletion: a secure operator workflow must resolve them, revoke connected credentials and respect shared history.
- 031: verified recipient invitation preview and explicit confirmation, reserved legacy seat compatibility, explicit legacy rotation and guarded old signup path.
- 032: optional invitation email reservation bound to issuer, recipient and exact invite; rate limiting, provider idempotency, manual sharing fallback, legacy revoke handling, updated public policies.
- Disabled-by-default frontend account hub, workspace switcher, manual invitation sharing, personal account settings, scoped routes/cache/drafts/queued edits and realtime adapters.

## Verified checkpoint — 2026-12-15

| Revision | Vercel preview | Automated tests |
|---|---|---|
| 8277113 | dpl_639MW3NadbDMXG62GvFrWayQAXKH | 76/76 |
| 78a47e7 | dpl_4Tg4aCcXWFEkjtxLyY3e9mbMT8V7 | 79/79 |
| 86d7fe4 | dpl_B2p7TD18ztTjTdoaTAjk3qJK1cV3 | 80/80 |
| 7d5ca48 | dpl_7kUSMQChaTAJwt2zcxbSLCCUvNYz | 82/82 |
| 3e195b2 | dpl_nvVHMYfRunX1kTpP9vQNRbv7LkBM | 85/85 |
| 2601f42 | dpl_GeRbHQEXUYHCT7J7nLm6frZw3d7T | 87/87 |
| f542c23 | dpl_CFvsekYCSAmuupz8KbunHT9GZ6bY | 89/89; 0 failures, 0 skips |

Latest preview READY, Vite build successful. Browser tests use fixtures; migration tests use disposable database; no hosted multi-workspace acceptance implied. Test count is not the 140 acceptance-check count.

Production alias was previously verified at commit 48aa59caec1cca041c351040be8970dc7e7004cc, deployment dpl_DxAM4Ekm71oBzmnA4qXR2E9YCKgT. No new frontend promotion performed in the hosted migration and integration passes.

## Hosted cutover evidence — 2026-12-15

- Owner explicitly waived full backup and restored-copy rehearsal for this test-only deployment, accepting possible loss of test data. No local setup, new project or paid branch was required.
- All nine exact staged migration scripts from f542c23 were rehearsed in a single rollback-only transaction against hosted PostgreSQL 17.12; post-rollback checks confirmed the old schema and counts. All nine were then applied individually and recorded in migration history (001–032 present). Do not reapply them.
- Before/after inventory: 1 auth user, 3 workspaces, 1 membership, 1 valid legacy invite, 1 calendar connection; all preserved. 1 account profile created; zero public tables without RLS. 
- Verified all 11 public accountability_* functions denied EXECUTE to anon and authenticated roles.
- Hosted rollback-only synthetic database integration test passed: profile trigger, two concurrent accountability memberships, wrong recipient rejection, single-use invite, separate goal snapshots, authorized partner read, outsider denial, personal todo privacy, archive/restore, end and history retention. Used database roles and fixture identities, not live GoTrue login sessions. Confirmed zero residual fixture accounts and unchanged production inventory.
- Deployed reviewed Edge Function files from f542c23: accountability v1 (gateway JWT verification on, additionally verifies user in handler); redeem-invite v10 and google-calendar v6 (retained existing gateway settings and handler-level checks). Deployment ACTIVE is not runtime acceptance.
- Email provider key and sender are present (boolean checks only; no secrets read into the record); actual delivery and custom Auth SMTP are not verified. Calendar, push delivery and reminder cron jobs active at five-minute, one-minute and one-minute schedules; delivery and successful worker execution require separate evidence.
- Leaked-password protection is a Pro-plan feature per Supabase password-security documentation; no upgrade authorized. Record risk on Free, verify strong password policy and verified email before public signup. Restricted-table no-policy advisor findings are informational; do not add permissive policies to silence them.

## Remaining gates

1. Configure the server-only independently generated invitation HMAC pepper and rollout flags using secure Supabase project secret management; the connected interface does not expose secret or Auth settings writes. Never put secret values in Git, browser builds or chat. Keep public signup disabled until native verified signup, SMTP, recovery and legacy-path retirement pass. Verify the actual settings rather than assuming default flags reflect dashboard configuration.
2. Run actual Auth/Edge/browser integration against controlled synthetic accounts: login, create/join, concurrent redemption, expiry/rotation, workspace isolation, lifecycle, offline reconnect, export/deletion request, push/calendar and legacy clients. The SQL-role rehearsal is partial evidence only.
3. Verify real delivery, domain/DNS, sender identity and Google branding/approval as applicable; test actual inbox receipts and calendar event lifecycle. Verify secure operator deletion workflow.
4. Re-run clean test/build, verify current Vercel preview and frontend flags, performance/accessibility and physical devices. Reassess original 100 plus additional 40 acceptance checks individually. Promote the tested production revision only after applicable release gates pass; no partial frontend promotion.
5. Full backup/restore was waived, not passed. Revisit recovery before onboarding real users. Do not reverse DDL after new writes without a tested recovery strategy.

## Email, domain and release validation — 2026-12-15

- Owner confirmed custom SMTP, email confirmation/password settings and Edge secret setup. Public Auth settings endpoint independently confirmed email authentication enabled, email confirmation required, native signup enabled. Actual Auth SMTP verification and password recovery receipts still need real user acceptance; app-level email is separate.
- Resend domain verified by owner. Updated application sender to Better Weekly <betterweekly@davidolukolatimi.cv>; sent controlled test to connected owner mailbox; provider HTTP 200 and inbox receipt confirmed. No provider credentials exposed. Vercel nameservers now exclusive and Better Weekly custom subdomain verified; Render portfolio DNS retained.
- Additional hosted transaction assertions passed: confirmed invitation preview, recipient/workspace binding, email reservation/idempotency, private export, Wrapped scoped metrics/empty history, offline duplicate handling, deletion request/cancellation. No fixture accounts or secrets remained after tests. Full Auth login automation was blocked; SQL-role fixtures are not equivalent to verified live sessions.
- Accountability Edge v5 exact-origin preview allowlist; live checks returned 401 for unauthenticated callers from the canonical, custom and protected preview origins, 403 for an untrusted origin. Existing production database and registered account preserved.
- Fresh Vercel npm ci/test/build at e1d10a5: 89/89, zero skipped or failures. Fixed legacy fixture flag inheritance, removed legacy signup fallback in multi-workspace mode, cleared successful auth forms and their dirty-state guard. At 3873e63: 91/91, zero skipped or failures; Vercel preview READY (dpl_4F2HwT1Ge2pEcGAeWN664w2P73H4). Latest cb13d2d adds calendar exact-origin/callback selection and regression test; Google Calendar Edge v10 deployed ACTIVE; latest Vercel preview dpl_6xwxn77pye4gYdWfYScRj4ooc67d triggered. Record final build result separately.
- Preview-only VITE_MULTI_WORKSPACE and VITE_SELF_SERVICE_ENABLED enabled, Vercel SSO protection confirmed. Production variables and production alias unchanged. Stable preview: https://better-weekly-git-release-multi-workspace-gptplusgroup5-6319.vercel.app .
- Remaining: validate actual hosted signup/verification, login, invite create/redeem, password recovery and redirect settings on protected preview; retire legacy registration via ACCOUNTABILITY_PUBLIC_SIGNUP=true immediately before approved promotion. Verify exact Google OAuth redirect URIs for custom domain and preview if connecting from those origins; original Vercel callback retained. Physical-device push, Google OAuth connection and remaining acceptance checks require actual devices/accounts. No production frontend promotion or release-complete claim.

## Branded authentication mail — 2026-12-15

- User supplied Resend Insights screenshot: delivered email has a single needs-attention warning, link URL domain mismatch (Supabase project host versus davidolukolatimi.cv). Subdomain recommendation is secondary; tracking was not configured. Earlier ordinary Resend retest passed SPF, DKIM and DMARC and landed in the inbox. This supports correcting the flagged link mismatch, not assuming it is the sole spam-filter cause.
- Staged dedicated `/auth/confirm` page on release/multi-workspace; token hash in URL fragment, removed before verification, explicit confirmation button, allowlisted email/recovery types, ephemeral Supabase session, no arbitrary redirect, recovery session bound to returned user, password confirmation, local session signout after completion. Page has no-store and no-referrer headers and no third-party tracking.
- Supabase confirmation and recovery templates must remain unchanged until this route is publicly available on `https://betterweekly.davidolukolatimi.cv/auth/confirm` and live verification has been tested. Do not switch templates to a route missing from production.
- Proposed template hrefs: `https://betterweekly.davidolukolatimi.cv/auth/confirm#type=email&token_hash={{ .TokenHash }}` and `https://betterweekly.davidolukolatimi.cv/auth/confirm#type=recovery&token_hash={{ .TokenHash }}`. Keep the existing subject and body. Existing links issued before the switch remain usable until expiration, subject to prior redirect configuration.
- New unit and fixture-browser tests staged; Vercel clean build started for fd349a9, deployment dpl_41QG1uXWoVtzcAbHd66LTMVsSVfy. No production promotion or Auth template change performed. Actual fresh messages must be checked in Resend Insights and recipient inboxes after cutover; inbox placement not guaranteed. Avoid sharing screenshots containing live token hashes.

## Authentication UI refinement — 2026-12-15

- User confirmed the branded-email fix reached the inbox. Public hotfix at 4c880dd (deployment dpl_972SemundpzTtJS1QaLR6AMUz9sW) passed 65/65 tests and public verification route returned HTTP 200. Supabase template changes made by owner; no further email configuration changes in this UI pass.
- Shared auth card for sign-in, signup, recovery and reset; consistent branded verification layout; full-width primary actions, recovery/signup links directly after the form, low-emphasis install action, legal links in a compact footer, clear back-to-sign-in action. Scoped CSS avoids modifying workspace forms.
- Excluded only authentication forms from dirty-work tracking; existing in-app edit warnings and busy-submit guard retained.
- Added desktop and mobile browser regression coverage for navigation after typed credentials, signup/recovery back links, form button sizing, legal footer order and no horizontal overflow.
- Release preview build at 4abafaf (dpl_8njH242D1eZJgVsKsSCJT5XPSLFV) triggered with full npm test/build gate. No production promotion or Supabase/Resend configuration changes in this pass.

## Consolidation and production cutover — 2026-12-15

Owner confirmed working branded authentication email delivery and completed password recovery, then explicitly requested the consolidated release on production. Production previously served a legacy hotfix and could strand newly registered users without membership on a pairing-only screen. The release branch contains all hotfix changes plus the migrated account/workspace experience.

- Latest account hub has explicit create/join onboarding, mobile navigation, personal tasks, clear empty and retry states, canonical authenticated home route, and distinct workspace failure state. Removed Privacy/Terms from signed-in account menus; retained the public legal pages and authentication footers. Existing security/authorization rules and invite code format/expiry remain unchanged.
- New production registration uses verified Supabase Auth, then scoped invitation preview/join. Retired legacy auto-confirm registration and legacy invitation email issuance endpoints with explicit 403 responses. This replaces the secret-only legacy shutdown requirement without changing any secret. Existing valid legacy codes can still be joined through the verified flow where supported.
- Invitation share/email and reminder email URLs use the verified branded domain. Auth confirmation templates, SMTP, DNS, existing account credentials and database schema unchanged.
- Baseline immediately before consolidated cutover: 3 registered/verified accounts, 3 account profiles, 4 workspaces, 2 memberships, 1 calendar connection, no public base tables without RLS. Actual inbox delivery and password recovery confirmed by owner; hosted SQL rehearsal, mock-browser checks and user reports do not substitute for every live acceptance check.
- Production and preview frontend feature flags enabled for the next build. Preserve existing records and retain prior deployments for rollback. Physical-device push, full live two-account invite lifecycle, Google OAuth callback on custom host and operator deletion workflow still require real-world acceptance. Backup/recovery rehearsal explicitly waived earlier. Do not claim all 140 acceptance requirements passed.

## Account-based invitation cutover — 17 December 2026

- Added migration 033 (account invitation links), reusing the existing private invitation table and workspace capacity constraint. Existing memberships and pending email-bound invitations were preserved; production counts before/after migration were four workspaces, three memberships and one pending modern invitation.
- The verified-email recipient can discover an invitation without possessing a code, even if registration occurs later. Open links use a cryptographically random 256-bit token with a stored SHA-256 digest. Only explicit acceptance consumes a link; access still requires a verified account. The workspace row lock, pair advisory lock and unique member-position constraint enforce one partner. One outstanding invitation per workspace, seven-day expiry, replacement confirmation and revocation remain in place.
- The account-level Invitations centre and persistent banner are accessible while using other workspaces. The create flow asks for a workspace name only; invitations can be issued later from workspace settings. A declined email invitation does not occupy the partner slot. Dismissing an open link only clears the local preview.
- Hosted rollback-only SQL rehearsal passed verified-email discovery, wrong-recipient rejection, decline, link preview without redemption, missing bearer rejection, acceptance, reuse rejection, capacity enforcement, and service-role-only execution grants. All test records were rolled back.
- Frontend build at a765911f858e15b155c3c50b2aa31126b983d6f0 passed 101/101 automated tests, including delayed signup and isolated workspaces. Production deployment dpl_25kU8ZiwivV6v8DhyBYjADXZM8H3 was verified on both public aliases. The accountability Edge Function was then updated to version 8 (ACTIVE, JWT verification enabled), retiring code create/rotate/preview/join/email API actions with an update-required response.
- Real email delivery, a real new-account registration, and acceptance on physical devices are still acceptance checks; automated browser tests use mocked accounts. Open-link recipients who leave the original browser tab during email verification can reopen the shared link after verifying their email. No changes were made to SMTP, DNS, auth settings, calendar configuration or existing membership data.
