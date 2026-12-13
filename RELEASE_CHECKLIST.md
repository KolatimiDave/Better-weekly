# Better Weekly v1 release checklist

Every check below must pass before v1 is called complete. Record the commit or deployment, environment, and result for each check. Use automated tests where possible and two authorized accounts on separate devices for live privacy, delivery, and sync. For failures, reproduce the problem in a test before fixing it and rerun neighboring flows afterward. Keep sample data out of the release workspace.

The complete Review Wrapped experience is a later release. V1 must capture trustworthy history and clearly label any concept preview. A test against a local fixture alone does not close a check that calls for a hosted service or physical device.

## Accounts and permissions

- [ ] **001. Authorized setup.** Create the two real accounts and pair them into one workspace. Each account sees one workspace and can identify its partner.
- [ ] **002. Independent sessions.** Sign in as each partner on different devices, reload both, and verify each remains signed in as the correct person.
- [x] **003. Expired session.** Expire a session while the app is open. The app recovers through normal session renewal or asks the user to sign back in with a clear path forward.
- [x] **004. Sign-out privacy.** Sign out on a shared phone and sign in as the other partner. Previous cached private items and drafts are inaccessible, including through Back.
- [x] **005. Two-person limit.** Try reusing an accepted invitation or adding a third member. Membership stays at two and neither member loses access.
- [ ] **006. Signed-out access.** Open a saved deep link and request the underlying data while signed out. Workspace details stay hidden behind sign-in.
- [ ] **007. Workspace isolation.** Sign in with a third test account and verify reads and mutations against another workspace are denied, even with a valid record ID.
- [ ] **008. Shared goal access.** Both partners can read all goals and priorities in their workspace. Ownership governs edits and cannot be reassigned through the app.
- [ ] **009. Published reflection access.** Both members can read published reflections in their workspace. Only the author can edit them; other workspaces cannot access them.
- [x] **010. Private to-do access.** The partner cannot list, search, open, or modify the owner’s daily to-dos or their completion history.

## Goal hierarchy and weekly priorities

- [x] **011. Annual goal creation.** Save an annual goal with a valid year and verify it appears under that year on both accounts after refresh.
- [x] **012. Monthly goal requires an annual parent.** Save a monthly goal under a valid annual goal. Verify a blank, stale, or unauthorized parent cannot be used.
- [ ] **013. Priority requires a monthly parent.** Add a priority only after selecting a valid monthly goal. Verify the priority, monthly goal, and annual goal are linked on its detail screen.
- [x] **014. Goal scoping.** Switch between your goals and your partner’s read-only view. Check that names, owners, months, and counts stay consistent.
- [x] **015. Priority limit.** Add one, two, then three priorities for each person. A fourth is rejected even when the third slot is claimed concurrently.
- [ ] **016. Boundary weeks.** Review a week spanning two months or a year boundary. Available monthly parents and date labels follow the dates in that week.
- [x] **017. Inline editing.** Open a priority and find its status, blocker, title, and goal link without opening a generic update dialog. Only owners see editable controls.
- [ ] **018. Rename continuity.** Rename a priority and verify its ID, linked goal, check-ins, notifications, and carry history stay attached. Show the earlier title in history.
- [x] **019. Priority statuses.** Move a priority through on track, blocked, completed, and reopened. Verify Week and Progress reflect the same status.
- [ ] **020. Validation feedback.** Submit a blank title, an invalid date, or a missing goal link. The relevant field explains the error while preserving the rest of the form.

## Check-ins and weekly cadence

- [x] **021. Lagos week boundary.** Cross midnight on Sunday in Africa/Lagos from a phone set to another time zone. Both devices open the same new Monday week.
- [ ] **022. Default check-in days.** Verify Wednesday, Friday, and Sunday are the default days in the app and reminder schedule.
- [x] **023. One-off reschedule.** Reschedule a check-in for one week. Both partners see the new date and the following week uses its default.
- [ ] **024. Week-specific links.** Open a historical Week link to Wednesday, Friday, Sunday, and Shared activity after selecting a different week. Each link opens its original week.
- [ ] **025. Midweek check-in.** Save an on-track update and a blocked update with the help needed. Verify the partner can read the appropriate detail and open the related priority.
- [ ] **026. Friday review.** Complete Friday’s review and verify unfinished priorities lead to a clear next action without marking them done.
- [ ] **027. Sunday reflection first.** Each person can write and save their own reflection before moving to the partner discussion and planning step.
- [x] **028. Reflection publishing.** Unsaved check-in drafts remain on the author’s device. Saving makes the reflection visible to both partners, with no private publishing option.
- [ ] **029. Draft survival.** Enter a check-in draft, open a related priority, return, and reload the same tab. The unsaved text remains available there and never appears in the partner account.
- [ ] **030. WhatsApp handoff.** Open the discussion link from a phone with WhatsApp installed and one with only the website available. The intended contact opens without attaching private content.

## Unfinished work, duplicates, and habits

- [x] **031. Carry forward.** Carry an unfinished priority into the next week. It takes one slot and keeps a link to its original history and goal.
- [ ] **032. Break down.** Replace an unfinished priority with a smaller next step. The earlier item and its connection to the new step remain visible.
- [ ] **033. Drop.** Drop an unfinished item. It stays in history and is excluded from completion totals and open lists as agreed.
- [x] **034. Full destination week.** Try carrying an item into a full week. The app explains the limit and retains the original item unchanged.
- [x] **035. Two carry-overs.** Carry the same commitment forward twice. Both partners receive one prompt to talk through the blocker, with a link to the correct commitment.
- [x] **036. Flag differently worded duplicates.** From a priority, nominate an earlier or partner priority with a different title and explicitly indicate the proposed link.
- [x] **037. Confirm a link.** Confirm a duplicate suggestion. Both items retain their history and show the link, and the pending Inbox request clears.
- [x] **038. Decline a link.** Decline a suggestion. The records remain independent, the request clears, and it does not reappear after reload.
- [ ] **039. One habit per week.** Save a habit for the week, switch weeks, and verify a habit belongs to one person and one week.
- [ ] **040. Daily habit ticks.** Toggle a day on and off, reload, and confirm the correct day and totals persist on both devices.

## Shared weekly activity

- [x] **041. Alternating proposer.** Verify the proposer changes week over week, including when one or more weeks were skipped.
- [x] **042. Clear next action.** Verify the Week card and detail page name who should propose or respond for empty, pending, and agreed states.
- [x] **043. Optional scheduling.** Save a proposal with only a title, then add a date, time, or note independently. A time without a valid date gets clear feedback.
- [x] **044. Proposal notification.** Propose an activity. The partner gets one relevant Inbox entry that opens that week’s proposal.
- [x] **045. Two approvals.** Verify the proposer and partner approve the same revision before the activity becomes agreed.
- [x] **046. Suggest a change.** Suggest a change as the partner. The proposer sees the suggestion and can revise or explicitly retain the plan.
- [x] **047. Keep the last agreement visible.** Revise an already agreed activity. The newly proposed plan shows its pending state and the last agreement remains available.
- [x] **048. Reject stale approval.** Leave an old proposal open on one device while revising it on another. Approval from the old screen cannot approve the replacement.
- [ ] **049. Completion and undo.** Complete an agreed activity, verify its recorded completion in the shared activity view, then undo and verify the activity state reverts.
- [ ] **050. Week and quarter separation.** Open a new week and quarterly review. A weekly proposal or completion appears only in its relevant week and appropriate historical summaries.

## Daily to-do

- [x] **051. Dedicated navigation.** Open To-do from the primary mobile and desktop navigation without going through Week, Goals, or Reviews.
- [ ] **052. Quick capture.** Type a to-do, press Add or Enter, and verify it immediately appears in Open and persists after reload.
- [x] **053. Completion movement.** Check an open task and verify it gets a visible strikethrough and moves from Open to History exactly once.
- [x] **054. Reopen from history.** Reopen a completed item and verify it returns to Open and no longer appears in completed history.
- [x] **055. History sorting.** Test newest first, oldest first, and alphabetical against a list with distinct completion dates and repeated names.
- [ ] **056. History search.** Search completed titles case-insensitively. Verify empty results, clearing the query, and sorting while a search is active.
- [x] **057. To-do editing.** Rename an open and a completed item. The task keeps the same ID and either its open status or its original completion time.
- [x] **058. To-do removal.** Remove an item using the supported confirmation or undo path. It disappears from counts and history and stays removed after sync.
- [ ] **059. Per-person settings.** Change to-do sorting for one account. Verify the default or chosen sort for the other account stays intact.
- [x] **060. Offline personal capture.** Add a to-do offline, complete it, reconnect, and verify one private completed record appears after reopening on that person’s other device.

## Progress, quarterly reviews, and Wrapped preparation

- [ ] **061. Progress scopes.** Select You and Partner. Verify each scope has a visible label and the correct numerator, denominator, dates, and blockers.
- [ ] **062. Shared activity counts.** Verify shared-activity totals in Review Wrapped count each completed activity once, separate from individual progress.
- [ ] **063. Four-week follow-through.** Compare four known weeks with mixed statuses. Verify that dropped items are excluded and empty weeks do not show misleading percentages.
- [ ] **064. Recurring blockers.** Use the same blocker across multiple weeks and multiple tasks in one week. Verify recurring counts use distinct weeks and the active person filter.
- [ ] **065. Progress to priority.** Open a blocker or historical priority from Progress. Verify its details show the right item and returning retains the selected scope and week.
- [ ] **066. Quarterly reflection.** Record progress and lessons for a specific quarter and verify the review can be revisited with the correct dates and contributions.
- [x] **067. Annual goal editing.** Edit an annual goal from your own Goals view, not from Reviews. The goal retains its identity and earlier title in the decision history.
- [x] **068. Quarterly review scope.** Quarterly reviews contain progress and both published reflections, without shared-plan controls. Shared activities remain weekly.
- [ ] **069. Wrapped source history.** Verify dated plan, completion, carry-over, blocker-resolution, and activity events can rebuild their history after a rename, retry, or restore without counting an event twice.
- [x] **070. Wrapped boundaries.** Where a concept preview is present, label sample material clearly. Verify any real recap inputs exclude private reflections and another workspace’s data.

## Reminders, Inbox, and quick nudges

- [ ] **071. Per-person schedules.** Set a different time and channel combination for each partner. Verify one person’s changes do not alter the other’s.
- [x] **072. In-app reminders.** Schedule a check-in reminder and verify one Inbox item appears at the intended time and opens the right dated screen.
- [ ] **073. Phone push.** On a supported installed phone, grant permission and receive a task-specific push with the app closed. Tapping it opens the intended task.
- [ ] **074. Denied or revoked push.** Deny notification permission, then revoke a previously granted permission. The app remains usable and shows the actual channel state.
- [ ] **075. Email reminder.** Receive a scheduled email at the verified recipient. Confirm it names the intended priority or action and opens the right app destination.
- [ ] **076. Calendar reminder.** Add a reminder to the calendar and verify its date, Lagos time, action, and rescheduled instance behavior on a device.
- [ ] **077. Channel-specific content.** Compare Inbox, push, email, and calendar for the same action against the agreed templates. Confirm private notes and draft content never enter any payload.
- [x] **078. Immediate nudge.** Type a brief note for a priority and send it without scheduling. Verify the partner receives it once, can identify the sender, and opens the linked task.
- [x] **079. Reminder idempotency.** Retry a failed delivery and replay a completed scheduling event. An intended recipient gets one delivered reminder per event and channel.
- [x] **080. Inbox lifecycle.** Open, mark read, and resolve an actionable reminder. Verify unread counts follow filters, refresh, and account switching.

## Offline, synchronization, and installation

- [ ] **081. Install on Android.** Install the release from a supported Android browser, launch it from the home screen, and verify the name, icon, and standalone layout.
- [x] **082. Reopen offline.** Open the installed app once online, then close it and reopen in airplane mode. Previously synced permitted records load, with the connection state visible.
- [ ] **083. Edit offline.** Edit an existing priority offline, reopen the app still offline, and verify the edit is present locally and queued.
- [ ] **084. Sync after reconnect.** Reconnect with queued records. Each accepted change reaches the partner’s device and the queue clears only after acknowledgement.
- [ ] **085. Independent concurrent edits.** Edit two separate records simultaneously on two devices. Both edits survive and appear after sync.
- [ ] **086. Same-item conflicts.** Edit the same item on two offline devices. The most recent edit becomes visible and the earlier version is recoverable, even if it reconnects last.
- [x] **087. Restore a version.** Recover the earlier version and verify restoration creates a traceable new revision without deleting either previous version.
- [ ] **088. Recover after interrupted sync.** Lose network mid-sync and restart the app. Already accepted edits are not duplicated, and unsent edits remain available.
- [x] **089. Privacy while offline.** Verify partner-private items were never cached for the signed-in user. On shared devices, signing out or switching users makes the prior cache inaccessible.
- [ ] **090. App upgrade.** Upgrade from an older installed build with an outstanding offline edit. The new code loads, the queue survives, and restarting avoids a stale UI/data mix.

## Usability, deployment, and release evidence

- [ ] **091. Small-screen layout.** Verify navigation, headings, inline editors, long names, and dialogs fit at 320 CSS pixels without horizontal scrolling or hidden actions.
- [ ] **092. Android keyboard.** On a physical phone, open and dismiss the keyboard during priority, reflection, and to-do edits. The active field and save action remain reachable.
- [ ] **093. Keyboard and screen reader.** Complete the weekly loop with a keyboard and check it with a screen reader. Labels, focus order, status announcements, and dialog focus are usable.
- [ ] **094. Legibility and motion.** Check text and control contrast, 200% zoom, touch targets, and reduced-motion settings on both light surfaces and accent states.
- [ ] **095. Empty, loading, and failure states.** Visit each primary screen with no records, a slow connection, and a forced error. Verify the next action is clear and input survives a failed save.
- [ ] **096. Representative history.** Seed a year of two-person sample history and time a normal week load and progress navigation on a mid-range phone and a throttled connection. Meet a recorded release budget without duplicate requests or stalled UI.
- [x] **097. Clean GitHub build.** Run install from the lockfile, automated tests, and a production build from a fresh checkout. Confirm source control contains no workspace data, service keys, or private environment values.
- [x] **098. Deliberate Vercel deployment.** Push a routine commit and confirm it starts no Vercel build. Deploy one approved milestone from an identified commit and verify that exact revision on Vercel.
- [ ] **099. Hosted database and recovery.** Verify production migrations, anonymous-access denial, authorized access, backup/export, and restore on test data. Confirm hosted logs contain no private message bodies or credentials.
- [ ] **100. Two-device release trial.** Complete one full weekly loop on two real accounts covering planning, reminders, independent edits, check-ins, shared activity, progress, and reconnect. Close all release-blocking findings and record the verified release commit.

## Verification evidence

The checked rows use the browser suite with two isolated accounts or the PostgreSQL test suite with separate database identities. Browser and database tests cover navigation at 320 CSS pixels, private to-do access and shared reflection publishing, plan revisions and stale agreement, carry-forward, request-specific inbox clearing, quarterly adjustments, reminder timing, offline edits and version recovery. The production browser test checks reopening the cached app shell while offline.

- Run `npm ci`, `npm test`, and `npm run build` from a clean checkout for the current revision.
- The hosted in-app scheduler runs once per minute and its run status was verified. Calendar export uses the selected Lagos time, the one-off date and a dated deep link. Import behavior on a physical device remains open.
- Scheduled external phone push requires approval for the trusted worker destination plus a test on an installed device. Email requires a verified sender and a live delivery check.
- A full two-account journey on separate physical phones, hardware keyboard and screen-reader checks, and hosted backup/restore evidence remain open. Browser fixture results alone do not close those checks.
