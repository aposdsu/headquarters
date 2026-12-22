# HQ's data model: Data and API: #142 Email to a chosen group (switch `group-email`)

Part of [HQ's data model](../../../data-model.md).

#### #142 Email to a chosen group (switch `group-email`)

- **Tables read:** `members`, `saved_filters`, `email_sends`.
- **Tables added:** `group_emails`: `id` (the form's key); `sent_by_member_id` → members set null; `subject` text; `body` text (sanitised HTML); `saved_filter_id` → saved_filters set null; `sent_at`; `recipient_count` integer; `skipped_bounced` and `skipped_no_email` integers. `group_email_audiences`: as `task_audiences` (`group_email_id` → group_emails cascade). `group_email_skipped`: who was left out when it was sent (`group_email_id` → group_emails cascade, `member_id` → members cascade, `reason` bounces or no-email; primary key both ids). Deleting an account deletes the person's rows, and the email's counts stay. Emails sent before the table existed have only the count.
- **Server functions:** `group-email.send({ id, subject, body, audience?, savedFilterId? })` · email-a-group → resolves recipients (`server/audience.ts` or `filterMembers`), leaves out removed members and keeps who was skipped (a bouncing email, or none), refuses an audience nobody in would get it, saves the row, queues one outbox job (`group-email:<id>`) that sends each copy with the member's name filled in and replies to the officer's contact email, recording each address in `email_sends`.
- **Queries:** `groupEmailPreview(db, access, audience)`: count, and the members listed who bounce or have no email.
- **Routes:** `/group-email` (already in the menu).
