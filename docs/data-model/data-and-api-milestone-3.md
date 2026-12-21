# HQ's data model: Data and API: milestone 3

Part of [HQ's data model](../data-model.md).

### Data and API: milestone 3

#### #92 Transitions between terms (switch `transitions`)

- **Tables read:** `positions`, `position_holders`, `terms`, `grants`, `tasks`, `task_completions`.
- **Tables added:** `position_transitions`: `id`; `position_id` → positions; `from_term_id`, `to_term_id` → terms; `task_id` → tasks cascade, unique; `completed_at` timestamptz; `completed_by_member_id` → members set null; unique (`position_id`, `to_term_id`). `tasks.how` check adds 'transition'. Added by this slice: `position_transition_steps` (`transition_id` → position_transitions cascade, `step`, `done_by_member_id` → members set null, `done_at`; primary key (`transition_id`, `step`)), since the hand-over task shows who did each account step and each side's tick-off, and when.
- **Server functions:**
  - Inside `groups.add-holders`, `groups.assign-positions`, `groups.remove-holder`, `members.set-positions` and removing someone from the chapter: next term's holders who don't hold the position this term, on a position with this term's holders, create the transition task (title "Hand over {position}"; audience: both terms' holders as member targets; due this term's last day, as `DESIGN.md` shows it) and the `position_transitions` row, once; later changes keep the audience in step, undo steps and ticks by someone no longer on their side, and an unfinished one goes when either side is left empty. Shared files' position accounts follow the positions the permission check gives, so they move with a finished transition too.
  - `transitions.mark-step({ transitionId, step, done })` · in run: an incoming holder, only for a position with an account, until the incoming side has ticked off.
  - `transitions.tick-off({ transitionId })` · in run: an outgoing holder, or an incoming holder once the account steps are done; someone holding it in both terms ticks off neither side. When one outgoing and one incoming holder have both ticked (or the incoming one, when nobody leaves), sets `completed_at` and marks the task done for everyone in it, in the same transaction. Takes the place of `tasks.mark-done` for a transition task, which refuses it, since it moves permissions (`lastAdminCheck`) and is behind its own switch.
  - `transitions.complete({ transitionId })` · in run: admins and the executive board → sets `completed_at`, the same way.
- **Queries:** the permission check (`server/permissions/check.ts`) reads completed transitions: from `completed_at`, the outgoing holders' grants through that position stop and the incoming holders' start, even before their term; a member holding it in both terms keeps it. Admins are untouched. The task page shows the position account's steps first when `positions.account_email` is set.
- **Routes:** `/tasks/[id]` (transition steps); the position page `/groups/[id]/positions/[positionId]` shows the transition.

#### #100 Officers' task table (switch `tasks`)

- **Tables read:** `tasks`, `task_audiences`, `task_completions`, `task_submissions`, `members`.
- **Tables added:** none.
- **Server functions:** `tasks.download({ taskId, filter })` · download-csvs, and create-tasks in run → `{ fileName, csv }`.
- **Queries:** `whosDone(db, task)` (exists) gains each member's state: done, waiting for approval (a submitted form, #147), overdue or not yet due.
- **Routes:** `/tasks/[id]/members` (exists) with the Overdue filter and "Download CSV".

#### #102 Tasks HQ adds on its own (switch `tasks`)

- **Tables read:** `events` (`closed_at`, `closed_by_member_id`), `chapter_settings`, `event_check_ins`, `event_attendance` (`updated_at`), `event_attendance_decisions` (`decided_at`, `decided_by_member_id`), `event_chairs`, `tasks`.
- **Tables added:** chapter setting key `closeTaskTo` ('organiser-and-chairs', the default, or 'everyone-who-can-close'). The tasks are worked out when read, from columns the schema pull request adds.
- **Server functions:** `chapter-settings.change` accepts `closeTaskTo` · change-chapter-settings.
- **Queries:** `listOwnTasks` (`server/tasks.ts`) adds "Submit attendance for {event}" (the member is on the event's list, didn't check in, the event ended, no attendance submitted, not closed: the same members the event page offers Submit attendance to, so never anyone who `canCloseEvent`, who records themselves while closing) and "Close {event}" (from the day after the event: it's waiting to close and the member is its organiser or a chair, or anyone who `canCloseEvent` when `closeTaskTo` is 'everyone-who-can-close'). Each ticks itself off and shows under Done with when and who: Submit attendance once the member's `event_attendance` row exists (its `updated_at`, by them), Close once `events.closed_at` is set (by `closed_by_member_id`). There's no approve task: the Closing queue (#101) and the `event-to-approve` notification (#133) reach whoever can approve. A Submit attendance task whose attendance was decided first ticks itself off the same way, from the member's `event_attendance_decisions` row ("Done ..., when Priya Raman decided it": its `decided_at`, by `decided_by_member_id`).
- **Jobs:** `attendance-task-notice`, a `scheduled_job` at each event's end (at once for one already ended), made when an event is created, its time changes or someone is put on its list. It sends the "New task" notice (kind task-added) to the members who have the Submit attendance task. No prompt to close the event: #133 owns that.
- **Routes:** `/tasks`, home's My tasks; `closeTaskTo` on `/settings/chapter/events`.

#### #126 The dues task ticks itself off (switch `dues`)

- **Tables read:** `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees`, `dues_payments`, `tasks`, `task_completions`.
- **Tables added:** `tasks.how` check adds 'dues'; `tasks.dues_term_id` → terms, null, unique (one dues task per term).
- **Server functions:** `dues.set` creates or updates the term's dues task (audience: the account types with a `dues_amounts` row; due on `dues_terms.due_on`). A helper `syncDuesTask(tx, memberId, termId)` in `server/tasks.ts` writes or deletes the member's `task_completions` row from `loadAccounts` while the task is open. Every action that changes what a member owes or has paid calls it for the members it touches, since payments recorded before [#439](#439-record-a-payment-against-one-charge-switch-dues) still spread over the soonest-due charges until its contract migration: `dues.set`, `.record-payment`, `.edit-payment`, `.remove-payment`, `.add-fee`, `.edit-fee`, `.remove-fee`, `.change`, `.put-back`, and the late-fee job (#127).
- **Queries:** none new.
- **Routes:** none new.

#### #129 Budgets for groups and positions (switch `ledger`)

- **Tables read:** `ledger_entries`, `groups`, `positions`, `position_holders`, `grants`, `chapter_settings` (`chairRoleId`).
- **Tables added:**
  - `budgets`: `id`; `term_id` → terms; `group_id` → groups, `position_id` → positions, check `num_nonnulls(group_id, position_id) = 1`; unique (`term_id`, `group_id`) and (`term_id`, `position_id`); `name` text not null; `cents` integer check > 0; `holders_can_see` boolean default true ("The committee's chair" for a group's budget, "Whoever holds" the position for a position's); `exec_board_can_see` boolean default false; `created_by_member_id` → members set null; `created_at`. The unique (`term_id`, `group_id`) also serves reads by term, so there's no separate index on `term_id`.
  - `budget_audiences`: "People and groups" (`budget_id` → budgets cascade; one of `group_id`, `member_id`).
  - `ledger_entries.budget_id` → budgets, `on delete restrict`, null; index on `budget_id`.
- **Server functions** (`budgets.ts`):
  - `budgets.create({ id?, termId, groupId? | positionId?, name, cents, holdersCanSee?, execBoardCanSee?, people? })` · manage-the-ledger → inserts with "holders can see" ticked unless told otherwise, with who can see it saved in the same transaction.
  - `budgets.update({ budgetId, name, cents })`, `budgets.delete({ budgetId })` (its ledger entries stay, with no budget) · manage-the-ledger.
  - `budgets.set-audience({ budgetId, holdersCanSee, execBoardCanSee, people })` · manage-the-ledger, or the President in run.
  - `budgetAccessChanges(db, { treasurerPositionId, presidentPositionId })` → who would stop and start seeing every budget this term under those positions, leaving out anyone with manage-the-ledger. The President is the chapter setting `presidentPositionId`.
  - `ledger.add-entry` and `ledger.edit-entry` accept `budgetId` (direction 'out' only).
- **Queries:** `listBudgets(db, access, termId)` with spent, left and over; budgets the member isn't reached by aren't returned unless they're the Treasurer, the President or manage-the-ledger. A group budget's chair is whoever holds, in the budget's term, a position in that group with a `grants` row that term for the Chair role (`grants.position_id`, `grants.role_id`, `grants.term_id`). The Chair role is found by the chapter setting key `chairRoleId`, since admins can rename or delete roles; with no `chairRoleId`, or its role deleted, a group budget has no chair.
- **Waits on:** #417, which makes setup create the starter Chair role and write `chairRoleId`, and adds both once to a chapter that's already set up.
- **Routes:** `/money/budgets`, `/money/budgets/[id]`.

#### #133 Notifications about events, sign-ups, attendance and credit (switch `notifications`)

- **Tables read:** `events`, `event_sign_ups`, `event_chairs`, `credits`, `notification_choices`.
- **Tables added:** none.
- **Server functions:** none new: `events.update` (time or place changed), `events.cancel`, `events.delete` (#108), `events.close`, `events.approve-close`, `events.reopen` and `credit.add`/`credit.delete` call `sendNotification` with kinds event-moved, event-cancelled, event-deleted, attendance-approved, attendance-rejected, attendance-excused, credit-added, credit-removed and event-to-approve. Attendance and credit notifications go out when the close is approved: at `events.close` with `closeNeedsApproval` off, at `events.approve-close` with it on. event-to-approve goes to whoever `canApproveClose` (never the closer) when a close needs approval. The waiting-list and organiser-adds notifications (sign-up-confirmed) are #110's.
- **Outbox:** one row per cancellation (the existing cancellation email's, which now also makes each person's notification and skips the email for a member with notifications on who turned it off) and one per save that changes an event's time or place; each notifies everyone signed up, and a retry skips the people already emailed.
- **Jobs:** "waiting to close" (kind event-to-close) is a daily task in the sweep, not a `scheduled_job`: it reads the events that ended 1 day and 5 days ago (allowing 3 days for a missed sweep) and are neither closed nor cancelled, and tells whoever `canCloseEvent`, so a moved, closed or cancelled event needs nothing re-timed or deleted.
- **Routes:** none.

#### #134 Notifications about tasks and money (switch `notifications`)

- **Tables read:** `tasks`, `task_audiences`, `dues_terms`, `late_fees`, `notification_choices`.
- **Tables added:** none.
- **Server functions:** none new: `tasks.create` and audience changes notify the members added (kind task-added); late fees (#127) notify (kind late-fee).
- **Jobs:** a `scheduled_job` 7 days before each `dues_terms.due_on` (kind dues), made by `dues.set`, sent to members `loadAccounts` says still owe.
- **Routes:** none.

#### #135 Reminders and "you're behind" notices (switch `notifications`)

- **Tables read:** `events`, `event_sign_ups`, `tasks`, `task_completions`, `credits`, `requirement_targets`, `notifications`.
- **Tables added:** chapter setting key `behindEmailDays` (14). The schema pull request adds `events.reminder` (Kingsley, 2026-12-17): text not null default 'evening-before', check in ('none', 'evening-before', '24-hours-before', '2-hours-before'). Each reminder's `scheduled_job` key (`event-reminder:<eventId>`, `task-due:<taskId>`, `task-overdue:<taskId>`) and `notifications.key` (with the member id) make retries send once.
- **Server functions:** `chapter-settings.change` accepts `behindEmailDays` · change-chapter-settings. `events.create` and `events.update` accept `reminder` · as today; each makes, re-times or deletes the event's reminder job when `starts_at` or `reminder` changes. 'none' has no job, and a reminder whose time has passed when it's set isn't sent.
- **Jobs:** event reminders at the time `events.reminder` gives: 'evening-before' is 6 PM in the chapter's time zone the day before, or 2 hours before for an event that starts less than 24 hours after its `created_at`; '24-hours-before' and '2-hours-before' are exact. They go to the members signed up, under a new kind `event-reminder` in `server/notifications/kinds.ts` (its label and wording come from the Designer Agent: `DESIGN.md` has none yet); tasks 3 days before the due date and the day after it, to members not done; the daily sweep sends falling-behind as one weekly summary per member listing every requirement they're behind on (never in the first 3 weeks of term; `notifications.key = behind-week:<termId>:<memberId>:<week start>`), and the "You're behind" email `behindEmailDays` days before the term ends, once per member per term (`notifications.key = behind-email:<termId>:<memberId>`).
- **Routes:** none.

#### #137 Home page built from blocks (switch `home-page`)

- **Tables read:** `members` and each block's own tables.
- **Tables added:** `member_preferences` (shared piece G): primary key (`member_id` → members cascade, `name` text); `value` jsonb not null; `updated_at`.
- **Server functions:** `preferences.save({ name, value })` · any-member → upserts after validating `value` with the schema registered for `name` in `server/preferences.ts` (`home-blocks`: order and hidden block ids, at least one shown). The progress sort keeps `members.progress_sort` through `members.set-progress-sort({ sort })` · any-member (exists with #91, or add it here).
- **Queries:** `homeBlocks(db, access)`: the member's order, leaving out blocks whose feature is off (`isOn`); each block's own read (`memberProgress`, announcements, upcoming sign-ups, events they can sign up for).
- **Routes:** `/` (home), "Customize home" sheet.

#### #139 Shared file list (switch `shared-files`)

- **Tables read:** `shared_files`, `stored_files`.
- **Tables added:** `shared_files.thumbnail_file_id` → stored_files, null (HQ's picture of a PDF's first page); `STORED_FILE_KINDS` gains 'file-thumbnail' (code, in the slice).
- **Server functions** (`shared-files.ts`):
  - `shared-files.rename({ fileId, name })` · manage-shared-files.
  - `shared-files.remove({ fileId })` · manage-shared-files → deletes the row and its thumbnail's stored file; Drive unchanged.
  - `preferences.save` with `shared-files-view` ('list' | 'icons').
- **Queries:** `listSharedFiles(db, { search, kind, sort })` (every member), `sharedFileBySlug(db, slug)` for `?file=`; thumbnails from Google, the stored file, or the link preview image.
- **Routes:** `/files`, `/files?file={slug}` (preview dialog), `/files/manage`.

#### #140 Home blocks for tasks, dues and shared files (switch `home-page`)

- **Tables read:** `tasks`, `task_completions`, the member balance tables, `shared_files`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** `listOwnTasks` (open ones, with due dates), `getWhatIOwe` (`server/dues.ts`), `listSharedFiles` newest first, each as a block in `homeBlocks`.
- **Routes:** `/`.

#### #141 Filter the member list, save filters (switch `member-filters`)

- **Tables read:** `members`, `member_account_types`, `position_holders`, `family_links`, `profile_answers`, `officer_table_views`.
- **Tables added:** `saved_filters` (landed in the schema pull request): `id`; `member_id` → members cascade (the officer who saved it); `name` text not null; `filter` jsonb not null; `created_at`; unique (`member_id`, lower(`name`)). The slice's one migration copies each officer's filters out of `officer_table_views.filters` into rows (an entry with no name or no filter object is left behind; of two names that are the same ignoring case, the first is kept), then drops that column: the contract step.
- **Server functions** (`server/actions/member-filters.ts`, behind `member-filters`): `members.save-filter({ id?, name, filter })`, `members.delete-filter({ filterId })` · any-member, own filters, and manage-the-roster in run. Saving without an `id` under a name the officer already has (ignoring case) replaces that filter and keeps its id; each writes one audit entry that names the filter, not its contents.
- **Queries:** `filterMembers(db, access, filter)` in `server/members/filter-members.ts`: the members the officer table shows for that filter, by applying the table's own `matches` to `loadOfficerTable`'s rows, so a saved filter and the table never disagree and a column the officer may not see can't narrow it (the table already loads every member for the browser, so this isn't a second set of rules in SQL). The Members directory has no saved filters and doesn't use it: it filters the roster it already has in the browser by PNM class, position and family only. `listSavedFilters(db, access)` in `server/members/saved-filters.ts`.
- **Routes:** `/members/manage` (officer table, Filter popover), `/members` (directory filter).

#### #142 Email to a chosen group (switch `group-email`)

- **Tables read:** `members`, `saved_filters`, `email_sends`.
- **Tables added:** `group_emails`: `id` (the form's key); `sent_by_member_id` → members set null; `subject` text; `body` text (sanitised HTML); `saved_filter_id` → saved_filters set null; `sent_at`; `recipient_count` integer; `skipped_bounced` integer. `group_email_audiences`: as `task_audiences` (`group_email_id` → group_emails cascade).
- **Server functions:** `group-email.send({ id, subject, body, audience?, savedFilterId? })` · email-a-group → resolves recipients (`server/audience.ts` or `filterMembers`), leaves out bounced and removed members, saves the row, queues one outbox job (`group-email:<id>`) that sends each copy with the member's name filled in and replies to the officer's contact email, recording each address in `email_sends`.
- **Queries:** `groupEmailPreview(db, access, audience)`: count and bounced members listed.
- **Routes:** `/group-email` (already in the menu).

#### #144 Daily shared-file check (switch `shared-files`)

- **Tables read:** `shared_files`, `event_minutes`, `google_connections`.
- **Tables added:** `shared_files.unavailable_at`, `shared_files.checked_at` timestamptz.
- **Jobs:** a daily sweep step checks each shared file and each minutes link (#145) with the one link check (shared piece F): Drive files by API key and resource key, other links through the safe link reader. Marks or clears `unavailable_at`; notifies the adder (kind file-stopped-opening), or everyone with manage-shared-files when the adder is removed. Google down: nothing marked, error to Sentry.
- **Routes:** none new.

#### #145 Meeting minutes as a linked Google Doc (switch `minutes`)

- **Tables read:** `events`, `event_chairs`, `google_connections`.
- **Tables added:** `event_minutes`: primary key `event_id` → events cascade; `drive_file_id` text not null; `resource_key` text; `url` text not null; `name` text not null; `file_modified_at` timestamptz; `linked_by_member_id` → members set null; `linked_at`; `unavailable_at`, `checked_at` timestamptz.
- **Server functions** (`events.ts`), in run: organiser, chairs or manage-shared-files:
  - `events.link-minutes({ eventId, url, pickedAccount? })` → runs the link check (a Google Doc, owned by the chapter's Workspace domain or in its shared drive, anyone with the link can open it), upserts, notifies everyone who can see the event (kind minutes-posted).
  - `events.unlink-minutes({ eventId })` → deletes; nobody notified.
- **Jobs:** the daily check (#144) reads the Doc's modified time; newer notifies (kind minutes-updated).
- **Queries:** `getEventMinutes(db, access, eventId)`, only when `canSeeEvent`.
- **Routes:** the Minutes box and "Link minutes" on `/events/[id]`.

#### #152 Report: attendance across events (switch `reports`)

- **Tables read:** `events`, `event_sign_ups`, `event_attendance_decisions`, `requirements`, `members`.
- **Tables added:** none.
- **Server functions:** `reports.download-attendance({ from, to, requirementId? })` · download-csvs, view-reports in run.
- **Queries:** `attendanceReport(db, access, { from, to, requirementId? })` in `server/reports.ts`: members against closed events in the range, each present (decision approved), excused (decision excused), absent (signed up, not cancelled, and neither) or blank (never signed up, or cancelled their sign-up).
- **Routes:** `/reports/attendance`.

#### #153 Reports: progress and who owes what (switch `reports`)

- **Tables read:** `credits`, `requirement_targets`, the member balance tables, `members`, `profile_answers`.
- **Tables added:** none.
- **Server functions:** `reports.download-progress({ termId, filters? })` · download-csvs, view-reports in run; `money.download-who-owes({ termId, filters? })` · download-csvs, manage-dues-and-fees in run (switch `dues`). `filters` is the screen's search and filters, so the file holds what the screen shows. Reads for the screens: `viewProgressReport({ termId })` · view-reports; `viewWhoOwes({ termId })` · manage-dues-and-fees (switch `dues`); `copyMemberContacts({ list, termId, field, filters? })` · view-reports for `member-progress` and `whos-behind`, manage-dues-and-fees for `who-owes` (switch `dues`, emails only).
- **Queries:** `progressReport(db, access, termId)` in `server/progress.ts` (every member who owes a requirement, or has credit on one, with `memberProgress`'s figures for each; `owedCents` only when `access` has manage-dues-and-fees); `whoOwesReport(db, access, termId)` in `server/dues.ts` (every member who owes, each charge with the payments toward it, and the dues a money officer changed, `by` and `note` only for money officers; `listWhoOwes` is unchanged); `copyContacts(db, access, { list, termId, field, filters? })` and `copyableFields(db, access, memberIds, fields)` in `server/reports.ts` (every listed member's email or phone the officer may see, by the profile field's visibility). The search and filters are `lib/report-filters.ts`, one definition for the screen, the file and the copy.
- **Payments by charge:** each payment is shown under the charge it was recorded for, oldest first; `paymentsByCharge` in `server/dues.ts` lists them, and they add up to the charge's paid amount.
- **Routes:** `/reports/progress` (the term in `?term=`); Who owes what on `/money`.

#### #154 Report builder and #155 Charts (switch `report-builder`)

- **Tables read:** each subject's tables: `members` and `profile_answers`, `credits`, `events`, `event_attendance_decisions`, the member balance tables.
- **Tables added:** `saved_reports`: `id`; `member_id` → members cascade (owner); `name` text not null; `subject` text check in ('members', 'credit', 'events', 'attendance', 'money'); `term` text not null default 'current' ('current', 'all', or a term id); `columns` jsonb not null; `filters` jsonb not null; `view` text not null default 'table' check in ('table', 'bar', 'line'); `chart` jsonb (the "shows" and "for each" columns); `shared` boolean not null default false; `created_at`, `updated_at`. A report is its saver's until they share it; a shared one shows to everyone with view-reports.
- **Server functions:** `reports.save({ id?, name, subject, term, columns, filters, view, chart?, shared })`, `reports.rename({ reportId, name })`, `reports.delete({ reportId })` · view-reports, and in run changing, renaming or deleting a saved report needs its saver or an admin (anyone else saves a copy); `reports.download-custom({ reportId? , definition })` · download-csvs.
- **Queries:** `REPORT_COLUMNS` in `server/report-builder.ts`: per subject, each column's label, type and the permission it needs (private profile fields, dues-change notes only for money officers); `runReport(db, access, definition)` refuses a column the officer can't see, and leaves those columns out of a report someone else shared; the attendance subject marks each member as #152 does. `listSavedReports(db, access)`: the officer's own and every shared one.
- **Routes:** `/reports/custom`, `/reports/new`, `/reports/[id]`.

#### #185 Weekly email of the coming week's events (switch `notifications`)

Built on the paused branch `feat/185-weekly-events-email`; the slice reuses it.

- **Tables read:** `events`, `event_sign_ups`, `members`, `notification_choices`, `chapter_settings` (time zone).
- **Tables added:** none. The kind `weekly-events` is email only (`emailOnly` in `server/notifications/kinds.ts`), on to start.
- **Server functions:** `notification-settings.choose` refuses a push choice for an email-only kind.
- **Jobs:** a daily task in `server/email/weekly-events.ts` schedules the coming Sunday's 6:00 PM job (chapter time, key `weekly-events:<date>`); its handler emails each member the events they may join next week (`server/audience.ts`), their sign-ups first, through the outbox, skipping members with nothing to show or who turned it off.
- **Routes:** the Notifications settings row; the existing `/unsubscribe/[token]` and its one-click route turn the kind off.

#### #193 Announcement banners and pop-ups (switch `announcements`)

- **Tables read:** `announcements`.
- **Tables added:**
  - `announcements` gains `banner_text` (≤ 120), `banner_tone` check in ('urgent', 'warning', 'notice'), `banner_from`, `banner_until`, `popup_title`, `popup_text`, `popup_from`, `popup_until`; checks that each group is all set or all null, and each `until` is after its `from`. Partial indexes on `banner_until` and `popup_until` where not null.
  - `announcement_dismissals`: primary key (`announcement_id` → announcements cascade, `member_id` → members cascade); `banner_closed_at`, `popup_seen_at`.
- **Server functions:** `announcements.post`/`.update` accept the banner and pop-up fields; `announcements.close-banner({ announcementId })`, `announcements.mark-popups-seen({ announcementIds })` · any-member, in the audience. An urgent banner's notification is marked to push (#146).
- **Queries:** `liveBanners(db, access)` and `unseenPopups(db, access)`: in the member's audience (the executive board kind: the board and admins), window includes now, not dismissed. Read by the shell layout; no job runs on the windows.
- **Routes:** the shell layout (banner area, pop-up window); the form on `/announcements/manage`.

#### #439 Record a payment against one charge (switch `dues`)

Each payment is for one charge: a term's dues, one fee or one late fee (Kingsley, 2026-12-17). Several payments on one charge are fine. Payments recorded before this have no charge. Two pull requests: recording with a charge, then the contract migration.

- **Tables read:** `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees`, `dues_payments`.
- **Tables added:** none. The schema pull request adds `dues_payments.dues_term_id`, `fee_id` and `late_fee_term_id`, at most one set, with no charge on the payments already recorded.
- **Server functions** (`dues.ts`, permission manage-dues-and-fees):
  - `dues.record-payment({ id?, memberId, charge: { kind: 'dues', termId } | { kind: 'fee', feeId } | { kind: 'late-fee', termId }, amount, paidOn, note })` → sets the charge's column; refuses more than is left on that charge.
  - `dues.edit-payment` keeps the payment's charge and refuses more than is left on it.
  - `dues.remove-fee`, `dues.change` and removing a late fee refuse a charge that payments are for, with the message `refuseCredit` gives today ("... has paid ... toward these. Remove a payment first."), so the foreign key never throws.
- **Queries:** `loadAccounts` (`server/dues.ts`) counts each payment toward its own charge, then spreads payments without a charge oldest-first over what's left, as today. `Payment` gains its charge's kind, id and name, so the member's history says what each payment was for. The dues task (#126) and late fees (#127) read the term's dues through it, so a payment for a fee never leaves dues short.
- **Contract migration**, the ticket's second pull request: once the first has deployed, and before the Stage 4 squash, one migration splits each payment without a charge along the same oldest-first order into one row per charge it covers (the first keeps the payment's id; each copies `paid_on`, `note`, `recorded_by_member_id` and `recorded_at`), then changes the check to `num_nonnulls(dues_term_id, fee_id, late_fee_term_id) = 1`; `loadAccounts` drops the spreading in the same pull request. `refuseCredit` keeps what's paid at or under what's owed, but changing a member's account type isn't refused yet, so two cases are possible. Money past everything a member owed goes on their last charge in that order, so their balance doesn't change. A member who was never charged anything has nowhere to put an older payment, so it keeps no charge: the new check is added `NOT VALID` and validated only when no such payment is left, and every payment saved from then on names one charge. Splitting along today's order keeps every balance and every charge's paid amount as members see them now. Its test records payments without a charge, migrates, and checks each charge's paid amount matches what `loadAccounts` showed before.
- **Routes:** `/money/members/[id]` and the Record payment dialog (`app/(app)/(shell)/money/dialogs.tsx`), which asks what the payment is for.
