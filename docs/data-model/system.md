# HQ's data model: System

Part of [HQ's data model](../data-model.md).

## 8. System

The audit log, feature switches, chapter settings, background jobs and HQ's own Google accounts.

```mermaid
erDiagram
    members |o--o{ audit_log : "made"
    feature_switch ||--o{ feature_switch_audience : "on for"
    feature_switch_audience }o--o| groups : ""
    feature_switch_audience }o--o| positions : ""
    feature_switch_audience }o--o| account_types : ""
    feature_switch_audience }o--o| members : ""
    members |o--o{ google_connections : connected
```

### Tables

**`audit_log`**: one entry per action, in the action's transaction. Key: `at`, `actor_kind` (member, system-admin, developer, hq; a member's entry names the member, any other names none), `actor_member_id` (`on delete restrict`), `action`, `summary` (words only, never input or personal details), `record_type`/`record_id`/`record_name`, and `request_id`/`request_hash` (the ID a form sent to make something new, and a keyed hash of what it sent; unique per action, null for everything else and for entries from before, and never shown). Append only, with one exception: when something is made again after being deleted, those two move from the older entry to the newest.

**`feature_switch`**: one row per feature still being built: `state` off, some or everyone, `changed_at`, `changed_by_member_id`. No row: off in production, on elsewhere.

**`feature_switch_audience`**: who a switch set to "some" is on for, one target per row.

**`chapter_settings`**: key/value chapter settings; no row means the default. `lastTerm` is the last term with records that included today, which a new term carries over in a break; only HQ writes it (`server/term-source.ts`). See [Chapter settings](shared-pieces.md#h-chapter-settings).

**`outbox`**: work outside HQ, queued in the change's transaction and carried out with retries. Key: `key` (unique), `kind`, `payload`, `done_steps`, `attempts`, `last_error`, `claimed_until`, `done_at`. Delete: the daily sweep deletes the finished jobs that sent a notification's email or push after 30 days; the other kinds that send email go after 12 months, and the rest stay.

**`scheduled_job`**: work for later, in a 15-minute slot; handed to QStash within 7 days (`handed_over_at`), moved to the outbox when due (`queued_at`).

**`job_calls`**: QStash calls per UTC day, for the System page.

**`google_connections`**: HQ's own Google accounts (`account` 'sending', 'calendar' or 'files'), with the encrypted refresh token, scopes, who connected it, `broken_at` when Google revoked it, and `refused_at` when Google first refused a call for a permission it doesn't have. The address each must be signed in as is a `chapter_settings` row (`sendingEmail`, `calendarEmail`, `filesEmail`), saved by `google-connection.set-addresses`; a connection made as another address isn't used, and its work waits.

**`backups`**: each nightly backup that reached the bucket, inserted by the backup workflow.

### Actions

- **feature switches** (`feature-switches.ts`): `feature-switches.change` · in run (system grant "Change feature switches"); system actions `feature-switches.change`, `feature-switches.allow`, `feature-switches.disallow`.
- **chapter settings** (`chapter-settings.ts`): `chapter-settings.change` · change-chapter-settings; `chapter-settings.set-logo` · change-chapter-settings (feature `chapter-setup`).
- **menu** (`menu.ts`, feature `chapter-setup`, permission change-the-menu): `menu.show-page`, `menu.move-page`, `menu.add-link`, `menu.edit-link`, `menu.move-link`, `menu.remove-link`. The menu is one `chapter_settings` row.
- **reports** (`reports.ts`, feature `reports`): reads `viewMemberDetails`, `viewAttendance`, `viewProgressReport` · view-reports; `reports.download-member-details`, `reports.download-attendance`, `reports.download-progress` · download-csvs; read `copyMemberContacts` · view-reports (Who owes what's list: manage-dues-and-fees, feature `dues`).
- **system admin**: `system.alert-settings`, `system.advisor-email`.
