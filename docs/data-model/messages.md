# HQ's data model: Messages

Part of [HQ's data model](../data-model.md).

## 9. Messages

Private messages between members, switch `messages`. **Not built yet:** planned on 2026-12-21 and rewritten on 2026-12-22, epic #600. The reasons are in [decision record 0001](../adr/0001-private-messages-on-durable-objects.md).

Messages themselves are never in this database. They're in Cloudflare, in one small database for the whole chapter. HQ keeps who is in each chat, what they may do there, who blocked whom, and reports, so reading and writing messages never wakes it.

```mermaid
erDiagram
    members ||--o{ chat_members : "is in"
    chats ||--o{ chat_members : has
    chats ||--o{ chat_audiences : "is for"
    chats ||--o{ chat_permission_audiences : "lets"
    events |o--o| chats : "has one"
    event_series |o--o| chats : "or one for all its dates"
    members ||--o{ message_blocks : "blocks"
    members ||--o{ message_reports : "is reported in"
    chats |o--o{ message_reports : "came from"
    members ||--o| message_sending_off : ""
    message_reports |o--o| message_sending_off : "led to"
```

### Tables in HQ

**`chats`** (#605): one per **Chat**. Owner: `server/messages/chats.ts`, which every action below uses. Key:
- `kind` ('direct', 'group', 'event', 'chapter'); `name` (60 characters at most; null for a one-to-one or a group nobody named), `description` (140), `photo_file_id` (the file's id in the messages bucket, not a `stored_files` row);
- `people_key`: a hash of the sorted member ids, for one-to-ones and groups. `twin`: true for a group that ended up with the same people as another because someone left. A partial unique index on (`kind`, `people_key`) where `twin` is false means the same people have one one-to-one and one group. The two never compete: a group that shrinks to two keeps its own key;
- `event_id` → events set null, unique; `series_id` → event_series set null, unique. An event chat has at most one of them, and nothing else has either;
- `everyone`: a chapter chat for every current member: every account type but Alumni. At most one that isn't deleted (a partial unique index where `read_only_until` is null). It has no `chat_audiences` rows;
- `waiting` (#628): how many people a chapter chat is for who don't fit in it;
- `permissions` (jsonb, chapter chats only): for each of write, react, add, pin, remove and edit, 'everyone', 'admins' or 'some'; `earlier_visible_since` (null to start: new people see nothing from before they joined; otherwise when that was turned on, and people who join for the first time later see messages from then on). `details_set` (jsonb: who set the name, the description and the photo, and when, for a report about them);
- `version`: goes up with every change to anything above or to its people. The Worker ignores older ones;
- `started_by_member_id`, `created_at` (counts the 20 chats an hour someone may start, and says which of two groups is older), `archived_at` (when the daily sweep moved an event's chat to Archived), `emptied_at`, `read_only_until` (a chapter chat left with nobody by deleting a group, position or account type, or deleted for everyone) and `read_only_why` ('group-deleted', 'deleted'), with `deleted_by_member_id`, who can undo it for 10 minutes. While it's set, nobody's place in the chat changes.

Delete: hard, by the daily check: 12 months after `emptied_at`, or once `read_only_until` has passed. Nobody leaves a one-to-one, so the check sets its `emptied_at` once both accounts are deleted, or the one account in a chat with yourself.

**`chat_members`** (#605): who is or was in one, a row for each time they were. `chat_id`, `member_id`, `joined_at`, `sees_from` (when what they can read starts: set once, as the row is made), `added_by_member_id`, `is_admin` (a **Group admin**), `reached_by` (#792: jsonb, a chapter chat's permissions that are 'some' and reach them, kept so a change can be told from none), `left_at`, `left_how` ('left', 'removed', 'cancelled', 'followed': HQ took them out of a chapter chat). A partial unique index on (`chat_id`, `member_id`) where `left_at` is null: nobody is in a chat twice. Coming back makes a new row, so what was said in between is never theirs to read, and being a group admin ends with the row. Index on `member_id`. Delete: cascades with the chat. Rows stay after someone leaves, because they're what the person can still read, and deleting their account has to find them.

**`chat_audiences`** (#628): who a chapter chat is for. Shaped as `calendar_audiences` without a member: one of `account_type_id`, `group_id` or `position_id` for each row. `chat_id` → chats cascade. 500 people at most. Its people are worked out by `server/audience.ts` and written to `chat_members`, so a change can be compared with who was there.

**`chat_permission_audiences`** (#792): who the 'some' of one permission is, besides the group admins. It counts only people in the chat. `chat_id` → chats cascade, `permission`, and one of the same three.

**`message_blocks`** (#610): who blocked whom. Primary key (`blocker_member_id`, `blocked_member_id`). Delete: hard, on unblocking; cascades with either member.

**`message_reports`** (#612): a reported message with a copy of it and up to 10 before it, or a reported group. Key: `kind` ('message', 'group'), `chat_id` → chats set null, `messages` (jsonb: each one's id, sender, text, earlier wording, time, whether it was deleted or removed, a poll's question and options, and each file's id, name, type and size), `group_details` (jsonb: the name, description and photo, with who set each and when), `reporter_member_id`, `reported_member_id` (null for a group), `reason`, `note`, `message_removed_at`, `message_removed_by_member_id`, `closed_at`, `closed_by_member_id`, `closing_note`. Read only by the executive board and admins, never by the member it's about. Delete: hard, by the daily sweep, 12 months after it was made. It's the one place HQ holds message text. The photos and files are copied in the messages bucket under the report's id, and deleted with it.

**`message_sending_off`** (#612): members who can't write messages for now. Primary key `member_id`, `turned_off_at`, `turned_off_by_member_id`, `report_id`. Delete: hard, on turning sending back on.

**`messages_member_version`** (#605): a Postgres sequence, not a table. A job that sends one member's state to the Worker takes the next number before reading that state, so the Worker can ignore an older one.

### Kept in other tables

- **Preference** `messages` (`member_preferences`): `{ showSeen, showOnline, showBar, joinEventChats }`, all on to start except `joinEventChats`.
- **Preference** `messages-push-asked` (true or false): they sent their first message and were asked whether to turn push on.
- **Notification choices:** kinds `message` (push on, email off) and `message-reported`.
- **Chapter settings:** `alert:messages` (the usage alert; no row means on, at 60% and 80%, to the system admin and the advisor), `usage:messages` (JSON: the UTC `day` counted and what was `used` of each limit, null for one that couldn't be read; only the last day is kept), `messages:group-limit` (the most people in a group; no row means everyone in the chapter), and `messages:space` (gigabytes for photos and files; no row means 5).

### Actions

All in feature `messages`.

- **messages** · any-member, checked in `run`, in a file for each feature so they're built side by side: `messages.start-chat` (`messages.ts`); `messages.add-people`, `.remove-person`, `.leave`, `.set-admin`, `.save-details` (name, description, photo; `message-groups.ts`); `messages.join-event-chat` (`event-chats.ts`); `messages.block`, `.unblock` (`message-blocks.ts`); `messages.report` (`message-reports.ts`). **They write no audit entry,** because it would show officers who talks to whom.
- **chapter chats** (`chapter-chats.ts`): `chapter-chats.create` · manage-chapter-chats. `chapter-chats.set-people`, `.set-permission`, `.set-earlier`, `.set-admin`, `.delete` · in run: someone in that chat who's a group admin, or manage-chapter-chats. `chapter-chats.save-details` (name, description, photo) · in run: someone in that chat its edit permission lets. Each writes an audit entry, shown under the kind "Messages". `chapter-chats.undo-delete` · in run: whoever deleted it, within 10 minutes; refused for the whole chapter's chat if another has been made since. `chatSettings(db, access, chatId)` is the one read a holder outside the chat gets, and it has nothing from the Worker.
- **message reports** (`message-reports.ts`): `message-reports.open`, `.close`, `.reopen`, `.remove-message`, `.turn-off-sending`, `.turn-on-sending` · the executive board and admins, checked in `run`. Each writes an audit entry, without message text. All but turning sending off or on name nobody and link to nothing, and the audit log and its download leave them out for the member the report is about.
- **message settings** (`message-settings.ts`): `message-settings.save({ mostPeople, spaceGb })`, `mostPeople` null for everyone in the chapter and `spaceGb` from 1 to 100, the space for photos and files · the system admin only. It writes an audit entry.
- **Changed elsewhere:** `events.create` and `events.update` make an event's chat, `events.sign-up` joins it for members who chose that, and `events.cancel-sign-up` takes them out, both through `followEventChats` (Keeping chats in step).

### Keeping chats in step

- `followChapterChats(tx)` in `server/messages/chapter-chats.ts` works out who each chapter chat reaches, compares it with `chat_members`, writes the difference and raises `version`. It does the same for whom each chat's permissions reach. `keepingAccessInStep` calls it in the same transaction as every change to a position's holders, a group, a position, an account type, a member's removal or return, the `messages` switch, or a term being carried over. So does getting an account (`server/actions/onboarding.ts`). The daily sweep calls it for everyone. It leaves out chats with `read_only_until`. It adds only people who have the switch and an account, and takes out only people the chat no longer reaches: losing the switch, or not being able to sign in for a while, keeps their row and `is_admin`.
- `followEventChats(tx, changes)` in `server/messages/event-chats.ts` compares who's in an event's chat with who's signed up and who runs it, in the transaction that changed either. It takes out whoever has no sign-up left on any date and doesn't run one, keeps `is_admin` for the organiser and chairs, and adds only new organisers and chairs and those who chose to join by signing up. Someone who left by themselves isn't put back by anyone else's change. It runs once in a transaction, last, because it holds the lock on who's in chats.
- `chatPeople(tx, chatId)` in `server/messages/chats.ts` is the one place that adds or takes out a person. It sets `sees_from`, recalculates `people_key`, raises `version` and makes the gray line.
- `sees_from` is: a group, when they're added; an event chat, when the chat was made; a chapter chat, `earlier_visible_since` for someone who has never been in it, or when they join if that's empty. Someone coming back to a group or a chapter chat starts at that moment.

### Photos and files

They're in the private bucket `app-messages-files`, which only the Worker reaches, and have **no `stored_files` row**: like backups, they're an exception to "every object in R2 has a row". The Worker holds the record. Their total size is added to HQ's file storage meter once a day: the check saves what the Worker answers under `messages:files-used`, so nothing is asked while someone looks at the meter.

Where they are: `c/{chat}/{file}`, a photo's small copy at `…/s`, a report's copies at `r/{report}/{file}`, and anything deleted at `k/…`, where no address leads. A browser is only ever given signed paths, each good for one thing with one file until a set time.

### In the Worker

`ChapterMessages`, one object for the chapter, has its own SQLite tables. Every table about a chat starts its key with the chat's id. A ticket that adds or changes one updates this list.

| Table | One row for | Key |
|---|---|---|
| `members` | A member's state from HQ: name, version, may use, may send, Seen, online, blocked ids, push devices and which of them are gone; today's counts, with the rows their searches read | member |
| `ended` | When a member's access last ended, so nothing from before then opens a connection. Its own table, because access can end for someone HQ has said nothing else about. A row goes after 13 hours, when no pass from before it still works | member |
| `chats` | A chat's state from HQ: version, kind, name, description, photo, whether it's the whole chapter's, its event, until when it can only be read and why, how many people are in it now, the number of its newest message if that one was erased (so it's never used again), who started it, and whether a message there was ever erased; the rows written there today, for its limit; the people in it now, saved as one list the first time it's needed and cleared by any change to one of them; the pinned message; before when it isn't looked at for pushes; whether it's closed for a restore | chat |
| `seats` | A person's place in a chat, now or in the past: whether they're in it, how they left, group admin, what HQ's permissions let them do, the periods they can read (all from HQ), the message numbers around those, how the chat looked when they went (all they're told of it after that), read up to, marked unread, muted until, mentions through a mute, pinned, archived at, cleared up to, last pushed and how many times since they read it, emailed up to. Also indexed by chat | member and chat |
| `messages` | A message or a gray line: its id (unique), sender, text, sent, edited, deleted and removed times, the id it replies to, mentions (JSON: member id, start, length, and `quiet` for one an edit added, which tells nobody), card, poll, silent, and whether it holds photos, other files or both. Those with mentions, with a website in their text, with photos and with other files each have an index of their own by chat and number, so a message with none of them costs no row more | chat and number |
| `reactions` | One reaction. Also indexed by member | chat, message and member |
| `votes` | All that one person chooses in a poll: the options by position (JSON) and when. One row for each person and not for each option, so a vote that moves is one write and nobody is counted twice after a restore. Also indexed by member | chat, message and member |
| `earlier_wording` | An edit's earlier text and mentions | chat, message and time |
| `uploads` | A place asked for, until its message is sent: the file as it was described, who asked, how much of it is stored, whether it's for a chat's own photo, and how often it was tried again. Erased with its file after a day | file |
| `files` | A photo, file or link, for messages and the Media page: its kind, name, type, sizes, and where it is ('here', 'leaving' while it's moved away, 'unknown' after a restore until it's been looked for). Its id is unique. A link has one only when its card has a picture, after the files, erased once it's 90 days old | chat, message and position |
| `chat_photos` | A chat's own photo, and an old one until it's erased | chat and file |
| `report_files` | A copy a report keeps, and whether it's been made | report and file |
| `erasing` | A file to erase from the bucket, once no report still waits for its copy | where it is in the bucket |
| `space` | How many bytes all of it takes. Kept in a row because the object forgets what's in memory each time it sleeps; counted again once a day from the bucket's own list | one row |
| `read_links` | What a page gave to whoever pasted its address, its picture's id included, until their message is sent or 10 minutes are over | member and address |
| `due` | Something for the alarm, and how often it was tried | time, kind and what |
| `erased_members` | An account erased: its id and when, kept 60 days so neither a restore nor a late state from HQ brings anything back. The service keeps no row in `members` or `seats` for a deleted account | member |
| `erased_chats` | A chat HQ deleted: its id and when, kept 60 days so a restore can't bring it back | chat |
| `gone_messages` | A message deleted or removed: its id, when and which of the two, kept 60 days so a restore doesn't bring it back even when its own row was lost | chat and message |
| `restores` | A chat that's closed for a restore: which run, the highest message number in its copy, which state from HQ opens it, and what whoever left since the copy may see of it: how the chat looked then, the ids of its first few people, and whose places came back. The row goes when the chat opens. Its own table, because the chat's own row can be what was lost | chat |
| `restored_rows` | How many rows restores wrote today, so they stop at half of the plan's day | day |
| `settings` | What HQ sends for the whole service: its address, the app's name, the space for files, where to send measurements. Also when each kind of failure was last reported there (JSON), so the hour's wait outlasts the object's sleep | one row |
| `steps` | A table change that has run, by its part and name | name |

Who's online and who's typing are in no table.

A new one-to-one or group is known only to whoever started it until someone writes in it. The service leaves it out of the others' lists and tells them nothing. They can still open it and write there, because "Message" on a profile gives the second person the same chat. Whether anyone has written is seen from the messages themselves, so it costs no row.
