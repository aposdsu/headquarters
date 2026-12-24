# Google Calendar: the chapter's own calendars

What Google does with each request the app makes to keep the chapter's calendars, from Google's own pages. A mock and its tests should be built from this page.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. No calendar was touched.
- **Compared with:** Google's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest) of the API, `calendar:v3` revision 20261216. It lists requests, fields and permissions, not errors.
- **Where HQ does this:** `server/google/calendar-sync.ts` unless a line says otherwise, `server/google/calendar-share.ts`, `server/guest-answers.ts` and `server/calendar-sharing.ts`.
- **How to read it:** a fact ends with its source, such as [C1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Not here:** members' own calendars and calendars the chapter only reads. They use other permissions.
- **The access token:** HQ asks for a new one before every call, with `POST https://oauth2.googleapis.com/token`. When Google answers 400 `invalid_grant`, the account has to be connected again and the work waits [C11].

## The short version

1. **An event can be made safely twice; a calendar can't.** We choose each event's ID, and Google says that's what stops doubles [C3]. A calendar has no such ID, so a lost answer can leave a second one.
2. **"Tell no one" doesn't promise silence.** Google says some emails may still go out for the older version of that setting [C4], and warns that sending no notice when an event is made can make guests lose it [C1].
3. **Our account probably has a stricter, secret limit on invitations.** Google names customers of Google for Nonprofits among those, and doesn't publish the numbers [C8].
4. **A 404 doesn't mean "deleted".** It also means "you can't see this calendar", and Google's advice is to try again [C2]. **HQ** makes a calendar again only when Google says it was deleted (410), or hasn't found it for three days while it still finds another of ours.
5. **Moving an event needs a wider permission** than making or changing one [C1], and HQ doesn't ask for it. See "Moving an event" below.

## The workflow, in order

1. **Make a calendar,** then let everyone read it if it's for the whole chapter, then write its events.
2. **Write an event:** look at Google's copy, move it if it's on the wrong calendar, look again, replace it (or make it if it isn't there). Guests are told once, by the write that carries the change.
3. **Cancel an event:** delete it, and Google tells its guests.
4. **Read guests' answers:** look at the event. Google sends us nothing by itself.
5. **Every day:** compare each calendar with the app, and put right what differs.

## Requests

All addresses start with `https://www.googleapis.com/calendar/v3`. "Permission" lists every one that would do [C1]. **HQ** asks for `calendar.app.created`, `calendar.acls` and `calendar.events.readonly` (`server/google/connect.ts`).

| Call | Address | Permission | We send | Where |
|---|---|---|---|---|
| Make a calendar | `POST /calendars` | `calendar`, `calendar.app.created`, `calendar.calendars` | `summary`, `timeZone` | `createCalendar` |
| Read, rename, delete one | `GET`, `PATCH`, `DELETE /calendars/{id}` | the same (reading also takes read-only ones) | `summary` to rename | `checkGoogleCalendars` (daily), `renameCalendar`, `deleteCalendar` |
| Let everyone read it | `POST /calendars/{id}/acl` | `calendar`, `calendar.acls` | `role: reader`, `scope: {type: default}` | `matchSharing` |
| Share with one person | `POST /calendars/{id}/acl?sendNotifications=true` | the same | `role: reader`, `scope: {type: user, value: <email>}` | `calendar-share.ts` |
| Stop sharing | `DELETE /calendars/{id}/acl/{rule}` | the same | Rule `default`, or `user:<email>` | `matchSharing`, `calendar-share.ts` |
| See who can read it | `GET /calendars/{id}/acl` | the same, or `calendar.acls.readonly` | `maxResults=250`, the most allowed | `isPublicInGoogle`, `server/calendar-sharing.ts` |
| Make an event | `POST /calendars/{id}/events` | `calendar`, `calendar.app.created`, `calendar.events`, `calendar.events.owned` | The whole event with our ID and its guests; `sendUpdates` | `writeEvent` |
| Replace an event | `PUT .../events/{event}` | the same | The whole event; `If-Match` with the version we read; `sendUpdates` | `replaceCopy` |
| Change one field | `PATCH .../events/{event}` | the same | `guestsCanSeeOtherGuests: false`; `sendUpdates=none` | `hideGuestList` |
| Read one, or all | `GET .../events/{event}`, `GET .../events` | the same, or a read-only one | `maxResults=2500`, the most allowed; `timeMin` | `readCopy`, `listGoogleEvents` |
| **Move an event** | `POST .../events/{event}/move` | `calendar`, `calendar.events`, `calendar.events.owned`. **Not `calendar.app.created`** | `destination`; `sendUpdates=none` | `moveCopy` |
| Delete an event | `DELETE .../events/{event}` | as for making one | `sendUpdates` `all` or `none`. The daily check sends neither, so Google's own `externalOnly` applies | `remove` |

**What comes back** [C1]: making, changing and moving answer with the whole calendar, rule or event. Deleting answers with an empty body. Lists have `items` and, when there's more, `nextPageToken`. **A page can hold fewer events than there are, or none, and still have more after it.** Google's reference shows the shapes but no filled-in example.

## What to know about each

**Moving an event**
- None of the three permissions HQ asks for is on Google's list for this call [C1], so HQ can't count on it working.
- When Google refuses, an event leaving a calendar anyone can read for a private one is deleted there and written to its own calendar, and its guests get a new invitation. Any other move waits, and the event stays where it is.

**Events**
- An ID may use only the letters a to v and digits, 5 to 1,024 characters, once per calendar [C1]. **HQ** uses our own ID without its hyphens, which fits.
- Google's pages disagree about doubles. One says an ID stops a second copy, and that making one only succeeds if the ID is free [C3, C5]. The field's own description says a clash isn't always noticed at the moment it's made [C1]. **So read the event back by its ID to be sure.** HQ looks before it writes.
- `PUT` replaces the whole event, so guests left out are removed [C1, C6]. `If-Match` makes Google refuse with a 412 if someone changed it since we read it. That doesn't work for making one [C5].
- A deleted event stays readable by its ID, with `status: cancelled`. Lists leave it out unless asked [C1].
- After a move, the old calendar keeps a cancelled event with that ID [C1].

**Guests**
- A guest's event is a copy. Changes by the organizer reach it. The only thing that comes back from a guest is their answer [C7].
- `needsAction` is what Google recommends for someone new. If we send `accepted`, `declined` or `tentative`, some guests' answers may be reset, and they won't see the event until they answer the email [C1].
- With more than 200 guests, answers don't reach the other guests' copies [C1, C7].
- The invitation comes from the organizer's address. Whether it lands in the guest's calendar by itself depends on their own settings: always, only from people they know, or only after they answer [C7].

**Sharing**
- Sharing with one person emails them unless we say not to: `sendNotifications` is on by default [C1].
- It no longer puts the calendar in their list by itself [C9].
- A Workspace admin can limit what people outside see, whatever we set [C9].
- At most 6,000 rules for each calendar [C9].

## Who gets an email

`sendUpdates` is `all`, `externalOnly` (only guests who don't use Google Calendar) or `none`. The default is `externalOnly` [C1].

| We do | We send | Google says |
|---|---|---|
| New event, or a change guests haven't heard of | `all` | Every guest is told |
| A write that changes nothing for guests | `none` | None are sent |
| Move | `none`, then the next write tells them | The same |
| Cancel | `all` | Every guest is told |
| Take a copy off the wrong calendar | `none` | The same |
| The daily check removes an event HQ doesn't know | Nothing, so `externalOnly` | Only guests who don't use Google Calendar are told |

- For **making** an event, Google warns that `none` can have "significant adverse effects", such as the event not reaching other calendar apps or being lost for some guests [C1].
- The older setting, `sendNotifications=false`, comes with a note that some emails may still be sent [C4]. The newer one has no such note, and no promise either.

**Unknown**
- Whether the same `PUT` sent twice with `all` emails guests twice.
- Whether deleting a whole calendar tells the guests of the events on it. HQ moves the events first.
- Whether a guest sees a move at all, and whether their answer always survives it.
- *Find out all three:* one test calendar, two guests who are our own test accounts, one of them not on Google.

## Errors

The body has `error.code`, `error.message`, `error.errors[0].reason`. Google shows a full example of every one [C2].

| Status, reason | Meaning | What Google says to do | What HQ does | What a person notices |
|---|---|---|---|---|
| 400, such as `timeRangeEmpty` | Something in the request is wrong | Don't repeat it | Fails, and is tried again like any failure, then once a day. Only a move and "stop sharing" take it as lasting | The change is in the app and never reaches Google |
| 401 `authError` | The token is invalid | Get a new one, or connect again | Fails and is tried again later | Changes reach Google late |
| 403 `userRateLimitExceeded`, 403 or 429 `rateLimitExceeded` | Too fast, for the account or **for one calendar** | Wait longer each time | Again after 1, 2, 4 and 8 seconds | A short delay |
| 403 `quotaExceeded` | One of Calendar's use limits. Lasts hours, or longer | See the limits page | Not repeated at once. The job tries again later | **Guests get no invitation, for hours or longer** |
| 403 `forbiddenForNonOrganizer` | Changing a shared field on a copy that isn't the organizer's | Only change the organizer's | The same as for 400 | As for 400 |
| 403 `insufficientPermissions` | A permission is missing. **HQ's guess at Google's answer:** it isn't on Google's list | | The work waits without using up a try | Admins: the Google connection page asks them to connect the account again |
| 404 `notFound` | Never existed, **or we can't see that calendar** | **Try again, waiting longer** | An event: taken as gone, and made again. A calendar: nothing at first. After three days of daily checks, and only if another of our calendars is found, it's made again | For a calendar, the members who manage calendars are told. Whoever added the old one has to add the new one |
| 409 `duplicate` | That ID is taken | Use a new ID, or replace it | Replaces it | Nothing |
| 410 `deleted` | Already deleted | Nothing to do | An event: nothing to do. A calendar: made again at once | As for 404 |
| 410 `fullSyncRequired`, `updatedMinTooLongAgo` | Our place in the list is too old | Read everything again | Doesn't come up: we don't use those for our own calendars | Nothing |
| 412 `conditionNotMet` | It changed since we read it | Read it again and repeat the change | Does that, up to five times | Nothing |
| 500 `backendError` | Google's own trouble | Wait longer each time | Again after 1, 2, 4 and 8 seconds. Making a calendar is asked only once, because each try could leave another | A short delay. While guests' answers can't be read: "Couldn't check Google for guests' answers" |

**Example answers** are in `server/mocks/answers/calendar/`, one file for each case, and `examples/README.md` says which are the service's own. 

**About "What a person notices":** read from the code of HQ's screens, not seen running.

A calendar that isn't made or opened yet says so on its settings page, such as "HQ hasn't made this calendar in Google yet, so nobody sees it there."

**Unknown:** whether a missing permission really answers with that 403. *Find out:* ask for something a test account didn't allow, and keep the answer.

**How long HQ waits:** 10 seconds for each answer. On an event's page it asks for guests' answers once and waits 3 seconds, and for the list of people a calendar is shared with once and 5 seconds. After no answer it doesn't ask again at once, as it does after a 5xx: the job runs again later.

## When an answer is lost

| Call | Is repeating it safe? |
|---|---|
| Make an event | Yes, with our own ID: Google gives this as the reason to choose one [C3]. Read it back first |
| Replace or change an event | The result is the same. Whether guests are emailed twice is unknown |
| Delete | Yes. The second time answers 410 [C2] |
| Move | Look first where it is. HQ does |
| Share, stop sharing | The result should be the same. Whether the person gets a second email is unknown |
| **Make a calendar** | **No.** There's no ID to choose, so each try can leave another one |

**HQ** notes each event write before it goes out, and for ten minutes treats one without an answer as possibly still on its way. Ten minutes is our choice. Google gives no time.

## Limits

| Limit | Amount | Lasts |
|---|---|---|
| Speed, per account | 600 requests a minute, counted over a sliding minute [C10] | The next minute |
| Speed, whole project | 10,000 a minute [C10] | The same |
| Many writes to one calendar quickly | Can be refused at any time. No number given [C10] | Not said |
| Invitations to people outside | 10,000 in a short time | Possibly a month |
| New calendars | 60 in a short time | Hours |
| Shares | 750 in a short time | Hours |
| Events made | 100,000 in a short time | Possibly months |

Writing one event takes HQ about three requests, so a hundred at once would use half a minute's worth.

The last four are for paid accounts [C8]. **Accounts with stricter limits include "Customers of Google for Nonprofits",** and Google keeps those numbers to itself. Its advice if we hit one: invite fewer people, or try later [C8].

What that means for us: the first weeks after launch, when many events with guests are written at once, are when we'd meet a limit we can't look up. *Find out:* ask Google Workspace support, or watch for the first `quotaExceeded`.

## What a mock has to be able to do

- Everything in the error table, `quotaExceeded` and too many writes to one calendar included
- 404 for a calendar we can't see, next to 404 for one that's gone
- A 200 whose answer never arrives, for making a calendar, sharing and moving
- An ID clash that isn't noticed when the event is made
- A page with no events that still has a next page
- The cancelled event a move leaves behind
- Who was emailed, and why, for every `sendUpdates`
- Whether a guest's answer was reset

## To find out once, with one test calendar and our own test accounts

The answer to a call without permission; a repeated `PUT` with `all`; a move with a guest who has answered; deleting a calendar that has guests; the name Google gives a sharing rule (the reference doesn't say; HQ takes `default` and `user:<email>`); a second share with the same person. Keep each answer beside this page with the addresses replaced.

## Sources

Read on 2026-12-23. "Updated" is the date on the page.

| | Page | Updated |
|---|---|---|
| C1 | Calendar API's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest), revision 20261216 | 2026-12-16 |
| C2 | [Handle API errors](https://developers.google.com/workspace/calendar/api/guides/errors) | 2026-11-24 |
| C3 | [Create events](https://developers.google.com/workspace/calendar/api/guides/create-events), "Event ID" and "Attendees" | 2026-12-04 |
| C4 | [Events: move](https://developers.google.com/workspace/calendar/api/v3/reference/events/move). The same note is on [delete](https://developers.google.com/workspace/calendar/api/v3/reference/events/delete), and in C1 for insert, update and patch | 2026-12-04 |
| C5 | [Get specific versions of resources](https://developers.google.com/workspace/calendar/api/guides/version-resources) | 2026-11-07 |
| C6 | [Events: update](https://developers.google.com/workspace/calendar/api/v3/reference/events/update) | 2026-12-04 |
| C7 | [Invite users to an event](https://developers.google.com/workspace/calendar/api/concepts/inviting-attendees-to-events) | 2026-09-03 |
| C8 | Google Workspace: [Avoid Calendar use limits](https://knowledge.workspace.google.com/admin/calendar/avoid-calendar-use-limits) | 2026-12-17 |
| C9 | [Calendar sharing](https://developers.google.com/workspace/calendar/api/concepts/sharing) | 2026-09-03 |
| C11 | Google Identity: [OAuth 2.0 for web server apps](https://developers.google.com/identity/protocols/oauth2/web-server) | 2026-12-10 |
| C10 | [Calendar quotas](https://developers.google.com/workspace/calendar/api/guides/quotas) | 2026-12-12 |

Google's developer pages are under CC BY 4.0 and their code samples under Apache 2.0, so the examples can be kept with a credit.
