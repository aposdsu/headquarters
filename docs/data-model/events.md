# HQ's data model: Events

Part of [HQ's data model](../data-model.md).

## 3. Events

Dated chapter activities, their sign-up list, check-in, attendance and closing.

```mermaid
erDiagram
    event_series |o--o{ events : "dates of"
    calendars |o--o{ events : "on"
    members |o--o{ events : organises
    events ||--o{ event_credits : gives
    requirements ||--o{ event_credits : ""
    events ||--o{ event_chairs : ""
    members ||--o{ event_chairs : ""
    events ||--o{ event_sign_ups : ""
    members ||--o{ event_sign_ups : ""
    events ||--o{ event_check_ins : ""
    members ||--o{ event_check_ins : ""
    events ||--o{ event_attendance : ""
    members ||--o{ event_attendance : ""
    events ||--o{ event_files : ""
    stored_files |o--o{ event_files : ""
```

### Tables

**`event_series`**: how a repeating event repeats (`repeat` jsonb, `lib/repeat.ts`). Every date is its own `events` row, made with the series, because every series ends.

**`event_drafts`**: a new event saved as it's filled in, its maker's alone. `id` is the id the event will have, so the pictures and files added meanwhile (`stored_files`, `belongs_to_type` "event", `belongs_to_id` the draft's id) are already the event's once it's created; `member_id` → members cascade; `form` jsonb is what the new event form reads back. Never a row of `events`, so no list, calendar, search, notice, sign-up or Google copy can show it. Creating the event (`events.create` with the same id) deletes the draft; `event-drafts.discard` deletes it and its files; deleting an account does too. Functions: `server/event-drafts.ts` (`getEventDraft`, `listEventDrafts`, `countDraftFiles`, `discardDraftsOf`; the daily clean-up for unused uploads must count `event_drafts` among the tables that use an upload (`description-image` and `event-file`), or it deletes a draft's pictures and files, so whichever of that change and drafts lands second adds it. `lockDraftId` makes saving a draft and creating its event take turns) and `server/actions/event-drafts.ts` (`saveEventDraft`, `discardEventDraft`, `describeEventDraft`).

**`events`**: a chapter event. Owner: `server/actions/events.ts`. Key: `title`, `starts_at`/`ends_at` (UTC; `all_day` runs midnight to midnight in the chapter's time zone), `locations` (jsonb list), `description` (sanitised HTML), `who_can_see`/`who_can_sign_up` (jsonb audiences, null for everyone), `organiser_member_id`, `volunteer_chairs`, `attendance_limit`, `sign_ups_open_at`/`sign_ups_lock_at`, `reminder` (when its reminder goes out, #135), `closed_at` and `closed_by_member_id`, `close_approved_at` and `close_approved_by_member_id` (the second approval, #97), check-in settings (`check_in_opens`, `check_in_closes`, secret `check_in_key` never sent to a browser, `check_in_latitude`/`longitude`), `calendar_id` (null: its main requirement's), `series_id`, `changed_alone`, `created_by_member_id`, `updated_at`. For an event a member suggested (#579): `suggested_by_member_id`, `suggestion_state` ('waiting' or 'declined'; null for a normal event, including an approved suggestion), `suggestion_decided_by_member_id`, `suggestion_decided_at`, `suggestion_decline_reason` (all three cleared when a declined one is submitted again); while `suggestion_state` is set, every calendar, sign-up and progress query leaves the event out. Landing: `cancelled_at`, `cancelled_by_member_id`, `cancel_message`. Delete: hard (#108, landing), cascading every `event_*` table; Google copies are removed through the outbox from `google_event_copies`, which outlives the row.

**`event_credits`**: what the event gives, per requirement: for attending (position 0 is the **Main requirement**), for running it (organiser and chairs) and for driving. Primary key (`event_id`, `kind`, `position`), `amount` ≥ 0. 'running' gives no credit any more: chairs' extra credit is chosen per chair in `event_chair_credits`, and [Extra credit for chairs](build-plan.md#extra-credit-for-chairs-switch-events) removes 'running'.

**`event_chair_credits`**: extra credit the organiser gives chosen chairs, when the chapter setting `chairCredit` is on. Primary key (`event_id`, `member_id`, `requirement_id`); (`event_id`, `member_id`) → `event_chairs` cascade, so removing a chair removes theirs; `requirement_id` → requirements cascade; `amount` > 0 in the requirement's unit. Written to `credits` when the event closes, never automatically.

**`event_chairs`**: the event's chairs, named or volunteered. Primary key (`event_id`, `member_id`), `volunteered`.

**`event_sign_ups`**: members on the **Sign-up list**. Primary key (`event_id`, `member_id`), `note`, `note_for_everyone`, `cancelled_at`. Nobody is taken off: cancelling marks the row, signing up again clears it. Guests aren't here (see #121).

**`event_check_ins`**: who checked in, once each. Primary key (`event_id`, `member_id`), `method` ('qr', 'hand'; #107 adds 'photo'), `at`, `by_member_id`. Checking in also puts the member on the sign-up list.

**`event_attendance`**: a member's **Attendance** report waiting for the closer: a `summary`, or `arrived`/`left_at` clock times, never both. One row per member, latest only. It never gives credit by itself.

**`event_files`**: flyers, documents and photos: an upload (`stored_file_id`) or a checked link (`url`, `name`, `site`), never both; `photo` for images added after the event started.

### Actions

- **events** (`events.ts`, feature `events`): `events.create` (createEvent) · in run (edit access to the calendar it goes on); `events.update` · in run (`canEditEvent`), with a scope for series dates; `events.sign-up`, `events.cancel-sign-up`, `events.save-sign-up-note`, `events.volunteer-to-chair`, `events.submit-attendance` · any-member, checked against `canSeeEvent`/`mayJoinEvent`. Landing (#108): `events.cancel`, `events.delete` · in run, with reads `describeEventCancel`, `describeEventDelete`. [Edit access per calendar](build-plan.md#edit-access-per-calendar-switch-events) has the rules for create, update, cancel and delete.
- **event files** (`event-files.ts`): `events.add-files`, `events.remove-file`, `events.discard-upload` (the uploader, for one not on an event) · in run.
- **check-in** (`check-in.ts`, feature `check-in`): `check-in.open` · in run (organiser, chairs, close-events); `check-in.scan` · any-member; `check-in.by-hand` · in run; `check-in.settings` · change-chapter-settings; read `checkInScreen`.
