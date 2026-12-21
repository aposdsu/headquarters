# HQ's data model: Notifications and email

Part of [HQ's data model](../data-model.md).

## 7. Notifications and email

```mermaid
erDiagram
    members ||--o{ notifications : receives
    members ||--o{ notification_choices : ""
    members ||--o| notification_seen : ""
    members ||--o{ announcements : "posted"
    stored_files ||--o| announcements : "image"
```

### Tables

**`notifications`**: one row per notification per member, made by `sendNotification`. Key: `key` (unique: sending twice makes one), `member_id`, `category` (events, attendance, tasks, money, announcements, blog, members, system), `kind`, `icon`, `parts` (the sentence), `href`, `actions` and `action_done` (must be one of `actions`), announcement styling (`priority`, `banner_tone`, `popup`, `exec_board`), `read_at`. Delete: the daily sweep deletes rows older than 12 months.

**`notification_choices`**: a member's push and email choices, only the ones they changed. Primary key (`member_id`, `kind`, `channel`), `channel` push or email.

**`notification_seen`**: when a member last looked at the notifications page; the bell counts what came after.

**`email_sends`**: one row per job and recipient, written before Gmail is called and marked `sent_at` after, so a retry sends only to who wasn't reached; `held_until` when Gmail's daily limit refused it. Unique (`job_key`, `address`); also counts today's emails.

**`mailbox_reads`**: where HQ last read a Google account's mailbox for bounces.

**`announcements`**: a post to members. `posted_by` (not null), `text`, `image_file_id` (stored file, kind announcement-image) and `image_description`, `audience` (jsonb tagged union, `lib/announcements.ts`), `priority` (standard, important), `card_links`, `post_at` (scheduled), `posted_at` (null while waiting; indexed), `edited_at`. Delete: hard.

### Actions

- **notifications** (`notifications.ts`, feature `notifications`): `notifications.read`, `notifications.act`, `notifications.open` · any-member (their own).
- **settings** (`notification-settings.ts`): `notification-settings.choose` · any-member.
- **bugs** (`bugs.ts`, feature `bug-reports`): `bugs.report` · any-member.
- **announcements** (`announcements.ts`, feature `announcements`, permission post-announcements): `announcements.post`, `announcements.update`, `announcements.post-now`, `announcements.delete`.
