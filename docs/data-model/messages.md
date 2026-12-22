# HQ's data model: Messages

Part of [HQ's data model](../data-model.md).

## 9. Messages

Private messages between members, switch `messages`. **Not built yet:** planned on 2026-12-21, epic #600. The reasons are in [decision record 0001](../adr/0001-private-messages-on-durable-objects.md).

Messages themselves are never in this database. They're in Cloudflare, one small database per conversation. HQ keeps who is in each conversation, who blocked whom, and reports, so reading and writing messages never wakes it.

```mermaid
erDiagram
    members ||--o{ conversation_members : "is in"
    conversations ||--o{ conversation_members : has
    members ||--o{ message_blocks : "blocks"
    members ||--o{ message_reports : "is reported in"
    conversations |o--o{ message_reports : "came from"
    members ||--o| message_sending_off : ""
    message_reports |o--o| message_sending_off : "led to"
```

### Tables

**`conversations`** (#605): one per one-to-one or group. Owner: `server/actions/messages.ts`. Key: `kind` (direct, group), `name` (group only, optional, 60 characters at most), `pair_key` (unique: both member ids in order, so two people have one one-to-one), `started_by_member_id`, `version` (goes up with every change to its people or name; the Worker ignores older ones), `emptied_at`, `restore` (jsonb, only while a developer is restoring it: the moment, the step, and the numbers of messages that must stay deleted; no text; #614). Delete: hard, by the daily check, once it has been empty for 12 months.

**`conversation_members`** (#605): who is or was in one. Primary key (`conversation_id`, `member_id`), `joined_at`, `added_by_member_id`, `left_at`. The person who can remove people from a group is `started_by_member_id` while they're in it, then whoever has the earliest `joined_at`. Delete: cascades with the conversation. A row stays after someone leaves, because deleting their account has to find it.

**`message_blocks`** (#610): who blocked whom. Primary key (`blocker_member_id`, `blocked_member_id`). Delete: hard, on unblocking; cascades with either member.

**`message_reports`** (#612): a reported message with a copy of it and up to 10 before it (`messages`, jsonb: number, sender, text, earlier wording, time, whether it was deleted, and each photo's or file's id, name, type and size). Key: `reporter_member_id`, `reported_member_id`, `reason`, `note`, `closed_at`, `closed_by_member_id`, `closing_note`. Read only by the executive board and admins, never by the member it's about. Delete: hard, by the daily sweep, 12 months after it was made. It's the one place HQ holds message text. The photos and files themselves are copied in the messages bucket, under the report's id, and deleted with it.

**`message_sending_off`** (#612): members who can't write messages for now. Primary key `member_id`, `turned_off_at`, `turned_off_by_member_id`, `report_id`. Delete: hard, on turning sending back on.

**`messages_member_version`** (#605): a Postgres sequence, not a table. A job that sends one member's state to the Worker takes the next number before reading that state, so the Worker can ignore an older one.

### Kept in other tables

- **Preference** `messages` (`member_preferences`): `{ showSeen, showOnline, showBar }`.
- **Notification choices:** kinds `message` (push on, email off) and `message-reported`.
- **Chapter settings:** `alert:messages`, `usage:messages`, `messages:group-limit` (the most people in a group; no row means everyone in the chapter), and `messages:space` (gigabytes for photos and files; no row means 5).

### Actions

All in feature `messages`.

- **messages** (`messages.ts`): `messages.start-conversation`, `messages.add-people`, `messages.remove-person`, `messages.leave`, `messages.rename`, `messages.block`, `messages.unblock`, `messages.report` · any-member. **They write no audit entry,** because it would show officers who talks to whom.
- **message reports** (`message-reports.ts`): `message-reports.open`, `.close`, `.reopen`, `.turn-off-sending`, `.turn-on-sending` · the executive board and admins, checked in `run`. Each writes an audit entry, without message text. Opening, closing and reopening name nobody and link to nothing, and the audit log and its download leave them out for the member the report is about. Turning sending off or on names the member, who is told.

- **message settings** (`message-settings.ts`): `message-settings.save` · the system admin only. It writes an audit entry.

### Photos and files

They're in the private bucket `hq-messages`, which only the Worker reaches, and have **no `stored_files` row**: like backups, they're an exception to "every object in R2 has a row". The `Conversation` holds the record. Their total size is added to HQ's file storage meter once a day.

### In the Worker

`Conversation` and `Inbox` objects each have their own SQLite tables, described with the ticket that adds them: #604, #607, #609, #610, #613, #615, #628, #656, #657, #659, #661, #665 and #668. `Space`, a single object, holds the total size of photos and files and the limit (#656). `Presence`, another, holds who has HQ open right now and no history (#665).
