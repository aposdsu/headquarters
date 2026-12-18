# Reading calendars shared with the chapter: one read-only permission on HQ's calendar account

- **Status:** Accepted. Kingsley chose the read-only permission on 2026-12-10 (Decisions needed, question 35)
- **Decided by:** tech lead, for Kingsley's request of 2026-12-09 to add subscribed calendars
- **Date:** 2026-12-09

## In plain English

Kingsley wants admins, or anyone on exec with "Manage calendars", to add a Google calendar from outside HQ, such as another chapter's whole calendar, and give it its own name in HQ without renaming it in Google. HQ calls this a **subscribed calendar**.

HQ reads a subscribed calendar as its own calendar account, `calendar@app.aposdsu.org`. The other chapter either makes its calendar public or shares it with that address, and an officer pastes the calendar's ID or link into HQ. HQ keeps a copy of its events, refreshed through the day, and shows them on the Events page in the calendar's color, read-only: nobody signs up for them in HQ.

To read a calendar it didn't create, the calendar account needs one more permission, read-only: "View events on all your calendars" (`calendar.events.readonly`). It's added to HQ's internal Google project, which Google doesn't review, so it doesn't touch the review of members' calendar reading or its timing. Because it's a new Google permission, Kingsley decides it.

## Context

- HQ's calendar account has `calendar.app.created` (the calendars HQ makes) and `calendar.acls` (sharing them), in the internal project (`docs/adr/0006-how-hq-signs-in-to-google.md`). `calendar.app.created` covers only calendars HQ created, so it can't read another chapter's.
- Google's `events.list` accepts any one of nine permissions (checked 2026-12-09). The narrowest that read a calendar HQ didn't make are:
  - `calendar.events.public.readonly`: events on public calendars only.
  - `calendar.events.readonly`: events on every calendar the account can see, public or shared with it.
  - `calendar.readonly` also reads calendar settings and the calendar list, which HQ doesn't need.
- The same `events.list` answer carries the calendar's own name and time zone, so HQ needs no permission for calendar settings.
- `events.list` gives a sync token on its last page. Asking again with it returns only what changed since, deletions included. Google answers 410 when a token expires, and the copy is then read again in full.
- Internal projects are not reviewed by Google, whatever the permission (`docs/adr/0006-how-hq-signs-in-to-google.md`).
- HQ's database sleeps when nobody uses HQ (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`). Background work runs through the outbox and QStash, in fixed slots (`docs/adr/0005-background-jobs.md`).

## Decision

- **Permission:** add `calendar.events.readonly` to `calendar@app.aposdsu.org` in the internal project, once Kingsley agrees. An admin reconnects the calendar account once on HQ's Google connection screen to grant it. Members' permissions and the external project don't change.
- **Which calendars:** any Google calendar the calendar account can read: a public one, or one shared with `calendar@app.aposdsu.org` with "See all event details". The officer pastes its calendar ID, its public link, its embed code or its iCal address, and HQ takes the calendar ID from it. HQ never asks anyone for a password or a secret iCal address.
- **What HQ keeps:** one record per subscribed calendar (the calendar ID, its name in Google, its name in HQ, its color, who can see it, and the sync token) and a copy of its events from 30 days ago to 6 months ahead: title, times, place, description and the event's Google link. Guests, attachments and reminders aren't read.
- **When HQ reads it:**
  - in full when it's added;
  - when someone opens the Events page and the copy is more than 15 minutes old, as a background job through the outbox, so the page never waits on Google and shows the copy it has;
  - in the daily sweep.
  Each read after the first uses the sync token, so it brings only what changed, except the daily sweep's, which reads the whole window again: a sync token never reports an unchanged event that has only now come inside the 6 months (added 2026-12-18).
- **Read-only in HQ:** a subscribed event has no sign-ups, credit, check-in, guests, sharing or notifications. It isn't an HQ event, so it isn't in Search, the Sunday email, Your sign-ups, Fits your free time or the heat map, and it never counts as a clash.
- **Its name:** the name in HQ is HQ's own. Renaming it never changes the calendar in Google, and HQ never writes to a subscribed calendar.
- **When reading fails** (the owner stops sharing it, makes it private or deletes it): HQ keeps the last copy, marks the calendar "Can't read" on Settings › Chapter › Calendars with how to fix it, and tells the people with "Manage calendars" once in HQ's notifications. It doesn't retry on every visit, only on the next scheduled read or when an officer presses "Try again".
- **Removing** a subscribed calendar deletes HQ's record and its copy of the events. Nothing changes in Google.

## Consequences

- An admin reconnects the calendar account once after the permission is added.
- The calendar account can read every calendar shared with it. It already owns all of HQ's calendars, so this widens its reach only to calendars other people chose to share with it.
- A change in a subscribed calendar can take up to 15 minutes to show while members use HQ, and up to a day overnight.
- One more table for the copies, kept small by the 30-day and 6-month window.
- If Kingsley chooses public calendars only, the permission is `calendar.events.public.readonly` instead, and the steps that ask the other chapter to share with HQ's address go away. Everything else stays the same.

## Alternatives considered

- **Public calendars only** (`calendar.events.public.readonly`). The narrowest permission, but another chapter would have to make its whole calendar public to share it with us, which many won't want.
- **The calendar's iCal address, with no Google permission.** Works for any calendar app, but a private calendar's iCal address is a secret link that works like a password, HQ would have to store it, and reading iCal files needs a new package to understand repeating events. Google calendars are what Kingsley asked for.
- **Reading Google on every visit, with nothing stored.** Always fresh, but every member opening Events would call Google, which is slow and uses the calendar account's quota for the whole chapter.
- **Google's change notifications.** Rejected for the same reasons as in `docs/adr/0008-google-calendars.md`: they need a public endpoint that wakes the database at any hour and channels that expire.

## Sources

- [Calendar API scopes](https://developers.google.com/workspace/calendar/api/auth) (checked 2026-12-09)
- [events.list: authorization, sync tokens and the calendar's summary and time zone](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) (checked 2026-12-09)
- [Incremental synchronization](https://developers.google.com/workspace/calendar/api/guides/sync)
