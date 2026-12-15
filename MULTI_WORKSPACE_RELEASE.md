# Multi-workspace release staging

**Status: INCOMPLETE — do not merge, enable feature flags, or apply migrations to production.**

## Binding invitation requirement

Exactly two uppercase letters, one hyphen and four digits (seven characters), e.g. OD-1839. Seven-day expiry, single-use, intended verified email, workspace scope. The namespace has 6,760,000 values (~22.7 bits), so use an unbiased cryptographic generator, independent server-only HMAC pepper (at least 32 random bytes, base64url), persistent issuance/guessing limits and transactional redemption. Never persist/log raw codes. Manual sharing is independent of email delivery.

## Implemented on this branch

- Staged migrations 024–026: multi-membership and account profiles; scope shared data and signals by workspace, personal to-dos by account; scoped snapshots/actions, priority links, offline receipts and reminder keys.
- Staged service-only invitation issuance, listing, rotation, revocation and redemption with verified email binding, expiry, persistent limits and atomic membership creation. Legacy rows preserved in disposable database tests.
- Disabled-by-default account hub, workspace cards and switching, manual create/copy/share/join/revoke/rotate, account profile, personal to-dos, signup/recovery screens, scoped routes/cache/drafts/queued edits and realtime adapters.
- Existing legacy API and feature path retained for production. ACCOUNTABILITY_INVITE_PEPPER is not provisioned; new Edge Function and database migrations are not deployed. Public signup is not enabled.

## Verification checkpoint

- Production commit 48aa59caec1cca041c351040be8970dc7e7004cc remains READY, unchanged.
- Preview foundation 68/68 passed; explicit context 70/70 passed; personal account foundation 72/72 passed.
- Latest tested revision 745685a17f0d25295b86849148f2e46e6bf6850a: 75 of 76 automated tests passed; preview dpl_AYEewt9kndPzPYDLsSAgS7Pzzscs failed. New multi-workspace Chromium test timed out waiting for the saved Career goal label. Earlier runs reached the personal to-do step, but had ambiguous test locators. Investigate the intermittent save/refresh behavior and rerun the complete suite. Do not mark it passed.
- These test counts are not the original 100 or expanded 140 acceptance checks. No checklist item is closed solely from code review or fixture tests.

## Remaining release gates

- Diagnose browser failure; ensure request version and refresh handling cannot discard a successful update; run full browser matrix with real staged backend.
- Complete verified public auth/recovery, server-side rollout gate, anti-abuse controls, restricted recovery state, old-invite transition and production mail setup.
- Complete workspace lifecycle (leave, archive, block/remove), export/deletion, Wrapped, multi-workspace reminders/email/push/calendar/settings, legal changes and account realtime.
- Harden offline invalidation, revoked workspace quarantine, account switching, cross-workspace RLS and relationship checks. Verify all legacy RPCs and background jobs, including security-definer grants, before migration.
- Rehearse migrations and rollback with backups, apply only after staged end-to-end tests and security gates; verify the original release checklist plus all 40 added acceptance checks. Actual mail, Google approval, physical device and backup/restore evidence remain external gates.
- Preserve current production until all applicable gates pass. No partial production release.
