# Google calendars: HQ keeps the master copy and reads Google's answers when needed

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review. Two parts depend on client answers in the Decisions needed issue: the private calendar feed, and whether a "No" in Google cancels a sign-up.
- **Date:** 2026-12-02

## In plain English

Each requirement's calendar is a real Google calendar that HQ keeps up to date. HQ holds the master record of every event and sends changes to Google on its own. When a member signs up, Google sends them an invitation, which is how the event gets into their own calendar.

HQ doesn't ask Google to report every change as it happens. It reads guests' and members' answers when someone opens the event, before sign-ups lock, and every morning. Anyone looking at an event sees up-to-date answers, and the database isn't woken at all hours.

Each signed-up event reaches a member's own calendar by one route only, so it shows once.

## Context

- Google's change notifications only say that something changed, not what. They can be dropped, expire after 7 days by default, and have to be renewed. HQ would have to look up what changed each time, which means waking the database at whatever hour a guest answers (see "Keeping the database inside its free hours").
- An event can reach a member's own calendar three ways: a Google invitation, a private feed of their events, and subscribing to a whole requirement calendar in Google. A member who uses more than one sees the same event more than once.
- Calendar apps check a subscribed feed on their own schedule, often hours apart. Invitations update within minutes.
- Google has no "ask to join" for events, and its own invite links expire after 90 days.
- Calendar limits: creating more than 60 calendars, or sharing more than 750 times, in a short period gets throttled. Nonprofits customers get stricter limits that Google doesn't publish.

## Decision

### Calendars and events

- Each main requirement has one secondary calendar owned by `calendar@hq.aposdsu.org`. HQ creates it with the requirement and deletes it with the requirement, through the outbox.
- HQ's event record is the master copy. Every change is sent to Google through the outbox, using a Google event id made from HQ's id, so a retry never creates a second copy.
- A daily check compares HQ's events with Google's and puts Google back in line with HQ if they differ.

### Invitations

- Signing up adds the member as a guest on the Google event, and Google sends the invitation. Cancelling removes them.
- Each member has a "Send me Google invitations" setting, on by default. Turning it off removes them from the Google copies of their upcoming events.

### Guests and sharing

- Guests are added to the Google event the same way. HQ handles the join settings itself (members only, open, ask to join), because Google can't.
- Sharing a calendar with someone's email gives them read access to that Google calendar. Making it public uses Google's public access, which gives the subscribe link.
- Sharing an event copies the link to its HQ page.

### Answers from Google

- HQ reads each event's guest answers from Google at these times:
  - when anyone opens the event in HQ;
  - before its sign-ups lock;
  - before closing;
  - in the daily sweep, for events in the next two weeks.
- Guests' answers show on the event's list, marked as guests.
- What a member's "No" does waits on the client's answer. If they choose "within minutes", this decision is revisited to add change notifications.

### One route per member into their own calendar

- Signed-up events reach a member's calendar by invitation, or not at all if they turn invitations off.
- Following a calendar in HQ filters HQ's own month view. It doesn't add anything to Google.
- HQ's share screen says that subscribing to a whole calendar in Google shows every event in it, including ones already arriving as invitations, and offers to turn invitations off.
- The private feed depends on the client's answer. If it's kept, each member gets either the feed or invitations, never both. The feed is a file in R2, updated through the outbox when their sign-ups change. HQ serves it from a private address with a long random token, without touching the database. Turning the feed off or resetting the link deletes the file.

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
- The brief's capabilities table changes: no Google change notifications.

## Alternatives considered

- **Google's change notifications.** Near-instant answers, but every answer wakes the database, channels need renewing, and notifications can be lost, so a daily check is needed anyway.
- **A private feed for every member alongside invitations.** Slower to update, and it shows each event twice for members who also get invitations. Left to the client.

## Sources

- [Calendar push notifications](https://developers.google.com/workspace/calendar/api/guides/push), [events.watch](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch), [incremental sync](https://developers.google.com/workspace/calendar/api/guides/sync)
- [Calendar use limits](https://knowledge.workspace.google.com/admin/calendar/avoid-calendar-use-limits), [Calendar sharing](https://developers.google.com/workspace/calendar/api/concepts/sharing)
- Google invite links and "ask to join": `docs/services.md`
