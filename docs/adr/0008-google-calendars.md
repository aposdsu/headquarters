# Google calendars: HQ keeps the master copy and reads Google's answers when needed

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review, updated with the client's answers to questions 18 and 19 on 2026-12-03, and with the client's calendar decisions (questions 26 to 34) on 2026-12-04
- **Date:** 2026-12-02, updated 2026-12-03, 2026-12-04 and 2026-12-09 (who can see a calendar, and subscribed calendars)

## In plain English

Each requirement's calendar, and any other calendar the chapter makes (a meetings calendar, say), is a real, public Google calendar that HQ keeps up to date. HQ holds the master record of every event and sends changes to Google on its own. When a member who has connected their Google Calendar signs up, HQ adds a copy of the event to the calendar they chose and keeps that copy in step. Members who haven't connected get no invitation: after signing up, they can add the event to their own calendar themselves. HQ never shows the same event twice: when an event is also in a member's Google Calendar, HQ shows its own entry, marked as being there.

For members, HQ is the source of truth: signing up or cancelling in HQ is their answer, and nothing they do in Google changes it. Guests never use HQ. People who can edit the event's calendar add them in HQ, by email (Google sends the invitation) or by name only, and guests answer or cancel in Google. HQ reads guests' answers when someone opens the event, before sign-ups lock, and every morning, so the database isn't woken at all hours.

Each signed-up event reaches a member's own calendar one way only, so it shows once. Showing or hiding a calendar in HQ changes only HQ's own views. The private calendar feed is parked.

## Context

- Google's change notifications only say that something changed, not what. They can be dropped, expire after 7 days by default, and have to be renewed. HQ would have to look up what changed each time, which means waking the database at whatever hour a guest answers (see "Keeping the database inside its free hours").
- An event can reach a member's own calendar three ways: a Google invitation, a private feed of their events, and subscribing to a whole requirement calendar in Google. A member who uses more than one sees the same event more than once.
- Calendar apps check a subscribed feed on their own schedule, often hours apart. Invitations update within minutes.
- Google has no "ask to join" for events. Its "Invite via link", which lets people add themselves as guests, works only from personal Google accounts, only on the organiser's main calendar, and expires after 90 days, so it can't be used with HQ's calendars. A public calendar's event link ("Publish event") shows anyone the event's details and lets them save it, without adding them as guests.
- The client's answers (2026-12-03): HQ is the source of truth for members (question 19); guests never use HQ, every calendar is public, and organisers add guests in HQ by email or by name (question 19); guests count toward attendance limits (question 10); the private feed is parked (question 18).
- Calendar limits: creating more than 60 calendars, or sharing more than 750 times, in a short period gets throttled. Nonprofits customers get stricter limits that Google doesn't publish.

## Decision

### Calendars and events

- Each main requirement has one secondary calendar owned by `calendar@app.aposdsu.org`. HQ creates it with the requirement and deletes it with the requirement, through the outbox.
- HQ's event record is the master copy. Every change is sent to Google through the outbox, using a Google event id made from HQ's id, so a retry never creates a second copy.
- A daily check compares HQ's events with Google's and puts Google back in line with HQ if they differ.
- **Other calendars** (client decision, 2026-12-04): a calendar doesn't have to be a requirement's. People with a new "Manage calendars" permission (the executive board group by default, as the client asked on 2026-12-04, granted as in `docs/adr/0010-permissions-with-defaults.md`) make others, such as a meetings calendar. Each is the same kind of public secondary calendar owned by `calendar@`. An event goes on its main requirement's calendar unless its organiser picks another calendar on the event form. Deleting a calendar says which events are on it and moves them back to their main requirement's calendar, or to a calendar the person deleting it picks for events with no requirement.
- **Who can see a calendar** (Kingsley, 2026-12-09): a calendar that isn't a requirement's can be seen by everyone in the chapter (to start) or by any mix of groups, account types, positions and single members, such as an Exec calendar for the executive board, or a Potential New Member calendar for Potential New Members and their educators. People with "Manage calendars" always see every calendar. A member sees an event only if they can see its calendar, and the event's own "Who can see it" narrows that further. An event on a calendar that isn't a requirement's doesn't need a requirement.
- **A calendar for some people is private in Google.** HQ creates it without public access, so it has no public link or iCal address, and its events have no public link. People with "Share calendars" can still share it by email, which is their choice. A calendar that changes between everyone and some people has its public access turned on or off in Google through the outbox. Members' own copies of events they signed up for are theirs and stay.
- **An event that leaves a calendar for some people stays off public Google calendars,** whether the calendar was deleted or the event was moved, on every date of a repeating event. HQ keeps its Google copy on a private calendar of its own, so guests keep their invitation and answer, and it has no public link. Moving it to another calendar for some people puts it on that one. It stays off until someone who can edit it sets Who can see it to "Everyone in the chapter" themselves. The form asks first, then the event goes on the chapter's public Google calendar like any event everyone can see. Nothing else puts it back: not opening its calendar, not a change HQ makes. Whether an event on a calendar for everyone, with its own narrower Who can see it, stays off the public calendar too isn't decided; the form says what people outside the chapter can see.
- **Order in Google.** HQ writes an event to a private calendar only once Google says it's private. Before a calendar opens to everyone, HQ asks Google what's on it and takes off every copy that doesn't belong on a public one. It waits while any write to that calendar may still be on its way. While one can't be taken off or brought up to date, the calendar stays private, and its page in HQ says why. A copy counts as up to date once Google has accepted what HQ sent, even if Google tidies the description. Guests hear of each change once, also when the event changes calendars. An event that moves to a limited calendar always leaves the public one: when Google won't move it, HQ takes it off and writes it to its own calendar, which invites its guests again, and their answers are the last ones HQ read. Events that were on the calendar all along, past ones included, become public with it. The form says so first, with how many of them only some people can see in HQ and how many stay hidden. HQ counts them again as it saves, and asks again if anything changed.
- **Subscribed calendars** (Kingsley, 2026-12-09): Google calendars from outside HQ, such as another chapter's, read-only in HQ. How HQ reads them is in `docs/adr/0016-reading-calendars-shared-with-the-chapter.md`.
- **Colors** (client decision, 2026-12-04): every calendar has one of eight colors, kept in HQ's calendar record. A requirement's calendar uses the requirement's color, set with the requirement; another calendar's is set by people with "Manage calendars". The color is HQ's own and isn't sent to Google, because Google lets each person choose their own color for a calendar they see.

### Members' signed-up events in their own Google Calendar (client decision, 2026-12-04)

- A member who connects their Google Calendar has "Add events I sign up for to Google Calendar", on by default once they connect, and picks which of their own calendars the events go to.
- Signing up adds a copy of the event to that calendar through the outbox, under a Google event id made from HQ's event id and the member's id, so a retry never adds a second copy. The copy has the title, time and place, and its description says to cancel in HQ, with a link. It has no guests and no Yes or No buttons.
- HQ keeps one record per copy (event, member, Google calendar, Google event id). Changing the event updates every copy, and cancelling the sign-up or the event deletes the copy, in batches through the outbox.
- Connecting, or turning the setting back on, offers to add the member's signed-up events for this term in one go.
- If the member's access ends (revoked, expired, or the calendar deleted), HQ stops updating their copies and their Google Calendar settings say so. Disconnecting leaves the copies HQ already added.
- The permission this needs is in "How HQ signs in to Google" (`calendar.events.owned`). Google reviews it in a second review, after calendar reading's (client decision, 2026-12-04, question 31). Adding has its own feature switch, `calendar-adding`, switched on once Google approves. Until then every signed-up member gets "Add to calendar", whether or not they've connected.
- **Members who haven't connected** (client decision, 2026-12-04, question 32): HQ sends them no Google Calendar invitation and adds nothing on its own. After signing up, the event page offers "Add to calendar", which they choose themselves:
  - "Google Calendar" opens Google's own new-event page with the event filled in (a `calendar.google.com/calendar/render?action=TEMPLATE` link), so HQ needs no permission for it.
  - "Apple, Outlook or another app" downloads a one-event `.ics` file with the same iCalendar UID as the chapter's Google event.
  - Both carry HQ's event link in the description, saying to cancel in HQ. The copy is the member's own: HQ can't change or remove it, so a moved or cancelled event reaches them through HQ's notifications, which already go to everyone signed up.
- HQ is the source of truth for members. HQ sends members no invitations, so there are no answers to read, and nothing done in Google, such as deleting a copy, changes a sign-up.
- **One entry per event in HQ's views** (client decision, 2026-12-04): when a member's own Google events include a copy of a chapter event, HQ leaves the copy out and shows the chapter event, marked as in their Google Calendar, and as signed up if they are. A copy is one HQ added (found by its stored Google event id), one saved from the public calendar, a subscribed calendar or the `.ics` file (found by the chapter event's iCalendar UID), or one added through the Google link (found by HQ's event link in its description). A copy never counts as a clash with its own event, and its time still counts as busy for the heat map.

### Public calendars

- Every requirement calendar is public in Google, and so is every other calendar everyone in the chapter can see. A calendar only some people can see is private (see Other calendars above). An event's public link is how people outside the chapter see it and save it to their own calendar. Viewing or saving doesn't put anyone on the guest list.
- Every event on a public calendar shows its title and details to anyone (the client's answer, 2026-12-03: nothing needs hiding). Who can see an event inside HQ is separate.
- Calendars can still be shared with specific people by email.

### Guests

- Anyone who can edit the event (calendar access, 2026-12-17) adds guests in HQ, in two ways:
  - **By email.** HQ adds them to the Google event and Google sends the invitation. They answer, change their answer or cancel in Google.
  - **By name only.** An entry on the event's list with no invitation, for someone without an email.
- Guests count toward the attendance limit, except an invited guest who has answered "No". When an event is full, HQ doesn't let anyone add more guests.
- "Guests can invite others" is off on every Google event, so the guest list only changes through HQ or a guest's own answer.
- "Guests can see the guest list" is off too: a guest sees the event and their own answer, not other guests' names or addresses. Organisers see the list in HQ.
- Anyone who can edit the event can remove a guest or change their answer from HQ, which changes the Google event.
- Guests never earn credit, and there's no guest form or "ask to join" in HQ.

### Guests' answers from Google

- HQ reads each event's guest answers from Google at these times:
  - when anyone opens the event in HQ;
  - before its sign-ups lock;
  - before closing;
  - in the daily sweep, for events in the next two weeks.
- Guests' answers show on the event's list, marked as guests.

### One route per member into their own calendar

- Signed-up events reach a member's own calendar only as a copy HQ adds, for members who connect and leave adding on, or as a copy they add themselves with "Add to calendar". HQ never sends a member an invitation (client decision, 2026-12-04, question 32).
- Nobody follows or unfollows a calendar in HQ (client decision, 2026-12-04). Members show or hide calendars, which changes only HQ's own views and adds nothing to Google.
- HQ's share screen says that subscribing to a whole calendar in Google shows every event in it, including ones HQ already adds for the member, and offers to turn adding off.
- The private calendar feed is parked (question 18). If it's ever built, each member gets either the feed or the copies, never both, and it's served from R2 without the database.

### Members' own calendars (behind the feature switch)

- Permissions as in "How HQ signs in to Google": the list of their calendars and their events, read; and, once adding events is switched on, adding events to calendars they own.
- HQ fetches a member's own events from Google when they look, and doesn't store them.
- For the heat map, HQ keeps only start and end times of busy blocks from the calendars each member chose to show, for the next 8 weeks. It refreshes them when the member uses HQ and in the daily sweep. Officers see counts only, as the client decided.
- Disconnecting deletes those times and revokes HQ's access with Google.

### Limits

- Calendar changes go out in batches with retries and backoff.
- Sending invitations to guests is tested in milestone 1, because the Nonprofits limits are unpublished.

## Consequences

- A guest's answer can take up to a day to show in places that list many events at once, such as the month view's counts. It's current whenever someone opens the event itself.
- No webhook endpoint for Google and no channel renewals to maintain.
- No public guest pages in HQ, so nothing public in HQ wakes the database.
- The brief's capabilities table changes: no Google change notifications and no feed files.
- Changing an event means one Google call per connected member signed up for it, sent in batches. A copy can lag behind for a member whose access has ended, which their settings page shows.
- Members get no invitation emails and no Yes or No buttons that look like they matter.
- A member who hasn't connected has only the copy they added themselves, which doesn't follow changes. HQ's notifications tell them when an event moves or is cancelled.
- Showing a member's own events means checking each against HQ's events first, so nothing shows twice.

## Alternatives considered

- **Google's change notifications.** Near-instant answers, but every answer wakes the database, channels need renewing, and notifications can be lost, so a daily check is needed anyway.
- **A private feed for every member alongside invitations.** Slower to update, and it shows each event twice for members who also get invitations. Parked by the client.
- **A public "join this event" page in HQ for guests.** Lets guests add themselves, but the client wants guests never to use HQ.
- **Google's "Invite via link".** Doesn't work with a Workspace account's secondary calendars.
- **Invitations for every member (the 2026-12-03 decision).** Google keeps them up to date by itself, but they always land in the member's main calendar, so members can't choose, and they carry Yes or No buttons that never change a sign-up. Replaced for connected members by the client, 2026-12-04.
- **Emailed invitations for members who don't connect** (recommended in question 32). Every member's calendar would stay up to date without connecting anything, but the client wants no Google invitation sent to a member who hasn't connected. Declined by the client, 2026-12-04.

## Sources

- [Calendar push notifications](https://developers.google.com/workspace/calendar/api/guides/push), [events.watch](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch), [incremental sync](https://developers.google.com/workspace/calendar/api/guides/sync)
- [Calendar use limits](https://knowledge.workspace.google.com/admin/calendar/avoid-calendar-use-limits), [Calendar sharing](https://developers.google.com/workspace/calendar/api/concepts/sharing)
- [Google Calendar Help: share events (Invite via link)](https://support.google.com/calendar/answer/13839531?hl=en&co=GENIE.Platform%3DDesktop), [public calendars and event privacy](https://support.google.com/calendar/answer/37083?hl=en), [public event links](https://support.google.com/calendar/answer/41207?hl=en)
- [Calendar API events: guest permissions](https://developers.google.com/workspace/calendar/api/v3/reference/events)
