# Google Calendar: members' own calendars

What Google does with each request the app makes to show a member's own events, and to add chapter events to their calendar. **Both are off at launch** and wait for Google's approval.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. No calendar was read.
- **Compared with:** Google's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest) of the API, `calendar:v3` revision 20261216.
- **How to read it:** a fact ends with its source, such as [M1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `server/google/member-calendar.ts` (reading), `member-copies.ts` (adding) and `revoke.ts`.
- **See also:** `google-sign-in.md` for connecting, and `chapter-calendars.md` for everything the two have in common: IDs, errors, limits and lost answers.

## Before this is turned on

Two things have to be right first, because nobody would be told about either:

1. **One calendar that can't be read must not hide the others.** People have old and shared calendars in their list, and one that answers 403 or 404 should be left out while the rest still show (`loadOwnEvents`).
2. **When a member deletes the calendar they chose for copies, HQ has to stop and say so.** Replacing and adding then both answer 404, and trying again never helps (`syncCopy`).

Google also has to approve the permissions first. Don't test this on the members' project before that: only 100 people can ever connect until it's approved, and the count can't be reset. See `google-sign-in.md`.

## The short version

1. **The member connects their own account,** through the members' project. They can untick either permission.
2. **While that project is in "Testing" it's only for tests:** 100 named people, and 7 days each. See `google-sign-in.md`.
3. **We read, and don't keep.** Each page asks Google again, and waits 5 seconds at most.
4. **A copy we add is ours by its ID,** so adding it again never makes a second one.
5. **Nobody is emailed.** The copies have no guests.

## The requests

All start with `https://www.googleapis.com/calendar/v3`. "Permission" is the one we ask for [M1].

| Call | Address | Permission | For | Where |
|---|---|---|---|---|
| List their calendars | `GET /users/me/calendarList?maxResults=250` | `calendar.calendarlist.readonly` | Which calendars to show | `loadOwnEvents` |
| Only the ones they own | the same, with `minAccessRole=owner` | the same | Whose account it is, and where copies can go | `primaryCalendarUser`, `memberCalendars` |
| Read events | `GET /calendars/{id}/events?singleEvents=true&orderBy=startTime&timeMin=&timeMax=&maxResults=2500` | `calendar.events.readonly` | One request for each calendar they show | `loadOwnEvents`, `findInGoogle` |
| Replace a copy | `PUT /calendars/{id}/events/{event}` | `calendar.events.owned` | A sign-up, or a changed event | `syncCopy` |
| Add a copy | `POST /calendars/{id}/events` | the same | When there's nothing to replace | `syncCopy` |
| Remove a copy | `DELETE /calendars/{id}/events/{event}` | the same | A cancelled sign-up or event | `syncCopy` |

**What comes back**
- A list of calendars has up to 250 on a page, and `nextPageToken` when there's more [M1]. HQ reads the first page.
- `primary: true` marks the main calendar [M1]. **HQ** takes its `id` as the person's address. **Unknown:** Google's page doesn't promise that. *Find out:* connect one Gmail account and one from a Workspace.
- `accessRole` says how much they may see. `freeBusyReader` is only "busy" or "free" [M1].
- `timeMin` compares with an event's end and `timeMax` with its start, so an event that's under way is included [M1].
- `transparency: transparent` means it doesn't make them busy. Missing means it does [M1].
- A page of events can be short or empty and still not be the last [M1]. HQ reads one page of up to 2,500 for each calendar.

## Errors

| Status, reason | Meaning [M2] | Reading | Adding a copy | What a person notices |
|---|---|---|---|---|
| 400 `invalid_grant`, when asking for a token | They took the access away, or it ran out | Access ended | Stops for this member | "Google Calendar stopped working. Reconnect it to see your own events." |
| 401 | The token is wrong | Access ended | The same | The same |
| 403, a permission is missing | They unticked it | Fails | Stops for this member | "Couldn't load your Google Calendar. Chapter events are still here." |
| 403 for a calendar they can only read | Can't write there | | Skips it, says nothing | Skips it |
| 403 or 429, too fast | Slow down | Failed. Not tried again | Tried again later | The same words, until they reload |
| 404 or 410 | The event or the calendar is gone | Fails | Adds it again | The same words |
| 409 | That ID is taken, often by a copy they deleted | | Replaces it, which brings it back | The event is back in their calendar |
| 5xx, or no answer | Google's own trouble | Failed | Tried again later | The same words, until they reload |

**Example answers** are in `examples/calendar/`: the errors are the same as for the chapter's calendars.

**About "What a person notices":** read from the code of HQ's screens, not seen running.

**How long HQ waits:** 5 seconds for everything a page needs, and 30 for everything one copy needs.

## When an answer is lost

Reading: ask again. Adding, changing and removing: do it again, because we choose the ID. The member isn't told twice, since Google doesn't tell them at all.

## Limits

The same as in `chapter-calendars.md`: 600 requests a minute for each person, and 10,000 for the project [M3]. A page costs one request for the list and one for each calendar they show, and one more when the token is old.

## What a mock has to be able to do

- One bad calendar among good ones: 403, 404 and slow
- `freeBusyReader`, a second page of calendars, an empty page of events that isn't the last
- The chosen calendar deleted; a copy deleted by the member
- Access ended by the person, by age, and a permission missing

## Sources

Read on 2026-12-23.

| | Page | Updated |
|---|---|---|
| M1 | Calendar API's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest), revision 20261216 | 2026-12-16 |
| M2 | [Handle API errors](https://developers.google.com/workspace/calendar/api/guides/errors) | 2026-11-24 |
| M3 | [Calendar quotas](https://developers.google.com/workspace/calendar/api/guides/quotas) | 2026-12-12 |
