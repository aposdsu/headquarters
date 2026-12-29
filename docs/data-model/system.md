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
```

### Tables

**`audit_log`**: one entry per action, in the action's transaction. Key: `at`, `actor_kind` (member, system-admin, developer, hq; a member's entry names the member, any other names none), `actor_member_id` (`on delete restrict`), `actor_name` (which system admin, by their name then, or their email before they gave one, on a system admin's entry that knows; null otherwise), `action`, `summary` (words only, never input or personal details), `record_type`/`record_id`/`record_name`, `actor_role` (what the maker was then: admin, member, system-admin, developer or hq; null on a member's entry from before it was kept), `verb` (the action in one of a closed set of verbs, `AUDIT_VERBS` in `server/audit-kinds.ts`, worked out from the action's name unless the entry names it; null on entries from before), `field`/`before`/`after` (the one field the change made and its values as words, null where there's none; a save that changes several fields writes an entry for each, through `fieldEntries` in `server/audit-changes.ts`), `withheld` (the field held a password, code, key, setup link, a message's text or a member's contact or personal details, so `before` and `after` are null on purpose, which a check enforces), and `request_id`/`request_hash` (the ID a form sent to make something new, and a keyed hash of what it sent; unique per action, null for everything else and for entries from before, and never shown). Indexes on (`actor_member_id`, `at`), (`verb`, `at`) and (`record_type`, `at`) serve the log's filters. Read through `listAuditLog`, `getAuditEntry` and `allAuditEntries` (`server/audit-log.ts`), which share the reader's permission and what they're kept from seeing; the CSV download is the action `audit-log.download`. Append only, with one exception: when something is made again after being deleted, those two move from the older entry to the newest.

**`feature_switch`**: one row per feature still being built: `state` off, some or everyone, `changed_at`, `changed_by_member_id`. No row: off in production, on elsewhere.

**`feature_switch_audience`**: who a switch set to "some" is on for, one target per row.

**`chapter_settings`**: key/value chapter settings; no row means the default. `lastTerm` is the last term with records that included today, which a new term carries over in a break; only HQ writes it (`server/term-source.ts`). See [Chapter settings](shared-pieces.md#h-chapter-settings).

**`outbox`**: work outside HQ, queued in the change's transaction and carried out with retries. Key: `key` (unique), `kind`, `payload`, `done_steps`, `attempts`, `last_error`, `claimed_until`, `done_at`. Delete: the daily sweep deletes the finished jobs that sent a notification's email or push after 30 days; the other kinds that send email go after 12 months, and the rest stay.

**`scheduled_job`**: work for later, in a 15-minute slot; handed to QStash within 7 days (`handed_over_at`), moved to the outbox when due (`queued_at`).

**`job_calls`**: QStash calls per UTC day, for the System page.

**`google_access`**: what Google said about each value in `GOOGLE_SENDING_ACCOUNT`, `GOOGLE_CALENDAR_ACCOUNT` and `GOOGLE_FILES_ACCOUNT`: `broken_at` when it ended the access, `refused_at` when it first refused a call for a permission the access doesn't have. The row's key is a fingerprint of the access, so a new value starts clean, and the access itself is never stored. A value gets its row once Google has answered about it.

**`google_connections`**: not read anymore. It held the access when accounts were connected in the app, and stays for one release so the version before can run. The settings `sendingEmail`, `calendarEmail` and `filesEmail` stay as long.

**`backups`**: each nightly backup that reached the bucket, inserted by the backup workflow.

**`service_accounts`**: who signs in to each outside service, as a system admin recorded it on the service's page. Key: `service` (the page's address, such as `neon`), `account` and `others` (emails as typed, never a password), `updated_at`. No row: "Not recorded". Changed only by `system.service-account`, which writes an audit entry naming the service and not the addresses (`server/services/accounts.ts`).

**`service_readings`**: each service's last answer to the Services pages, as the pages show it (`reading`, JSON of counts and words, never a person), and `read_at`. A visit within 30 seconds of `read_at` uses it instead of asking the service again; Refresh always asks. A failure is never stored. The row `neon-usage` holds Neon's raw usage, kept the same way, ready for the System page to share. Read and written by `server/services/readings.ts`.

### Actions

- **feature switches** (`feature-switches.ts`): system action `feature-switches.change`, only for system admins. Members, admins included, are refused (`saveSwitchFor`, `saveSwitchesFor`).
- Only system admins open the system admin area. The two grants a system admin could once give an admin, `system-page.allow`/`system-page.disallow` ("See the System page") and `feature-switches.allow`/`feature-switches.disallow` ("Change feature switches"), are gone with their table; the migration that dropped `system_grants` wrote an audit entry (`*.disallow`, by a developer) for each grant it removed.
- **chapter settings** (`chapter-settings.ts`): `chapter-settings.change` · change-chapter-settings; `chapter-settings.set-logo` · change-chapter-settings (feature `chapter-setup`).
- **menu** (`menu.ts`, feature `chapter-setup`, permission change-the-menu): `menu.show-page`, `menu.move-page`, `menu.add-link`, `menu.edit-link`, `menu.move-link`, `menu.remove-link`. The menu is one `chapter_settings` row.
- **reports** (`reports.ts`, feature `reports`): reads `viewMemberDetails`, `viewAttendance`, `viewProgressReport` · view-reports; `reports.download-member-details`, `reports.download-attendance`, `reports.download-progress` · download-csvs; read `copyMemberContacts` · view-reports (Who owes what's list: manage-dues-and-fees, feature `dues`).
- **system admin**: `system.alert-settings`, `system.advisor-email`, `system.service-account` (`service-accounts.ts`: a service's account and others with access).
