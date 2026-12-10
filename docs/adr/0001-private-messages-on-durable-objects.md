# Private messages on Cloudflare Durable Objects

- **Status:** Proposed. Planned in December 2026 and built behind a feature switch. A stretch goal for milestone 4: built in late December only if the launch work is on schedule, and switched off at launch. Otherwise built in Spring 2027.
- **Decided by:** tech lead, with the client's answers on who can message whom, who can read messages, and how long they're kept (see "Client decisions").
- **Date:** 2026-12-02

## In plain English

Members will be able to send each other private messages inside HQ. Messages arrive instantly when the other person has HQ open, and as a push notification when they don't. It runs on Cloudflare's free plan, so it costs $0. At our size we expect to use under a tenth of the free daily allowance.

Messages are kept in Cloudflare, separate from HQ's main database, so the main database's 1 GB free limit stays for chapter records. HQ still decides who may message whom, using the same permission check as everything else.

Any two members can message each other, and members can make small groups of up to 20. Only the people in a conversation can read it. If someone reports a message, that message and the 10 before it go to the exec board and the admins. Messages are deleted after 12 months, and a deleted account's messages are deleted straight away.

## Context

- The brief puts private messages in Spring, behind a feature switch, on Cloudflare Durable Objects, with a stretch goal of building them in milestone 4. The client chose Durable Objects after comparing Ably, Pusher and Vercel WebSockets (see `docs/services.md`).
- HQ runs on Vercel Hobby. Vercel functions stop after at most 300 seconds, so they can't hold a live connection open all day. A separate always-on service has to do that part.
- HQ's database is Neon Free: 1 GB for everything, and 100 compute-hours a month. Chat traffic through Neon would keep it awake more and use up both.
- About 150 members. Most will message one-to-one or in small groups.
- Cloudflare Workers Free, checked 2026-12-02:
  - Only SQLite-backed Durable Objects are available on the free plan.
  - Each day: 100,000 requests, 13,000 GB-s of run time, 5 million rows read and 100,000 rows written. 5 GB stored in total.
  - Over any daily limit, further operations of that type fail with an error until 00:00 UTC (4 pm or 5 pm Pacific).
  - Opening a WebSocket counts as one request. Messages sent out to browsers are free. Messages coming in count 20 to 1.
  - With the WebSocket Hibernation API, no run time is charged while connections sit idle. Timers (`setTimeout`, `setInterval`) and alarms keep an object awake, so we don't use them for heartbeats.
  - Each SQLite-backed object can be restored to any point in the last 30 days.

## Decision

### Shape

- **One Worker, `app-messages`,** in this repo under `workers/messages/`, deployed with Wrangler from GitHub Actions. Its code is TypeScript, like the rest of HQ.
- **One Durable Object per conversation** (`Conversation`). It holds that conversation's members and its messages in its own SQLite database. Each object handles one request at a time, so message order is exact and nothing is lost between two people sending at once.
- **One Durable Object per member** (`Inbox`). It holds that member's list of conversations, the last message in each, and unread counts. It also holds the member's open connections: each HQ tab keeps one WebSocket to its member's inbox, using the Hibernation API.
- **Sending a message:** the browser sends it to its `Conversation` with a message id it made itself. The conversation saves it (a repeated id is ignored, so a retry never doubles a message), then tells each participant's `Inbox`. Each inbox updates its unread count and passes the message to that member's open tabs.
- **When the person isn't online:** their `Inbox` asks HQ to notify them. HQ's notification system then decides between in-app, push and email from the member's notification settings, like every other notification. Several messages in one conversation within a few minutes make one notification, not one each.

### Who may message whom

- HQ stays the only place that checks permissions. A member starts a conversation in HQ; HQ runs its permission check, then creates the `Conversation` with its participant list. HQ's database keeps a small record of each conversation and who is in it, never the messages.
- A browser connects with a short-lived token from HQ (5 minutes, signed by HQ, checked by the Worker). The token names the member and nothing else.
- A `Conversation` accepts messages only from its participants. When someone leaves the chapter, loses the permission, or their account is deleted, HQ tells the Worker, which removes them from their conversations and closes their connections.
- Calls between HQ and the Worker are signed with a secret only those two hold.

### Staying inside the free plan

Rough daily use for a busy day: 100 members opening HQ 10 times each, and 1,000 messages sent in conversations of about 2.5 people.

| What | Per day | Free limit | Share |
|---|---|---|---|
| Connections opened | about 1,000 requests | | |
| Messages sent, and passing each one to inboxes | about 3,500 requests | | |
| Requests in total | about 5,000 | 100,000 | about 5% |
| Rows written | about 3,500 | 100,000 | about 4% |
| Stored | about 1 MB a day, about 365 MB a year | 5 GB | about 7% a year |

To keep it that way:

- Hibernation API for every connection. Heartbeats use Cloudflare's automatic ping reply, which costs nothing.
- Browsers reconnect with growing, randomised waits, so a network blip doesn't make every tab reconnect at once.
- Each member can send at most 30 messages a minute, so one broken tab can't use up the day's requests.
- A daily job reads Cloudflare's usage numbers and emails the system admin and the client at 50% of any limit.
- If a limit is hit anyway, HQ says messages are paused until the reset, shown in the chapter's timezone (4 pm in winter and 5 pm in summer for this chapter). The rest of HQ keeps working.

### Other choices

- **Text only in the first version.** Links are fine. Photos and files can come later; they'd go in file storage with links that expire.
- **Not end-to-end encrypted.** Cloudflare encrypts stored data, but anyone running the Worker could read messages. End-to-end encryption would rule out sending a reported message to the exec board and admins, and it's a lot of work for a student-run app. The privacy notice says this plainly.
- **Backups:** Cloudflare's 30-day restore covers mistakes. Messages aren't in HQ's nightly backup, because they aren't part of the chapter's official records.
- **Address:** the Worker can run on its free `workers.dev` address straight away. Moving `aposdsu.org` to Cloudflare later lets it use `messages.aposdsu.org`, which is nicer but not required.
- **Feature switch:** while it's off, HQ hides messaging and won't hand out connection tokens. It stays off at launch, even if messaging is finished in milestone 4, until the client turns it on.
- **Leaving Cloudflare:** an admin-only export writes every conversation to JSON, so the messages could move to HQ's own database with Ably or Pusher for live delivery.

## Consequences

- Students maintain a second, small app in this repo (under `workers/`) with its own deploy, on a second platform. Once it exists, HQ's background jobs could move to Cloudflare Workflows in the same Worker at little extra cost, which the tech lead looks at when messaging is built. Wrangler becomes a new development dependency, which needs the client's approval. It uses the same Cloudflare account the client approved for file storage (R2) on 2026-12-02.
- Two places hold data about conversations: HQ (who is in each one) and Cloudflare (the messages). HQ is in charge, and the Worker follows its instructions. A nightly check compares the two and reports any difference.
- Deleting an account has to reach Cloudflare too. HQ queues that step so it's retried until it succeeds.
- On a very bad day, messaging can be paused until 4 or 5 pm Pacific. Nothing else in HQ is affected.

## Alternatives considered

- **Messages in HQ's own database, with Durable Objects only for live delivery.** One place for all data and one backup. Rejected because every message would wake the database and use its compute-hours and its 1 GB, which the chapter records need.
- **Ably or Pusher for live delivery.** Also $0, with fewer moving parts for students. Rejected by the client in favour of Durable Objects. Ably's free plan allows 200 people connected at once and Pusher's 100, which a busy chapter evening could reach.
- **Vercel WebSockets.** In beta, and connections close after 300 seconds on Hobby. Rejected.

## Client decisions

The client answered these on 2026-12-02, in the Decisions needed issue (questions 4 to 6).

1. **Who can message whom:** any two members, one-to-one, plus small groups that members make themselves, up to 20 people.
   - Members can block someone. A blocked member can't start a one-to-one conversation with the person who blocked them, or add them to a group. If they're already in a group together, the person who blocked them can leave it.
   - HQ checks this when a conversation is created or someone is added. The Worker only ever sees the participant list HQ gives it.
2. **Who can read messages:** only the people in a conversation.
   - A member can report a message. HQ then saves a copy of that message and the 10 before it as a report in HQ's database. Only exec board positions and admins can open it, and they get a notification.
   - The audit log records each time someone opens a report.
   - Nobody else, admins included, can read a conversation they aren't in.
3. **How long messages are kept:** 12 months, then deleted.
   - Each `Conversation` sets a Durable Object alarm for when its oldest message turns 12 months old. The alarm deletes everything past that age and sets the next one. An alarm only runs at that moment, so it doesn't stop connections hibernating the rest of the time.
   - Saved reports follow the same 12-month rule.
   - When an account is deleted, its messages are deleted from every conversation. This is the one place where deleting an account removes more than personal details. HQ queues the step so it's retried until it succeeds.
   - The privacy notice gets these rules before the switch is turned on: messages kept 12 months, not end-to-end encrypted, and reported messages seen by the exec board and admins.

## Sources

- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [WebSockets and the Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [SQLite storage and 30-day restore](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- `docs/services.md` for Ably, Pusher and Vercel WebSockets
