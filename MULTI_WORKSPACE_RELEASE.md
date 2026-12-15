# Multi-workspace release staging

**Status: INCOMPLETE — 89/89 automated tests pass; production cutover is not authorized by test evidence alone. Do not merge or apply staged migrations until the release gates pass.**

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

Production alias independently verified READY at commit 48aa59caec1cca041c351040be8970dc7e7004cc, deployment dpl_DxAM4Ekm71oBzmnA4qXR2E9YCKgT. No production migration, Edge Function update or flag change performed.

Production read-only preflight: migrations 001–023 present; old one-membership restriction still enforced; zero detected cross-workspace reference mismatches or orphan reminder owners. One valid unused legacy invitation and one existing calendar connection must survive. No verified production backup or restored rehearsal exists. Free plan; no paid branch created. Security advisor returned a leaked-password-protection warning, not a comprehensive security audit.

## Remaining cutover gates

1. Create and verify a secure database backup and restore rehearsal. Free plan requires manual backup: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore . Use a private local environment or another authorized secure environment. Never paste database passwords, backup contents, tokens or peppers into chat or GitHub. Include Auth and application schemas, migration history, necessary extension/role configuration; inventory Edge configuration, secrets and external integrations separately. Database dump alone is not a full disaster-recovery plan.
2. Rehearse 024–032 in order on a restored disposable environment; compare row counts, relationships, legacy invitations, existing calendar identity, constraints, RLS and grants; exercise rollback/restore. Confirm recovery procedure before production writes.
3. Run real backend end-to-end with synthetic verified accounts: create/join multiple workspaces, cross-workspace denial, archive/end/block, concurrent actions, offline reconnect, export/deletion request, push/calendar scheduling and legacy client handling. Do not use a separate paid project without approval. Verify aggregate account overview, stress tests, performance, accessibility, responsive layouts and physical devices.
4. Prepare server secret and rollout config, independent invite HMAC pepper, legacy migration compatibility and restricted auth/recovery. Keep ACCOUNTABILITY_ENABLED and ACCOUNTABILITY_PUBLIC_SIGNUP disabled until corresponding gates pass; frontend VITE_MULTI_WORKSPACE and VITE_SELF_SERVICE_ENABLED likewise disabled. A frontend flag is not an authorization control. Verify actual hosted signup settings, anti-abuse protections, verified email, password reset and old signup retirement; configure and test custom SMTP before enabling public signup.
5. Once the backup/rehearsal and remaining applicable acceptance gates pass, schedule a coordinated maintenance window, stop incompatible writers, apply validated migrations and matching Edge Functions, verify integrity and hosted smoke tests before enabling multi-workspace access and promoting the release. Verify legacy clients upgrade safely or fail closed. Do not simply reverse DDL after new writes; restore or use a tested forward recovery with reconciliation.
6. Complete domain/DNS, Resend production email, Google branding/approval and real delivery tests; do not claim optional email sent until provider confirms acceptance, or claim receipt without real mailbox evidence.
7. Reassess the original 100 plus 40 additional acceptance requirements individually, attach evidence, and retain current production until all applicable release gates pass. No partial promotion.
