# HQ's data model: Data and API: milestone 4

Part of [HQ's data model](../data-model.md).

### Data and API: milestone 4

#### #103 Leaderboards (switch `leaderboards`)

Built on the paused branch `feat/103-leaderboards`; the slice reuses it.

- **Tables read:** `credits`, `requirements`, `requirement_terms`, `requirement_targets`, `members`, `member_account_types`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** `leaderboardRequirements(db, termId)` and `loadLeaderboard(db, access, { termId, requirementId })` in `server/leaderboard.ts`, ranking in `lib/leaderboard.ts`: every member owing the requirement that term with their credit (capped as progress caps it), shared ranks, no-credit members last; by PNM class, average, total and count.
- **Routes:** `/leaderboards?term=&requirement=`.

#### #110 Waiting list (switch `waiting-list`)

- **Tables read:** `events`, `event_sign_ups`, `chapter_settings`.
- **Tables added:** `event_waitlist`: primary key (`event_id` → events cascade, `member_id` → members cascade); `joined_at` not null (the order); `ask_first` boolean not null default false; `offered_at`, `hold_until` timestamptz. Index on (`event_id`, `joined_at`). Chapter setting keys `waitlistAskFirst` (false), `waitlistHoldHours` (3), `wakingHoursStart` ('08:00'), `wakingHoursEnd` ('22:00').
- **Server functions** (`server/actions/waitlist.ts`, re-exported from `events.ts`; the rules in `server/waitlist.ts`):
  - `events.join-waitlist({ eventId, askFirst })`, `events.leave-waitlist({ eventId })` · in run `mayJoinEvent`, event full, sign-ups not closed. `askFirst` is kept only while `waitlistAskFirst` is on.
  - `events.accept-spot({ eventId })`, `events.decline-spot({ eventId })` · the member holding the spot (also the notification's buttons, through `server/notifications/effects.ts`). An expired or declined holder leaves the waiting list.
  - `events.add-to-list({ eventId, memberIds })`, `events.remove-from-list({ eventId, memberId })` · anyone with edit access, at any time until the event closes; adding may go past the limit and moves nobody in; someone added leaves the waiting list. Each is told (Sign-up confirmed, or `taken-off-list`).
  - `chapter-settings.waiting-list({ askFirst, holdHours?, waking? })` · change-chapter-settings. `holdHours` is 1 to 48 and may be fractional (1.5); `waking` ends after it starts. The page sends both only while Ask me first is ticked. A change applies to holds that start after it.
  - Every change to an event's spots locks its `events` row first (`select … for update`), so two at once are counted one after the other and never go past the limit. A held spot counts as taken.
  - A spot opening (`events.cancel-sign-up`, an organiser removing someone, the limit raised) runs `fillSpot(tx, eventId)` until sign-ups close (`sign_ups_lock_at`, or the event's start): the next member moves onto the sign-up list at once and is told (Kingsley, 2026-12-17). With `waitlistAskFirst` on, a member who chose ask-me-first instead gets `hold_until` counted in waking hours, never past sign-ups closing, and a `scheduled_job` at that slot (kind spot-opened); inside the last 3 hours before sign-ups close everyone is moved at once. With nobody waiting, the spot is open to anyone allowed to sign up. Guests have no waiting list.
- **Jobs:** `waitlist-hold:<eventId>:<memberId>` at `hold_until`: unanswered, passes the spot to the next.
- **Queries:** the event page shows the member's place and any held spot.
- **Routes:** `/events/[id]`; the setting on `/settings/chapter/events` (admins).

#### #111 Linked events (switch `linked-events`)

- **Tables read:** `events`, `event_credits`, `event_attendance_decisions`.
- **Tables added:** `event_links`: `id`; `name` text; `created_by_member_id` → members set null; `created_at`. `events.link_id` → event_links set null; index on `link_id`.
- **Server functions:**
  - `events.link({ eventIds, name, linkId? })` makes a set or adds parts to one; `events.unlink({ eventId })` takes a part out · in run `canEditEvent` on every part.
  - `recomputeLinkedCredit(tx, linkId)` in `server/closing.ts`, under a lock on the `event_links` row: deletes the set's `source = 'linked'` rows; then, when every part that isn't cancelled is closed and approved (`close_approved_at` set), gives each member who attended every such part (decision approved, or excused, which counts as attended) one `credits` row per `event_credits` row of each part they were approved for, `source = 'linked'`. Members missing a part get none from any part, and parts' own credit isn't given separately. `events.link`, `events.unlink`, and `events.close`, `events.approve-close`, `events.reopen`, `events.cancel` and `events.delete` on a part all call it, so cancelling or deleting a part shrinks the set and adding one grows it.
- **Queries:** the event page lists the other parts and the member's standing.
- **Routes:** a "Linked events" section on `/events/[id]/edit`.

#### #112 Carpools (switch `carpools`)

Built on the paused branch `feat/112-carpools`; the schema pull request takes its tables as they are, and the slice reuses the branch without its migration.

- **Tables read:** `events`, `event_sign_ups`, `members`.
- **Tables added:**
  - `event_cars`: primary key (`event_id` → events cascade, `driver_id` → members cascade); `seats` 1 to 20; `leaving_from` text; `leaving_at` smallint (minutes after midnight on the chapter's clock, 0 to 1439); `created_at`.
  - `event_car_riders`: primary key (`event_id` → events cascade, `member_id` → members cascade); `driver_id` null; `dropped_by_id` → members cascade; foreign key (`event_id`, `driver_id`) → `event_cars` cascade; check that exactly one of `driver_id` and `dropped_by_id` is set. A rider whose driver stopped keeps who stopped, and no car, until they take another seat.
- **Server functions** (`carpools.ts`, any-member, signed up and not cancelled, checked in run): `carpools.offer-to-drive({ eventId, seats, leavingFrom?, leavingAt? })`, `carpools.change-seats` (not below riders), `carpools.take-seat({ eventId, driverId })` (locks the car, refuses when full: "That seat was just taken."), `carpools.leave-car`, `carpools.stop-driving` (riders' seats become dropped; they're told with the `driver-stopped` happening under the sign-ups kind). `events.cancel-sign-up` also stops driving or leaves the car.
- **Queries:** `server/carpools.ts`: an event's cars, the member's own standing for the event page's row. Closing (#97) starts `drove` from `event_cars`.
- **Routes:** `/events/[id]/carpools`; the Carpools row on `/events/[id]`.

#### #131 Chapter store (switch `store`)

Built on the paused branch `feat/131-chapter-store` (commit 35d93233 and after); the schema pull request takes its tables as they are, and the slice reuses the branch without its migration. Store orders stay out of `loadAccounts` and the ledger ([Money](shared-pieces.md#c-money-three-books-one-balance)).

- **Tables read:** `members`, `stored_files`, `chapter_settings`.
- **Tables added:**
  - `store_items`: `id` (the form's key); `name`; `description`; `photo_file_id` → stored_files set null; `hidden` boolean default false (shown only to whoever runs the store, and can't be ordered); `created_at`. An item with orders is hidden, never deleted.
  - `store_item_sizes`: `id`; `item_id` → store_items cascade; `size` text ('' for a one-size item); `price_cents` > 0; `position` smallint; unique (`item_id`, `size`).
  - `store_orders`: `id` (the form's key); `number` integer identity from 1001, unique (what the member writes in their payment's note); `member_id` → members cascade; `item_id` → store_items; `item_name`, `size`, `quantity` > 0 and `total_cents` > 0, copied when ordered so a later item change never changes an order; `status` 'not-paid', 'paid' or 'picked-up'; `ordered_at`, `paid_at`, `picked_up_at`. Indexes on `member_id` and `item_id`.
  - Chapter setting key `venmoAccount`.
- **Server functions** (`store.ts`, permission manage-the-store unless marked: a new `p("manage-the-store", "Manage the store", "Money", ["treasurer"])` in `server/permissions/list.ts`, no schema; Decisions needed, question 39): `store.create-item({ id, name, description?, photoFileId?, sizes })`, `store.update-item`, `store.delete-item` (refused once it has orders), `store.place-order({ id, itemId, size, quantity })` · any-member (at most 20), `store.mark-paid` (tells the member, kind `store-order` with the happening `store-order-paid`), `store.mark-not-paid`, `store.mark-picked-up`, `store.mark-not-picked-up` (one order or several), `store.set-venmo-account`.
- **Queries** (`server/store.ts`): the items a member sees (hidden ones only for manage-the-store), one item, one order (its member or manage-the-store), the orders list filtered by status, the member's own orders. `/owe` lists unpaid orders apart from dues.
- **Routes:** `/store`, `/store/new`, `/store/[id]`, `/store/[id]/edit`, `/store/orders/[id]`; the Venmo account on `/settings/chapter/money`.

#### #146 Push notifications (switch `push-notifications`)

- **Tables read:** `notification_choices`.
- **Tables added:** `push_subscriptions`: `id`; `member_id` → members cascade; `endpoint` text unique; `p256dh` text; `auth` text; `created_at`; `last_used_at`.
- **Server functions:** `push.subscribe({ endpoint, keys })`, `push.unsubscribe({ endpoint })` · any-member.
- **Jobs:** `sendNotification` queues an outbox `push` job when the member chose push for the kind (or the announcement has an urgent banner); the handler sends with `web-push` and deletes subscriptions answered 404 or 410.
- **Routes:** `/settings/notifications` (turn on push); the service worker from #52.

#### #147 Form builder, #148 Sections and branching, #149 Reviewing submissions, #150 File questions (switch `form-builder`)

- **Tables read:** `tasks`, `task_audiences`, `position_holders`, `stored_files`.
- **Tables added:**
  - `tasks.how` check adds 'form'; `tasks.delete_uploads` text not null default 'after-approval' check in ('after-approval', 'when-task-closes'); `tasks.approver_member_id` → members set null (the one person told of new answers, chosen among those with approve-form-answers).
  - `task_form_sections` (#148): `id`; `task_id` → tasks cascade; `position` smallint; `title` text; `next_section_id` → task_form_sections set null (null: submit).
  - `task_questions`: `id`; `task_id` → tasks cascade; `section_id` → task_form_sections cascade, null; `position` smallint; `kind` check in ('short', 'paragraph', 'choice', 'checkboxes', 'dropdown', 'date', 'file'); `label` text not null; `required` boolean; `options` jsonb `{ help?, choices?: [{ label }] }` (the question's help text, which has no column of its own, and its choices, and per choice its "go to section" for #148).
  - `task_submissions`: primary key (`task_id` → tasks cascade, `member_id` → members cascade); `answers` jsonb not null (by question id: text, a "yyyy-mm-dd" date, the chosen option's label, or for checkboxes the list of ticked labels; a file answer keeps its stored file id and name, so the name stays after the file is deleted); `state` check in ('submitted', 'approved', 'sent-back'); `submitted_at`; `decided_by_member_id` → members set null; `decided_at`; `note` text.
  - Uploads are `stored_files` with kind task-upload, `belongs_to_type = 'task-submission'`, `belongs_to_id = '<taskId>:<memberId>'`.
- **Server functions** (`tasks.ts`):
  - `tasks.save-form({ taskId, sections, questions })` · create-tasks → replaces the form, also once members have answered: answers to a question that stays are kept by its id, and a removed question's answers go with it; refuses a branch to an earlier section.
  - `tasks.submit-form({ taskId, answers })` · any-member, the task is for them, not approved, not closed → validates required questions on the path taken, upserts the one submission, deletes a replaced file, notifies the approver (kind form-to-approve).
  - `tasks.approve-submission({ taskId, memberId })` → `task_completions` row, state approved, deletes the member's uploads when `delete_uploads` is after-approval, notifies (kind form-approved). `tasks.send-back-submission({ taskId, memberId, note })` → state sent-back, notifies (kind form-sent-back). Both · approve-form-answers, whoever the named approver is; `decided_by_member_id` and `decided_at` record who decided.
  - `tasks.download-submissions({ taskId })` · download-csvs.
- **Jobs:** the daily sweep deletes task uploads of closed tasks set to 'when-task-closes'.
- **Queries:** `getTaskForm(db, access, taskId)`, `getOwnSubmission`, `listSubmissions(db, access, taskId)`; upload download links through `getDownloadLink` for the member and the approvers only.
- **Routes:** `/tasks/[id]/form` (builder), `/tasks/[id]/answer` (member), `/tasks/[id]/members` (submissions table and review).

#### #190 Upload shared files straight to the chapter's Drive (switch `shared-files`)

- **Tables read:** `google_connections`, `chapter_settings`, `shared_files`.
- **Tables added:** `google_connections.account` check adds 'files'; chapter setting key `sharedFileUploadFolderId`; `shared_files.uploaded` boolean not null default false (HQ made it in Drive, so "Upload a new version" is offered).
- **Server functions:** `shared-files.start-upload({ name, size, contentType })` · manage-shared-files → refuses kinds and sizes outside the list, starts a Drive resumable session as files@ (with the `Origin` header), returns its address; `shared-files.finish-upload({ driveFileId, name })` → sets "anyone with the link", inserts the `shared_files` row, notifies every member (kind file-added); `shared-files.cancel-upload({ driveFileId? , sessionUrl })` → deletes the half-made file; `shared-files.new-version({ fileId, ... })` → a resumable update of the same Drive file, no notification. `system.upload-settings` gains the folder.
- **Routes:** the "Upload" side of "Add file" on `/files/manage`; `/system/settings/uploads`.
