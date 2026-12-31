# HQ's data model: Calendar

Part of [HQ's data model](../data-model.md).

## 4. Calendar

Chapter calendars in Google, members' own Google calendars, and free time.

```mermaid
erDiagram
    requirements |o--o| calendars : "has its own"
    calendars |o--o{ events : ""
    events ||--o| google_event_copies : "copy in Google"
    members ||--o{ hidden_calendars : ""
    members ||--o{ not_busy_calendars : ""
    members ||--o| member_calendar_adding : ""
    members ||--o{ member_event_copies : ""
    members ||--o| member_busy_sync : ""
    members ||--o{ member_busy_times : ""
```

### Tables

**`calendars`**: a chapter **Calendar**, published as a Google calendar owned by HQ's calendar account: public when everyone in the chapter can see it, private otherwise. The daily check makes a private one private again if Google lets anyone read it. Owner: `server/actions/calendars.ts`. Key: `requirement_id` (unique, set for a requirement's calendar, cascade), `name`, `color` (HQ's own, never sent to Google), `google_calendar_id` (once the outbox made it), `opening_since` (how long a calendar for everyone has waited to be public in Google; null once it is), `opening_held_by` (what stopped the last try: `events` or `google`). Delete: hard; its events move back to their main requirement's calendar.

**`calendar_audiences.nobody`**: its only target was a position that has been disabled, so the calendar is for nobody until someone chooses again. No rows still means everyone, and any other row names exactly one target.

**`calendar_editors`**: who can edit a calendar, like sharing a Google calendar: creating, changing, cancelling and deleting every event on it, and giving others edit access. Shaped as `calendar_audiences`: `calendar_id` → calendars cascade; one of `role_id` (→ roles cascade, since roles are deleted for good), `position_id`, `group_id` or `member_id` (cascade). Positions are the usual choice, so access follows an officer handover. "Edit all calendars" covers every calendar without rows.

**`google_event_copies`**: which Google calendar holds an event's copy. Primary key `event_id`, with no foreign key, so a copy can still be deleted after the event is gone. `placeInGoogle` (`server/calendars.ts`) says which calendar an event belongs on: its own, or HQ's private one (its Google id is the `privateGoogleCalendar` key in `chapter_settings`) when `mayBeOnGoogle` says no. `sent_hash` and `returned_hash` are hashes of what HQ last sent and of the details Google answered with, so a copy whose description Google tidied still counts as up to date. An event is marked `events.keep_off_public` when it leaves a calendar only some people can see (`watchCalendars`), and from then on goes only on private ones, until someone who can edit it picks "Everyone in the chapter" under Who can see it (`allowOnPublic`); nothing else clears the mark.

**`google_copy_writes`**: other Google calendars a copy of an event may be on. Written before HQ sends a copy and deleted once Google confirms it, so a copy whose answer was lost is still found and removed. Primary key (`event_id`, `google_calendar_id`), no foreign key. While `sending_until` hasn't passed, Google may still be carrying the write out, and a calendar doesn't open to everyone.

**`google_calendars_missing`**: the calendars HQ made that Google can't find: `google_calendar_id` (primary key), `since`, `days` (on how many days Google said so) and `last_on` (the last of them). A 404 adds or counts one, and the daily check takes it away once Google finds the calendar again. After three days of it, or on a 410 at once, the calendar counts as deleted: it's made again and the members who manage calendars are told. The three days count only while HQ's account is the one that made it (`calendars.google_made_by`, null for the older ones, which go together) and is shown another chapter calendar it made as its owner, so a calendar made in another account proves nothing. The daily check keeps the connected address as the maker of the calendars it owns, which fills in the older ones and covers handing them over to a new account; the older ones wait while another of them is missing. A calendar deleted in HQ while Google can't find it follows the same rule: its `google-calendar-delete` row waits for each daily sweep until then. Otherwise nothing is made, and they're asked to check the account. A copy that may still be on a missing calendar keeps its `google_copy_writes` note until the calendar is found.

**`hidden_calendars`** (code: `hiddenGoogleCalendars`): a member's own Google calendars they hid in the Events filter (what shows, never busy times). Only Google's calendar id, never a name or event. Disconnecting deletes them.

**`not_busy_calendars`** (code: `notBusyGoogleCalendars`): a member's own Google calendars they don't count as busy (Settings › Google Calendar, "Count as busy"). No row means it counts. Only Google's calendar id. Disconnecting deletes them.

**`member_calendar_adding`**: a member's choice to add the events they sign up for to their Google Calendar, and which calendar. No row: on, to their main one. `stopped_at` when their access ended.

**`member_event_copies`**: each copy HQ added to a member's own calendar. Primary key (`event_id`, `member_id`), no foreign key to events, for the same reason as `google_event_copies`.

**`member_busy_sync`**: when a connected member's calendars were last read for free time; read again only once an hour old.

**`member_busy_times`**: a member's busy start and end times for the next 8 weeks (never a title, place or guest), with the Google `calendar_id` they came from. Disconnecting deletes them.

### Actions

- **calendars** (`calendars.ts`, feature `google-calendars`): `calendars.create`, `calendars.delete` · manage-calendars.
- **sharing calendars** (`calendars.ts`, feature `calendar-sharing`): `calendars.share`, `calendars.unshare` · share-calendars. Removing a member, or deleting their account, queues `calendar-unshare` for every calendar HQ shared with one of their addresses and every one only some people see. An address the chapter or a current member still uses keeps its shares. When Google refuses to stop, HQ reads the calendar's list: someone who isn't on it counts as done, and otherwise the daily sweep asks again and the refusal is reported once. The daily sweep deletes both kinds of request about someone once Google has stopped.
- **members' Google calendars** (`google-calendar.ts`): `google-calendar.show`, `google-calendar.disconnect` · any-member (feature `calendar-reading`); `google-calendar.set-adding`, `google-calendar.add-signed-up`, `google-calendar.add-event` · any-member (feature `calendar-adding`). The audit entry `google-calendar.connect` is written when Better Auth saves the connection (`server/google/connected.ts`), which also emails the member (`google-calendar-email`); a new password set from a reset link disconnects it (`endGoogleCalendar`, from `onPasswordReset` in `server/auth.ts`) with a `google-calendar.disconnect` entry as the member's.
- Landing (#119, `calendar-view.ts`, feature `month-calendar`): `calendar.save-view`, `calendar.set-hidden` · any-member; `calendar.set-color` · in run (set-requirements for a requirement's calendar, manage-calendars otherwise).
