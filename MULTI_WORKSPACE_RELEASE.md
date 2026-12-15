# Multi-workspace release staging

Status: INCOMPLETE. Do not merge or apply to production. This first staged foundation is not a deployable application release.

## Binding invitation requirement

Use exactly two uppercase letters, one hyphen and four digits (seven characters), for example OD-1839. Expiry seven days, single-use, email-bound. The namespace has 6,760,000 values (~22.7 bits), so do not call it a high-entropy token. Generation uses unbiased CSPRNG; use an independently generated server-only HMAC pepper (at least 32 random bytes, base64url), verified email, persistent guessing/issuance limits, and transactional redemption. Never persist/log the raw code. Manual sharing must remain independent of email delivery.

## This commit

- Isolated schema migration: preserves legacy rows; multi-membership constraint and per-workspace realtime revision keys; service-only issuance, rotation, revocation, redemption and listing.
- Staged Edge Function validates verified identity and creates/accepts short codes; secret ACCOUNTABILITY_INVITE_PEPPER must be provisioned securely only at cutover.
- Unit and disposable database tests. No production migration, deployment, or auth configuration changes.
- Legacy signup and single-workspace RPCs remain in main and are NOT yet compatible with multi-membership. Never apply staged SQL before explicit workspace arguments, all policies, notification scheduling, offline queues, calendar, profile/auth and UI integration are complete.
- Legacy reserved invites are deliberately not rotated by the new API until their migration strategy is tested.

## Remaining release gates

Use the consolidated plan and original RELEASE_CHECKLIST.md. Do not mark a checklist item complete based solely on source review. Complete migration and rollback/recovery rehearsal, explicit workspace-aware snapshot/action/offline/link APIs, cross-workspace RLS and foreign-key checks, self-service verified auth and recovery, personal to-dos, workspace UI, realtime/offline scoping, notifications, calendar, Wrapped, deletion and export, security and performance gates, actual email and device evidence. DNS and mail provider remain external blockers. Preserve the current production build until the full consolidated release passes.
