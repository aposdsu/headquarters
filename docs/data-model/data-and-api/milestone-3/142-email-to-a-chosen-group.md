# HQ's data model: Data and API: #142 Email to a chosen group (switch `group-email`)

Part of [HQ's data model](../../../data-model.md).

#### #142 Email to a chosen group (switch `group-email`)

- **Tables read:** `members`, `saved_filters`, `email_sends`.
- **Tables added:** `group_emails`: `id` (the form's key); `sent_by_member_id` → members set null; `subject` text; `body` text (sanitised HTML); `saved_filter_id` → saved_filters set null; `sent_at`; `recipient_count` integer; `skipped_bounced` integer. `group_email_audiences`: as `task_audiences` (`group_email_id` → group_emails cascade).
- **Server functions:** `group-email.send({ id, subject, body, audience?, savedFilterId? })` · email-a-group → resolves recipients (`server/audience.ts` or `filterMembers`), leaves out bounced and removed members, saves the row, queues one outbox job (`group-email:<id>`) that sends each copy with the member's name filled in and replies to the officer's contact email, recording each address in `email_sends`.
- **Queries:** `groupEmailPreview(db, access, audience)`: count and bounced members listed.
- **Routes:** `/group-email` (already in the menu).
