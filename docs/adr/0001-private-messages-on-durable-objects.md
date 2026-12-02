# Private messages on Cloudflare Durable Objects

- **Status:** Proposed. Planned in December 2026 and built behind a feature switch. A stretch goal for milestone 4: built in late December only if the launch work is on schedule, and switched off at launch. Otherwise built in Spring 2027.
- **Decided by:** tech lead. The three questions at the end are for the client, through the PM.
- **Date:** 2026-12-02

## In plain English

Members will be able to send each other private messages inside HQ. Messages arrive instantly when the other person has HQ open, and as a push notification when they don't. It runs on Cloudflare's free plan, so it costs $0. At our size we expect to use under a tenth of the free daily allowance.

Messages are kept in Cloudflare, separate from HQ's main database, so the main database's 1 GB free limit stays for chapter records. HQ still decides who may message whom, using the same permission check as everything else.

Three things are the client's call: who can message whom, whether officers can ever see private messages, and how long messages are kept. They're in the Decisions needed issue.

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

- **One Worker, `hq-messages`,** in this repo under `workers/messages/`, deployed with Wrangler from GitHub Actions. Its code is TypeScript, like the rest of HQ.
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
- A daily job reads Cloudflare's usage numbers and alerts the tech lead at 50% of any limit.
- If a limit is hit anyway, HQ says messages are paused until the reset, shown in Pacific time (4 pm in winter, 5 pm in summer). The rest of HQ keeps working.

### Other choices

- **Text only in the first version.** Links are fine. Photos and files can come later; they'd go in file storage with links that expire.
- **Not end-to-end encrypted.** Cloudflare encrypts stored data, but anyone running the Worker could read messages. End-to-end encryption would rule out reporting a message to an officer and is a lot of work for a student-run app. The privacy notice says this plainly.
- **Backups:** Cloudflare's 30-day restore covers mistakes. Messages aren't in HQ's nightly backup, because they aren't part of the chapter's official records.
- **Address:** the Worker can run on its free `workers.dev` address straight away. Moving `aposdsu.org` to Cloudflare later lets it use `messages.aposdsu.org`, which is nicer but not required.
- **Feature switch:** while it's off, HQ hides messaging and won't hand out connection tokens. It stays off at launch, even if messaging is finished in milestone 4, until the client turns it on.
- **Leaving Cloudflare:** an admin-only export writes every conversation to JSON, so the messages could move to HQ's own database with Ably or Pusher for live delivery.

## Consequences

- Students maintain a second, small codebase with its own deploy, on a second platform. Wrangler becomes a new development dependency, and the chapter needs a Cloudflare account. Both need the client's approval.
- Two places hold data about conversations: HQ (who is in each one) and Cloudflare (the messages). HQ is in charge, and the Worker follows its instructions. A nightly check compares the two and reports any difference.
- Deleting an account has to reach Cloudflare too. HQ queues that step so it's retried until it succeeds.
- On a very bad day, messaging can be paused until 4 or 5 pm Pacific. Nothing else in HQ is affected.

## Alternatives considered

- **Messages in HQ's own database, with Durable Objects only for live delivery.** One place for all data and one backup. Rejected because every message would wake the database and use its compute-hours and its 1 GB, which the chapter records need.
- **Ably or Pusher for live delivery.** Also $0, with fewer moving parts for students. Rejected by the client in favour of Durable Objects. Ably's free plan allows 200 people connected at once and Pusher's 100, which a busy chapter evening could reach.
- **Vercel WebSockets.** In beta, and connections close after 300 seconds on Hobby. Rejected.

## Questions for the client

These are in the Decisions needed issue, needed by December 18, 2026 so the stretch goal can start in milestone 4. None of them hold up the launch.

1. Who can message whom.
2. Whether officers can ever see private messages, and what happens when a member reports one.
3. How long messages are kept, and what happens to a deleted member's messages.

## Sources

- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [WebSockets and the Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [SQLite storage and 30-day restore](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- `docs/services.md` for Ably, Pusher and Vercel WebSockets
