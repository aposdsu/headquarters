# Google calendars: HQ keeps the master copy and reads Google's answers when needed

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review, updated with the client's answers to questions 18 and 19 on 2026-12-03
- **Date:** 2026-12-02, updated 2026-12-03

## In plain English

Each requirement's calendar is a real, public Google calendar that HQ keeps up to date. HQ holds the master record of every event and sends changes to Google on its own. When a member signs up, Google sends them an invitation, which is how the event gets into their own calendar.

For members, HQ is the source of truth: signing up or cancelling in HQ is their answer, and answering "No" in Google changes nothing. Guests never use HQ. Organisers add them in HQ, by email (Google sends the invitation) or by name only, and guests answer or cancel in Google. HQ reads guests' answers when someone opens the event, before sign-ups lock, and every morning, so the database isn't woken at all hours.

Each signed-up event reaches a member's own calendar by invitation only, so it shows once. The private calendar feed is parked.

## Context

- Google's change notifications only say that something changed, not what. They can be dropped, expire after 7 days by default, and have to be renewed. HQ would have to look up what changed each time, which means waking the database at whatever hour a guest answers (see "Keeping the database inside its free hours").
- An event can reach a member's own calendar three ways: a Google invitation, a private feed of their events, and subscribing to a whole requirement calendar in Google. A member who uses more than one sees the same event more than once.
- Calendar apps check a subscribed feed on their own schedule, often hours apart. Invitations update within minutes.
- Google has no "ask to join" for events. Its "Invite via link", which lets people add themselves as guests, works only from personal Google accounts, only on the organiser's main calendar, and expires after 90 days, so it can't be used with HQ's calendars. A public calendar's event link ("Publish event") shows anyone the event's details and lets them save it, without adding them as guests.
- Each Google event can be set to private, which hides its details even on a public calendar.
- The client's answers (2026-12-03): HQ is the source of truth for members (question 19); guests never use HQ, every calendar is public, and organisers add guests in HQ by email or by name (question 19); guests count toward attendance limits (question 10); the private feed is parked (question 18).
- Calendar limits: creating more than 60 calendars, or sharing more than 750 times, in a short period gets throttled. Nonprofits customers get stricter limits that Google doesn't publish.

## Decision

### Calendars and events

- Each main requirement has one secondary calendar owned by `calendar@hq.aposdsu.org`. HQ creates it with the requirement and deletes it with the requirement, through the outbox.
- HQ's event record is the master copy. Every change is sent to Google through the outbox, using a Google event id made from HQ's id, so a retry never creates a second copy.
- A daily check compares HQ's events with Google's and puts Google back in line with HQ if they differ.

### Invitations

- Signing up adds the member as a guest on the Google event, and Google sends the invitation. Cancelling in HQ removes them.
- Each member has a "Send me Google invitations" setting, on by default. Turning it off removes them from the Google copies of their upcoming events.
- HQ is the source of truth for members. HQ doesn't read members' answers from Google, and a "No" in Google never changes a sign-up. The invitation's description says to cancel in HQ, with a link to the event.

### Public calendars and private events

- Every requirement calendar is public in Google. An event's public link is how people outside the chapter see it and save it to their own calendar. Viewing or saving doesn't put anyone on the guest list.
- An event limited to members is set to private in Google, so the public calendar hides its details.
- Calendars can still be shared with specific people by email.

### Guests

- An organiser or event chair adds guests in HQ, in two ways:
  - **By email.** HQ adds them to the Google event and Google sends the invitation. They answer, change their answer or cancel in Google.
  - **By name only.** An entry on the event's list with no invitation, for someone without an email.
- Guests count toward the attendance limit, except an invited guest who has answered "No". When an event is full, HQ doesn't let organisers add more guests.
- "Guests can invite others" is off on every Google event, so the guest list only changes through HQ or a guest's own answer.
- Organisers and event chairs can remove a guest or change their answer from HQ, which changes the Google event.
- Guests never earn credit, and there's no guest form or "ask to join" in HQ.

### Guests' answers from Google

- HQ reads each event's guest answers from Google at these times:
  - when anyone opens the event in HQ;
  - before its sign-ups lock;
  - before closing;
  - in the daily sweep, for events in the next two weeks.
- Guests' answers show on the event's list, marked as guests.

### One route per member into their own calendar

- Signed-up events reach a member's calendar by invitation, or not at all if they turn invitations off.
- Following a calendar in HQ filters HQ's own month view. It doesn't add anything to Google.
- HQ's share screen says that subscribing to a whole calendar in Google shows every event in it, including ones already arriving as invitations, and offers to turn invitations off.
- The private calendar feed is parked (question 18). If it's ever built, each member gets either the feed or invitations, never both, and it's served from R2 without the database.

### Members' own calendars (behind the feature switch)

- Permissions as in "How HQ signs in to Google": the list of their calendars and their events, read-only.
- HQ fetches a member's own events from Google when they look, and doesn't store them.
- For the heat map, HQ keeps only start and end times of busy blocks from the calendars each member chose to show, for the next 8 weeks. It refreshes them when the member uses HQ and in the daily sweep. Officers see counts only, as the client decided.
- Disconnecting deletes those times and revokes HQ's access with Google.

### Limits

- Calendar changes go out in batches with retries and backoff.
- Sending invitations is tested in milestone 1, because the Nonprofits limits are unpublished.

## Consequences

- A guest's answer can take up to a day to show in places that list many events at once, such as the month view's counts. It's current whenever someone opens the event itself.
- No webhook endpoint for Google and no channel renewals to maintain.
- No public guest pages in HQ, so nothing public in HQ wakes the database.
- The brief's capabilities table changes: no Google change notifications and no feed files.

## Alternatives considered

- **Google's change notifications.** Near-instant answers, but every answer wakes the database, channels need renewing, and notifications can be lost, so a daily check is needed anyway.
- **A private feed for every member alongside invitations.** Slower to update, and it shows each event twice for members who also get invitations. Parked by the client.
- **A public "join this event" page in HQ for guests.** Lets guests add themselves, but the client wants guests never to use HQ.
- **Google's "Invite via link".** Doesn't work with a Workspace account's secondary calendars.

## Sources

- [Calendar push notifications](https://developers.google.com/workspace/calendar/api/guides/push), [events.watch](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch), [incremental sync](https://developers.google.com/workspace/calendar/api/guides/sync)
- [Calendar use limits](https://knowledge.workspace.google.com/admin/calendar/avoid-calendar-use-limits), [Calendar sharing](https://developers.google.com/workspace/calendar/api/concepts/sharing)
- [Google Calendar Help: share events (Invite via link)](https://support.google.com/calendar/answer/13839531?hl=en&co=GENIE.Platform%3DDesktop), [public calendars and event privacy](https://support.google.com/calendar/answer/37083?hl=en), [public event links](https://support.google.com/calendar/answer/41207?hl=en)
- [Calendar API events: guest permissions](https://developers.google.com/workspace/calendar/api/v3/reference/events)
