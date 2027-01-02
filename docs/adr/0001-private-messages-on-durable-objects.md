# Private messages on Cloudflare Durable Objects

- **Status:** Proposed. Planned in December 2026 and built behind the feature switch `messages`. Part of the January 1 launch: the switch goes on once messages are finished and checked.
- **Decided by:** tech lead, with the client's answers on what members see and who can do what (see "Client decisions")
- **Date:** 2026-12-02. Rewritten 2026-12-22, after the design was finished: one object for the whole chapter in place of one for each chat and each member, chapter chats with their own permissions, event chats members join themselves, and a way to restore one chat.

## In plain English

Members will be able to message each other inside HQ, one to one and in groups, much like Messenger or WhatsApp. Messages arrive at once when the other person has HQ open, and as a push notification when they don't. It runs on Cloudflare's free plan, so it costs $0. We expect a busy day to use about a fifth of the free daily allowance for writing, and about half of the one for reading.

Messages are kept in Cloudflare, apart from HQ's main database, so reading and writing them never uses that database's small free allowance. HQ still decides who is in each chat and what they may do there.

The chapter has its own chats too, for the executive board, a committee or everyone. HQ adds and takes out people as its groups, positions and account types change. An event can have a chat that people join once they've signed up.

Only the people in a chat can read it. Changing a chat's settings never lets anyone read it. When someone reports a message, that message and up to 10 before it go to the executive board and admins. Messages are deleted after 12 months, and a deleted account's messages straight away.

If one chat is ever damaged, it can be put back as it was on any day in the last 30, without touching the others.

One thing still has to be proven: that a single small service can carry the whole chapter at once. A load test checks that as soon as the service can send, list and catch up, and before it goes online. Other work goes on meanwhile. If it fails, there's a second design that needs no change to the screens or to HQ.

## Context

- The client chose Durable Objects after comparing Ably, Pusher and Vercel WebSockets (`docs/services.md`).
- HQ runs on Vercel Hobby. Its functions stop after 300 seconds, so they can't hold a connection open all day.
- HQ's database is Neon Free: 1 GB, and about 13 awake hours a day ([0004](0004-keeping-the-database-inside-its-free-hours.md)). Every message touching it would use up both.
- About 150 members. Most chats are one to one or small groups. A few hold most of the chapter.
- Cloudflare already holds HQ's files in R2, on the chapter's own account.

Cloudflare's free plan, checked 2026-12-22 ("Sources"):

| Limit | Free |
|---|---|
| Durable Object requests | 100,000 a day |
| Rows written | 100,000 a day |
| Rows read | 5 million a day |
| Run time | 13,000 GB-s a day |
| Stored, all objects | 5 GB |
| Stored, one object | the limits page says 10 GB in its table and 1 GB in its questions; plan for **1 GB** |
| Requests one object takes | a soft limit of 1,000 a second |
| Processor time, one object | 30 seconds for each request |
| Processor time, the Worker in front | 10 ms for each request, 100,000 requests a day |

- The daily limits are for the whole account and start again at 00:00 UTC (4:00 PM Pacific in winter, 5:00 PM in summer). Past one, operations "may fail with an error". What was seen is under "What the daily limits did".
- **What counts as a request:** opening a connection, a call to an object, and an alarm. Messages coming in over a connection are billed 20 to 1, and messages going out are free. The pages call the 20 to 1 rule billing-only. Not settled by the limits run (see "What the daily limits did").
- **What counts as a row written:** each row added, changed or deleted, each index entry that changes, and each `setAlarm`.
- An object that's idle and able to hibernate isn't charged run time, and its connections stay open. Timers and the ordinary WebSocket API stop it hibernating.

## Decision

### Shape

- **One Worker, `app-messages`,** in `workers/messages/`, in TypeScript. It's a package of its own that HQ's install and build leave out.
- **One Durable Object for the whole chapter** (class `ChapterMessages`, one object named `chapter`). It holds every chat, every message, who's connected, and what's due next. Every open HQ tab has one connection to it.
- **A small helper object, `LinkReader`,** reads the page behind a link, one object for each address, so a slow site never holds up the chats.
- **Photos and files** are in a private R2 bucket only the Worker can reach. They pass through the Worker, never through the chapter's object.
- **HQ** keeps who is in each chat, its name, description, photo, group admins and permissions. The Worker follows.
- **One contract** (`lib/messages/`): the zod schemas for everything that passes between browser, HQ and Worker, how it's signed, and the rules for who may do what. All three sides import it. A stand-in service in the same folder answers from memory, so the screens can be built and tested without the Worker.

```mermaid
flowchart LR
  T[Members' tabs] <-- one connection each --> O[ChapterMessages]
  T -- photos and files --> W[Worker] --> R[(R2)]
  O -- a pasted link --> L[LinkReader]
  H[HQ actions and jobs] -- signed calls --> O
  O -- one signed call for each burst --> P[HQ sends the pushes]
  T -- a token, people's names, event cards --> H
```

**Why one object, when Cloudflare advises against it.** Its guidance shows one object for all chat rooms as a bad example, because it becomes a bottleneck and one failure reaches everyone. The same guidance names a customer's workspace as a fair unit for one object, and one chapter of 150 is that. The earlier design, one object for each chat and each member, spent most of its allowance on objects telling each other things: 52% of a busy day's rows written, so a day twice as busy would have stopped messages. One object sends to every tab for free and uses about 21%. Our busiest moments are about 10 requests a second against a soft limit of 1,000.

What it costs us:

- **A bug or an overload reaches every chat.** See "Failure behaviour".
- **Separation is in code, not in structure.** Every read and write goes through one check ("Security").
- **Cloudflare's own restore takes every chat back together.** "Restoring one chat" is our way round it.

Look at splitting it again at 100 messages a second or 500 MB. Every table starts with the chat's id, so a chat can be moved out whole.

### The load test, and the fallback

This is the first ticket once the service can send, list and catch up. It brought its own search, until the real one was built. The test uses that one now.

- **The test:** 150 connections, 10 messages a second for 5 minutes, to a mix of small chats and one with everybody in it, with everyone reading.
- **It passes if** no message is lost or doubled, 95% arrive within 300 ms, nothing hits a processor or memory limit, and the rows written match this record's count for a message.
- **Where:** first on an engineer's computer, then on a throwaway copy on Cloudflare that the test makes and removes. That's done before any member has messages, because it uses the account's daily allowance.
- **The same throwaway copy** settles two facts on one day: whether the daily cut-off counts 20 to 1, and the exact error Cloudflare gives at a limit. Both are settled below.

**Measured on 2026-12-23, on an engineer's computer** (Windows, `wrangler dev`, with other work running beside it). It passed:

| | Asked for | Found |
|---|---|---|
| Messages lost or doubled | None | None of 231,900 deliveries |
| Time to arrive, 95% | 300 ms | 43 ms. Half within 22 ms, 99% within 125 ms |
| Rows written | Within a fifth of the plan | 26,431 against 25,182 planned: 2 for a message, 1 for reading up to one, 3 for each check for lost connections. The rest is messages that also marked a chat read |
| Lists and searches of 20,000 messages during it | 20 and 20 | All answered |

- It read 1,649,181 rows. Each message looks up everyone who has a tab open, 2 rows each, so rows read grow with the people connected and not with how long a chat is.
- A list used to read every message sent since someone went, or before they came: 20,009 and 10,013 rows with 5,000 messages. Each person's place now keeps the first and last numbers they can read, and a list reads fewer than 60 rows for such a chat.
- Two earlier full runs, with more builds and tests running on that computer, passed with 121 ms and 258 ms.
- This computer enforces none of Cloudflare's limits on processor time or memory. The run on Cloudflare came next, below.

**Measured on 2026-12-24 Pacific (2026-12-25 UTC), on a throwaway copy on Cloudflare** ([the full run](https://github.com/aposdsu/headquarters/actions/runs/51691595723)). It passed:

| | Asked for | Found |
|---|---|---|
| Messages lost or doubled | None | None of 231,900 deliveries, none to the wrong person |
| Time to arrive, 95% | 300 ms | 90 ms |
| Rows written | Within a fifth of the plan | 27,296 against 25,966 planned |
| Lists and searches during it | 20 and 20 | 20 of 20 and 20 of 20 |
| Errors | None | None |

An earlier run (51691062193) never reached the copy: Cloudflare answered "Page not found" a moment after the copy's status page had answered, while the new copy was still reaching every server. It used none of the day's limits. One object carries the chapter, so the fallback below isn't needed.

**If it fails:** one hub object for lists, connections and who's online, and one object for each chat's messages. That's about 12,000 requests on a busy day. HQ, the contract and the screens don't change, only the inside of the Worker. That's why everything outside the Worker can be built before the test has passed.

### What the daily limits did

**Measured on 2026-12-24 Pacific (2026-12-25 UTC), on a throwaway copy on Cloudflare** ([the limits run](https://github.com/aposdsu/headquarters/actions/runs/51693270985), [the error while blocked](https://github.com/aposdsu/headquarters/actions/runs/51710129502)). The limits run came after the load run, before any member had messages, because it uses the account's day.

- **Whether messages over connections count one for one isn't settled.** 110,000 small messages over 100 connections were all answered in 24 seconds, with no connection closed. But the same run's rows past the limit were all answered too, because the cut-off comes late, so this doesn't show how the cut-off counts them. A busy day is planned for as before.
- **The cut-off comes late.** The load run and the limits run wrote about 184,000 rows for the day against 100,000, and every write was answered with no error until about 00:24 UTC. Cloudflare's email came at 02:32 UTC. A day can go well past the limit before Messages stops.
- **What stops isn't settled.** The email says requests that write rows return errors. The error run got a 503 for a call that runs no SQL and for a write alike, and the connection it opened was the Worker's own pause socket, not one to the object. So whether reading still works, and whether an object can start, wasn't shown.
- **The exact error:** a call and a write to the object got a 503 with `Error: Exceeded allowed rows read or written in Durable Objects free tier.` HQ's own call got 503 with `{"ok":false,"pausedUntil":1798243200000}`, which is 2026-12-26 00:00 UTC, the reset time in Cloudflare's email. The Worker's check recognises this wording without a change.
- **Cloudflare emails the account** when it happens: "Service requests are temporarily blocked. You have exceeded the daily Durable Objects free tier limit of 100,000 rows_written. Durable Objects requests that incur rows_written will return errors until the limit resets on 2026-12-26 at 00:00:00 UTC." It came at 6:32 PM Pacific on December 24.
- **It stops for everyone at once** until 00:00 UTC. The previews' and live copies share the account.

### What is stored where

| Where | What | How long |
|---|---|---|
| HQ's database | Who is or was in each chat, its name, description, permissions and group admins; blocks; reports; whose sending is off | While the chat exists. Reports: 12 months |
| `ChapterMessages` | Messages, reactions, votes, earlier wording, the record of each photo and file, link cards; each person's place, mute, pin, archive and cleared-up-to mark in each chat; push devices | Messages: 12 months |
| R2, `app-messages-files` | Photos, files, link cards' pictures, copies for reports | With their message. Link pictures: 90 days. A report's copies: with the report |
| Cloudflare's recovery history | Everything the object held, erased text included | 30 days, and it can't be turned off |
| The browser | What was typed and not sent, for that tab | Until it's sent, the tab closes or the member signs out |

- The Worker knows members' ids and display names. It has no email addresses, phone numbers, positions or account types.
- Names, photos and positions come from HQ once for each tab (`GET /api/messages/people`, kept for an hour), so showing a list never queries the database.
- Chats aren't kept on the device: opening one costs almost nothing, and private messages would be left on shared computers.

The tables are in [HQ's data model: Messages](../data-model/messages.md).

### Sending, order and catching up

1. The browser makes the message's id (a UUID), shows the message, and sends it.
2. The object checks that the sender may write there and hasn't passed a limit, saves the message with the next number in that chat and its own clock's time, and answers. The id is unique, so sending it again returns the first answer and saves nothing.
3. It passes the message to every open tab of the people in the chat. There's no delivery to retry: a tab that misses one catches up when it reconnects.
4. If people in the chat have no visible tab, a push is noted for 10 seconds later ("Notifications").

- **The number orders messages.** Clocks on members' devices never do. A number is never used twice in a chat.
- **Everything else names a message by its id,** never by its number or its place on screen: replies, edits, reactions, pins and reports.
- **Catching up:** a tab that reconnects gets its list again, and the messages on screen again if a chat is open. That's about 80 rows read, and costs less than keeping a log of changes.
- **Pages:** 30 chats and 50 messages at a time.
- **No answer in 15 seconds:** "Not sent.", with Try again, which uses the same id.
- **Offline:** messages wait in the tab and go in order on reconnecting. Nothing else waits: a reaction or a setting says it didn't save.
- **Reconnecting:** at once, then after growing, randomised waits up to 60 seconds, and only while the tab is visible. After 5 failed tries it stops and offers "Try again".
- **Keeping alive:** the browser sends `ping` every 45 seconds while visible, answered by `setWebSocketAutoResponse` without waking the object. While anyone is connected, an alarm every 2 minutes closes connections that stopped, so a lost phone doesn't look like someone reading.
- **One alarm** does whatever is due next: pushes, lost connections, a message turning 12 months old, a deleted one turning 14 days. What's due is a table, so nothing is lost if the object restarts.

### Who is in a chat

There are four kinds. HQ is in charge of who's in each, and always sends the whole current state with a version number. The Worker ignores a version it already has or an older one, so calls can repeat or arrive out of order. The gray lines ("Hannah Park added Aisha Mohammed") travel with the change that made them, each with a key of its own, who did it and to whom. When HQ made the change itself, such as at a new term, the line names nobody. The Worker saves a line whose key it hasn't seen even when the state beside it is old, so none is lost or doubled. An action saves its change and queues that call in the outbox in the same transaction, then also tries it at once with a 5-second timeout. Previews have no QStash, so there only the second way works.

| Kind | Who's in it | Leaving |
|---|---|---|
| One to one | Two members | No. Either can block or delete it for themselves |
| Group | Whoever a member picks, up to the chapter's limit | Yes. The last group admin to leave hands over to whoever has been in longest |
| Event | The organiser, the chairs, and people signed up who choose "Join chat" | Yes, and they can join again. Cancelling the sign-up takes them out |
| Chapter chat | Everyone its groups, positions and account types reach | No. Mute or archive it |

- **The same people have one chat.** HQ keeps a key made from the sorted member ids, unique in the database among one-to-ones and, apart from them, among groups. So a group that shrinks to two people never takes the place of the chat between those two: "Message" on a profile always opens the one-to-one. If two people start the same chat at once, the second gets the first one's. If someone leaving gives two groups the same people, both stay, and starting that chat again opens the older one. Event chats and chapter chats don't count.
- **Chapter chats** use the audience shape HQ already has for "Who can see it": a mix of groups, positions and account types, worked out in `server/audience.ts`. HQ's groups still don't nest: the whole chapter's chat is a mix, saved as "everyone" so an account type added later is in it too. **It's for current members** (2026-12-23): every account type but the last in the graduation order, which is how HQ tells alumni. With about 600 people on record, a chat for all of them wouldn't fit, and every opening of a chat reads everyone in it. Alumni who want a chat get one of their own.
  - One function brings them in step, in the transaction of every change to a position, a group, an account type or a member. It also runs when someone gets their account, when the `messages` switch goes on for anyone (it only ever adds people then), and when HQ carries positions and statuses into a new term. The daily sweep runs it again, for the days a term begins or ends by its dates alone.
  - It holds at most 500 people. Choosing more is refused, counting people who have no account yet, so a chat can't outgrow it as they accept their invitations. If a change to HQ's groups would take it past 500, those already in it stay and nobody else is added until there's room; the change itself is never refused. Current members get the room before alumni. How many didn't fit is saved on the chat for whoever manages chapter chats, and is in the audit log when it goes up. `chatPeople` checks the limit last, for every kind of chat. The system admin's group limit is only for groups members make.
  - Someone who makes one they aren't part of doesn't join it. They choose a group admin from its people.
  - A change to who it's for, or to what new people see, puts a line in the chat, so nobody's audience changes without them knowing.
  - When an HQ group is deleted, the chat stays for whoever else is in it. If that would leave nobody, the people in it stay as they were and can read it for 30 days, then it's deleted.
  - "Delete this chat for everyone" does the same at once: nobody can write in it, and its people can still read and report for 30 days. Undo is on the toast, for whoever deleted it, for 10 minutes at most. After that nobody can open it again: the 30 days are for reading and reporting, so deleting a chat can't be used to get rid of something before it's reported. Its people stay as they were, and it no longer counts as the whole chapter's chat, so a new one can be made.
  - People with "Manage chapter chats" have a list of every chapter chat, so one with no group admin, or one they aren't in, can be put right. The list and the settings are all it opens.
- **Event chats** are made by the switch in the event's form. Signing up doesn't add anyone, unless they turned on their own setting to join by signing up. A repeating event has one chat for all its dates, or one for each date if the organiser chooses. A week after the last date, HQ's daily sweep moves it to Archived for each person who hasn't pinned it.
- **What someone can read** is the periods they were in the chat, and nothing else. HQ keeps each period: from when they can read, and until when. It sends them with the chat's state, and `visible` allows a message only if it was sent inside one.
  - **Joining for the first time:** a group's period starts when they're added. An event chat's starts with the chat, so they see everything. A chapter chat's starts when they join. While "New people see earlier messages" is on, off to start, it starts further back, at the moment that was turned on and never before: people who wrote earlier did so knowing newcomers wouldn't see it.
  - **Coming back** starts a new period at that moment, in groups and chapter chats, whatever "New people see earlier messages" says. They read what they had before, not what was said while they were out. An event chat has nothing to hide from the people signed up, so coming back shows everything there.
  - The periods come from HQ's own record and not from the Worker comparing states, so they're right even when a state is late or skipped.
- **Someone who left or was removed** keeps what they could see until then. They can copy, report or delete it for themselves, and nothing else.
- **Removed from the chapter:** they leave every group, event chat and chapter chat, and their one-to-ones take no messages. Restoring them opens the one-to-ones again.
- **Only adding someone needs the `messages` switch and an account they can sign in with.** Losing either later never costs anyone their place.
  - **The switch goes off for someone, or for everyone:** their connections close, they get no pushes, and nobody can message them one to one meanwhile. They stay in their chats, and group admins stay group admins. When it's back, so is everything, with what was said in between, because they were in the chat all along. That's what makes the switch safe to use in an emergency.
  - **Someone can't sign in for a while** (an officer forced a password reset, or they have to set up two-step sign-in): the same.
  - **What does take someone out:** leaving, being removed from the group or the chapter, deleting their account, cancelling an event's sign-up, or no longer being reached by a chapter chat's groups, positions and account types.

### Who may do what in a chat

Six things can be allowed: write; react and vote; add photos, files, events and polls; pin; remove other people's messages; edit the name, photo and description.

| | Write, react, add | Pin | Remove others' messages | Edit |
|---|---|---|---|---|
| One to one | Both | Both | Nobody | Nobody |
| Group of up to 20 | Everyone | Everyone | Nobody | Everyone |
| Group of more than 20 | Everyone | Group admins | Nobody | Group admins |
| Event | Everyone | Up to 20 people: everyone. More: organiser and chairs | Nobody | Nobody: it follows the event |
| Chapter chat | Its own setting; everyone to start | Its own setting; group admins to start | Its own setting; group admins to start | Its own setting; group admins to start |

- Each setting is "Everyone in the chat", "Only group admins", or "Group admins and some people" (groups, positions, account types). There's never an allow and a deny that can disagree: whichever reaches the person lets them.
- **One function, `may(person, chat, thing)`,** in `lib/messages/`, holds this table. The Worker calls it on every action. HQ calls it for the edits it saves itself. The screen calls it to decide what to offer.
- **A message always needs "write".** One that holds a photo, a file, an event or a poll needs "add" as well, whether or not it has words.
- The Worker never learns about groups or positions. HQ works out which people each setting reaches and sends that with the chat's state.
- **Everything needs being in the chat now.** Someone taken out stops being a group admin in the same save, and "some people" reaches only those in the chat.
- **Who can change a chapter chat's people and settings:** its group admins, and anyone with "Manage chapter chats", a permission of its own that the executive board's starter role and admins hold ([0010](0010-permissions-with-defaults.md)). It also lets someone make one. When a chat has no group admin left, its holders look after it.
- **That permission is never a way to read.** From outside the chat, its holders reach only "Who can do what": who's in it, its six settings, its group admins and what new people see. No message, name of a sender, count or line comes with it. The one way in is to change who the chat is for, so that it includes them. That puts a line in the chat for everyone and an entry in the audit log. From then on they're in it like anyone else, and read from that moment. If "New people see earlier messages" was on and they'd never been in the chat, they read back to when it was turned on, as any newcomer would, and that left a line too. They never read anything older, or, if they were in it once, what was said while they were out.
- Changes to a chapter chat's people, permissions, group admins and what new people see are in the audit log, under the kind "Messages". Changes to groups members make themselves aren't: that would show officers who talks to whom.
- **Turning off sending** for a member stops all six, in every chat.
- **A chat that can only be read** allows none of the six to anyone, group admins included.

### Security

- **Getting in.** The browser asks HQ for a token (`POST /api/messages/token`). HQ finds the member as every action does, so an ended session, a removed member or one who must set up two-step sign-in gets none, and checks the `messages` switch. The token lasts 60 seconds and carries the member's id, their name, when it was made, and the address of the HQ that made it. The Worker refuses a connection whose `Origin` isn't that address.
- **How it travels.** A browser can't add a header to a WebSocket, so the tab offers two subprotocols in `Sec-WebSocket-Protocol`: `app-messages.v1`, and `token.` followed by the token or pass in base64url. That keeps it out of addresses, and so out of logs. The Worker answers with `app-messages.v1` alone, never the one with the secret. It has to answer with one: a browser closes a connection that asked for a subprotocol and got none.
- **Getting back in.** The object then gives the tab a signed pass for up to 12 hours, kept in the tab's memory. Reconnecting uses that, so a wobbly connection doesn't wake HQ's database. A pass is refused if the member's access ended after the token it goes back to.
- **Twelve hours from HQ, whatever happens.** A pass carries the time of the token it goes back to (`signedInAt`), and a new pass keeps that time, so reconnecting can't stretch it. Each connection keeps it too, on its attachment, so it's still known after the object has slept. A connection that has been open for 12 hours since its token is closed too, by the alarm that closes lost ones, and a tab that's on screen asks HQ for a new token at once. The member sees nothing.
- **Ending access.** Whatever ends a member's sessions ends their connections: removing or deleting them, changing or resetting a password, an officer forcing a reset, a confirmed email change, finishing two-step setup, and an officer resetting it. So does turning the switch off for someone. All of HQ's own go through one function that deletes the sessions and queues the call, with the time it happened, and a test fails if code anywhere else ends one. The one exception is the second step after Google sign-in, which ends the new session before the browser has it, so nothing can be connected with it. Better Auth ends some itself, and its hooks queue the same call. The object keeps that time, and compares it with `signedInAt`, never with when a pass was made: the call can arrive late, and a tab may have renewed its pass in between. Whatever goes back to a token made before then, or in the 5 seconds after, is refused, and those connections are closed. One that goes back to a later token stays open. A browser that's still signed in is told that access ended, waits out the 5 seconds, and asks HQ for a new token by itself, which works because HQ still knows its session.
- **Signing out in one browser** leaves the member's other devices connected, as it leaves them signed in. Every tab of that browser closes its connection and forgets its pass, not only the one where it was pressed, because people share computers.
- **Calls between HQ and the Worker** are signed with HMAC-SHA256 over the method, path, time and a hash of the body, and refused after 5 minutes.
- **One secret for each copy,** `MESSAGES_SECRET`. The keys for tokens, calls, passes, file addresses and restoring are each made from it with HKDF and a label, so one can't be used as another. HQ holding the file key adds no power it lacks: it can already sign anyone in. A second value (`MESSAGES_SECRET_NEXT`) lets it be changed without stopping messages.
- **One way to a message.** Every command names its chat, and the dispatcher looks the person's place in it up before the command runs. Every read goes through one function, `visible(person, chat)`, which knows since when they may read, until when, what they cleared, and whom they blocked. The tests run every command there is as someone who isn't in the chat, and a command added later is covered without a new test. The answer is the same as for a chat that doesn't exist.
- **Photos and files:** an upload address is good for one file, 10 minutes, and that exact size and type. An address for looking works for 12 to 24 hours, ending at fixed times so the browser's cache is used. It's like the picture itself: whoever copies one can pass it on, as they could a screenshot.
- **Never logged, by HQ or the Worker:** message text, names, chat names, tokens, file addresses, links and what someone searched for. Cloudflare's own record of each call is off, because it keeps addresses.
- **Not end-to-end encrypted.** Cloudflare encrypts what it stores, but whoever can deploy the Worker could read messages. End-to-end encryption would rule out reports. The privacy notice says this plainly. The key that can deploy is in a GitHub environment only `main` can use, so a branch can't read chats.

### Blocking, muting, archiving and deleting for yourself

- **Blocking** is an HQ action. A one-to-one with a block either way takes no messages, and the one blocked gets the same answer as for anyone who can't get messages. In a shared group nothing changes for the others: the object marks the blocked person's messages hidden for the blocker and leaves them out of counts and pushes. The screen hides their words in quotes, search, Media and the pinned message.
- **Muting** is a time on the person's place in the chat, compared with the clock when it matters, so nothing has to run when it ends.
- **Archive** keeps the number of the chat's last message. The chat is out of the list until there's a newer one, and stays out while it's muted. A new message writes nothing for it.
- **Delete chat** keeps a cleared-up-to number on the person's own place. Nothing is erased for anyone else or for a report.

### Reactions, editing, deleting and removing

- **Reactions:** one for each person on a message, exactly one emoji (`^\p{RGI_Emoji}$` with the `v` flag), so a reaction can't carry text.
- **Editing:** words only, for 5 minutes by the object's clock. Earlier wording is kept for reports only.
- **Deleting your own:** at any time. The text goes from every screen at once. The object keeps it out of sight for 14 days for reports, then erases it. Without this, someone could threaten a person and delete it before it could be reported.
- **Removing someone else's:** from a report, by the executive board and admins; in a chapter chat, also by whoever has "Remove other people's messages". Everyone sees "Message removed", and its writer sees "This message was removed." Neither says who did it or that it was reported, so a report can't be guessed from it. It's kept for 14 days in the same way. A report keeps its copy. The audit log records who removed one, never the words. In a chapter chat the Worker does the removal, so it queues a signed call to HQ to write that entry, and tries again until it's answered.
- None of these makes a chat unread, moves it or notifies anyone.

### Seen, typing and who's online

- All three are worked out from the open connections and never stored, except how far each person has read. The limit on lists and chats opened saves how many a member had that day, without when.
- Chats of more than 20 people have none of the three. Two people are told of each other only when they share a smaller chat or a one-to-one.
- **Seen** shows under your own last message. A tab reports reading at most every 3 seconds, and the others are sent only what that person read. Deleting a chat for yourself changes nothing in what others see of you: how far you had read stays as it was.
- **Typing** is sent at most every 8 seconds for each person in a chat, however many tabs they have or open again, only to tabs that show Messages: the list says it too.
- **Online** means HQ is open in a tab on their screen. It's sent only to tabs that show Messages, never between two people when either blocked the other. There's no history, and none of it is in logs.
- One setting turns Seen and typing off both ways, and another does the same for the dot. The Worker leaves them out, not the browser. Nor is anything sent that would say, by when it came, that someone hidden had just read. Someone who's hidden goes offline with the same words as someone who closed HQ.

### Photos and files

1. The browser makes photos smaller first, which also removes where they were taken. It asks for a place; the object checks the member may add, their daily limit and the space left, and answers with a signed address.
2. The browser sends the file to the Worker, which checks the signature and that the size is exact, reads the first bytes to check they fit the type, and passes the rest to R2 without holding it in memory. An address can't replace a file that's already there.
3. The message names the files. The object checks that they're this sender's, for this chat, unused, and really in R2.

- **Allowed:** photos as WebP or JPEG, 5 MB after they're made smaller; PDF, `.docx`, `.xlsx` and `.pptx` up to 10 MB; 10 in a message. Files aren't checked for viruses, and the screens say so.
- **A small copy** of each photo (about 30 KB) is uploaded with it, for chats and the Media page.
- Everything is sent with `nosniff`. A PDF can open in the device's own viewer; Word, Excel and PowerPoint always download.
- **The space** they can use is a system setting, 5 GB to start. HQ's file storage meter adds it, because the 10 GB free are for the whole account.
- **Deleting a message** moves its files at once to a place no address points to, for the same 14 days. An upload that's never sent goes after a day.

### Links

- The page is read once, **when the link is pasted**, so the sender sees the card before sending. The browser sends only the address, and never the title or picture. The card is kept for a few minutes so sending doesn't read the page twice.
- `LinkReader` follows the rules HQ's own reader does (`server/links/`): `http` and `https` on their usual ports, no addresses given as numbers, none of HQ's or the Worker's own, 3 redirects with each one checked, 5 seconds, the first 1 MB of the page, and a picture of up to 2 MB that is really a JPEG, PNG or WebP. YouTube puts its title about 830 KB in, so it must read the whole 1 MB. What both readers need moves to `lib/links/`.
- **A private Google file:** HQ opens it as a stranger would. When Google asks the stranger to sign in, only the sender is told, above the box, that only people given access can open it, so they can share it first. HQ never knows its name: our API key reads public files only, and we don't ask members for access to their Drive for this. Everyone gets a plain link.
- **Privacy:** the site sees one visit from Cloudflare, with nothing that names the member or the chat, even if the link is never sent. Cloudflare adds a `CF-Worker` header naming the Worker's domain, which can't be taken off. HQ keeps no count of which sites are shared.

### Event cards and polls

- **An event card** holds only which event it is, by its id: an event's address in the words is only a link. The browser asks HQ about the events on screen in one request, and HQ answers with what that member may see now. This is the one part of reading messages that uses HQ's database. It happens when a card comes on screen and the last answer is 5 minutes old, never on a timer.
- **A poll** is a message whose text is the question. A vote sends everything the member now chooses, so one that repeats does no harm. Everyone in the chat can see who voted for what. A secret vote would still be readable by whoever runs the Worker, so HQ doesn't offer one.

### Search, mentions and the pinned message

- **Search** looks through one chat's newest 20,000 messages in code, 2,000 at a time, for text the person can see: messages, polls' options and files' names. There's no index: rows read are the allowance with the most room, and an index would add rows written to every message. Measured on 2026-12-24 on an engineer's computer: a search through all 20,000 read 20,035 rows in about 0.1 seconds, and nobody else waited for more than 2,000 of them. So one member's 300,000 rows are about 15 such searches a day, and 200 in smaller chats.
- **Media** has small indexes of only the messages with a link, a photo or a file. Each costs one row for a message that has one, and none for any other.
- **Mentions** are kept only for people in the group, 10 at most in a message. A mention skips the waits between pushes, and gets past a mute unless the person turned that off. A one-to-one has none, because nobody there could turn that off. The object keeps only one at an "@" in the text whose next words are exactly that person's name as the object has it. An edit also keeps the words that person's mention already has in the message, so an old mention survives a new name or their leaving. Whatever else is asked for stays plain words and tells nobody. The answer to a message sent with mentions has the message as it was saved, so its sender sees which names count. Naming someone in an edit marks them and tells nobody.
- **Who mentioned someone** is worked out when their list is made, only for a chat with something unread, from an index of the messages that have mentions. It reads about 2 rows for each of those that's unread, the newest 100 at most, and none of the rest.
- **The pinned message** is one id on the chat, and isn't sent to someone added after it was written.

### Notifications

HQ's `sendNotification` isn't used for each message: it writes to the database, and messages have their own list and count.

- 10 seconds after a message, the object's alarm works out who is owed a push: not looking, not read, not muted, the sender not blocked. It makes **one** signed call to HQ with every device (`POST /api/messages/push`). That route sends with `web-push` and never opens a database connection. A push says who wrote or which group, never what.
- **A mention** has a look of its own at 10 seconds, at the 10 people it can name and not at everyone, so a big chat doesn't delay it. The chat's own look leaves that message out for them.
- **Waits between pushes from one chat:** 5, 10, 20, 40, then 60 minutes, then 3 hours, starting over when it's opened. An iPhone may stack pushes where other devices replace them (WebKit 319860, not confirmed by Apple), so fewer is kinder.
- **A silent message** skips every push, mentions included. It still counts as unread.
- A failed call is tried 3 times, then dropped. The message still shows as unread. This is an exception to [0005](0005-background-jobs.md), which sends everything outside HQ through the outbox, because the outbox is in the database.
- **The daily email** (off unless a member turns it on): the 6:00 am sweep asks the Worker who has unread messages they haven't been emailed about, queues one email each, and only then marks them.
- **Reports** use `sendNotification`: they're rare and belong on the notifications page.

### Reports

1. The browser calls an HQ action with the chat, the message, a reason and a note. A report can also be about a group's name, photo or description.
2. HQ asks the Worker for the message and up to 10 before it. The object answers only with messages the reporter could see. That includes someone who has left or was removed, for messages up to then, and a message deleted in the last 14 days.
3. HQ saves the copy and notifies the executive board and admins, except the person reported. The photos and files are copied too, and none is erased before it's copied. If the Worker can't be reached, nothing is saved and the reporter is asked to try again.

- Only the executive board and admins open reports, never one about themselves, and the audit log records each opening. Those entries name nobody in the report, and the person it's about doesn't see them. This is fixed in code, not a permission: the screen tells reporters who will read it.
- They can remove the message, and turn off sending for the member.

### Retention and deleting

- **Messages** go after 12 months with their photos, files, reactions and votes. **Reports** go 12 months after they're made.
- **A deleted account:** a job has the Worker erase that member's messages, files, reactions, votes and earlier wording from every chat, and tries again until it's done. In HQ their rows say "Former member".
- **The daily check,** in the 6:00 am sweep: one call compares every chat's version, and HQ's state is sent again where they differ. It also sends push devices again, removes chats that have had nobody in them for 12 months, and deletes files with no record. A chat the Worker has and HQ neither has nor deleted is never erased: HQ's database may have been put back to an earlier day, and the Worker's copy may be the only one. The check then fails and says how many there are.
- **What "erased" means:** gone from HQ and the Worker at once, but in Cloudflare's recovery history for up to 30 days. The privacy notice says so.

### Restoring one chat

Cloudflare can give a copy of the object's database as it was at any moment in the last 30 days, without waking the live object or changing it ([Export database](https://developers.cloudflare.com/durable-objects/observability/export-database/), added 2026-12-22). The `cf` command line does it (`cf durable-objects export --worker app-messages --class ChapterMessages --name chapter --timestamp …`, version 1.2.0 or later). So does the same export in Cloudflare's API, which our script calls, so `cf` isn't one of our packages.

The copy holds **every** chat, so it never goes on anyone's computer. The restore is a GitHub Actions workflow started by hand, in an environment that asks the owner to approve each run. It uploads nothing, prints only counts, and its machine is erased at the end.

1. **Look.** It exports the database at the chosen time, stops if Cloudflare says the copy is incomplete, and prints how many of that chat's messages are in the copy, are live, and would come back. For the live side it asks the Worker with a call that can only count. This step changes nothing.
2. **Close the chat.** The Worker stops reads and writes there. Every other chat goes on.
3. **Write back.** The script sends that chat's rows to an import in the Worker that only this workflow's key opens, a few hundred at a time, each safe to repeat. The object keeps the live side where the live side must win:
   - a message deleted or removed since stays that way;
   - a message edited since keeps its newest wording;
   - nothing comes back from an account deleted since, or from before the 12 months;
   - reactions and votes come back only with a message that was missing. A message still there keeps the ones it has, so one taken back since isn't put back. On a message that was missing, one taken back since can return: nothing is left that says it was;
   - each person's mute, pins and archive stay as they are, or come from the copy if theirs is missing. Of two cleared-up-to marks, the later wins, so nobody sees again what they deleted for themselves;
   - who's in the chat, the periods each can read, and its permissions come from HQ, never from the copy;
   - a file erased since says "This photo is no longer available."
4. **Get HQ's state.** The Worker takes the version it held again, or a newer one, but only when it's sent for this run. An older one that comes late is refused. The script asks HQ, in a call signed with the same key, to send that chat's state, and HQ writes the restore in its audit log. HQ calls the Worker directly, without the outbox, so this works on a preview too. The Worker never needs HQ's address.
5. **Open it again.** The chat opens when that state arrives, and everyone gets it fresh. If the run stops partway, or HQ can't be reached, the chat stays closed, and running it again carries on.

- Restores write at most half of a day's rows, so Messages goes on for everyone else. One that needs more stops, and is run again the next day.
- Someone who left after the chosen time sees nothing of the chat from after they went, its name and people included.
- A chat that a restore left closed can be opened as it is.
- Messages sent after the chosen time stay: the import adds and repairs, and removes nothing.
- To make this safe, deleting or removing a message leaves a mark with its id, and so does erasing an account, each for longer than the 30 days the copies reach back.
- **If the export can't be used:** the object's own recovery (`getBookmarkForTime`, `onNextSessionRestoreBookmark`) takes every chat back together, for damage to everything.
- **It's tried for real,** on the preview copy, before messages are switched on. Cloudflare's docs don't say whether the export works on the free plan, so that trial comes early in its ticket. The runbook lives with that ticket's work, in `docs/runbooks/restore-a-chat.md`.

### Limits against abuse and mistakes

| Limit | Value |
|---|---|
| Messages a member can send | 30 a minute, 500 a day |
| Reactions, votes, edits, deletions, pins and settings | 30 a minute, 500 a day |
| Photos and files | 10 in a message, 30 a day, 10 MB each |
| Links read | 100 a day |
| Searches | 200 a day, or 300,000 rows read |
| Lists and chats opened, who voted in a poll, and a tab hidden or shown | 2,000 a day together |
| New chats | 20 an hour |
| A message, a poll | 2,000 characters; a 200-character question and 10 options of 80 |
| One thing sent over the connection | 16 KB |
| Things sent over the connection | 120 a minute, then it's closed |
| Connections for each member | 10; the oldest is closed |
| Chats pinned | 5 |
| One chat | a quarter of a day's rows written; then nobody can write there until the reset |
| People in a group | the system setting, 500 at most |
| People in a chapter chat | 500 |

**Why 2,000 lists, chats and tabs.** The busy day below has about 15,000 of them: 7,500 times a tab is shown, hidden or opened, 1,500 times it goes to Messages, 3,000 lists and 3,000 chats opened. That's 150 for each of 100 members, so someone ten times as busy stays under it. The most one costs is about 250 rows read, for the list of someone in 13 chats, so one member can use at most about 10% of a day's rows with them. Past it, lists and chats are refused as too fast until 00:00 UTC. A tab can still say it's on screen, which pushes go by, but nobody is told, and it isn't told who's online.

Counts are kept in memory and on the connection, and saved at most every 25, so counting doesn't cost a row for each message. They're saved too when a member's last connection closes, so connecting again doesn't start them over. A crash can let someone have up to 25 more. These stop mistakes and ordinary abuse. They don't stop a deliberate flood by several people; the answer to that is turning off sending, or the switch.

Cloudflare's pages don't say what it answers past a daily limit. On 2026-12-24 Pacific it answered "Exceeded allowed rows read or written in Durable Objects free tier." (above). Two public reports have the same sentence about duration, so the service takes an error of that shape about duration, requests or rows for a daily limit, in one place. Full storage isn't one: it doesn't start again each day. Whatever looks like a limit is logged in Cloudflare's own words, so the real wording can be learned. Its pages do say that past the limit for rows an object can't start at all, so the Worker in front tells tabs about the pause when the object can't.

### Staying inside the free plan

An estimate for a busy day, not a measurement: 100 members, 1,600 messages, 1,500 connections, a chapter-wide chat with 100 messages.

| Requests | A day |
|---|---|
| Connections | 1,500 |
| Everything members do (18,100 incoming, 20 to 1) | 900 |
| Pings (20,000, 20 to 1) | 1,000 |
| Alarms | 1,000 |
| Uploads, links, calls from HQ | 600 |
| **Total** | **about 5,000 (5%)** |

| Rows written | A day |
|---|---|
| Messages (1,600, each its row and its id's index entry) | 3,200 |
| How far people have read | 3,000 |
| Messages turning 12 months old | 3,900 |
| Alarms | 1,000 |
| Pushes to send, each noted and then cleared | 3,200 |
| Checks for lost connections every 2 minutes, each noted and then cleared | 1,400 |
| When each person was last pushed | 800 |
| Mentions (in 160 messages: an index entry made and later erased, a look noted and then cleared, and who was pushed) | 800 |
| Reactions, votes and edits | 500 |
| Files and links | 300 |
| Who's in what, from HQ | 500 |
| Counts for the limit on lists, chats and tabs: 600 for every 25, and at most one for each connection that closes | 2,000 |
| Everything else | 500 |
| **Total** | **about 21,000 (21%)** |

- **Seen, typing and who's online** (counted 2026-12-23) add 460 requests, with every tab hidden and shown again twice, and no rows written but the counts above. They read 1.7 million rows (34%) if every member were as busy as the busiest: in 12 small chats, with 10 tabs showing Messages. Most aren't, so expect less. `workers/messages/src/presence.ts` has the count for each.
- **A poll everyone answers** (counted 2026-12-24): 70 people voting within minutes, all with HQ open, write 140 rows (0.1%) and read about 18,000 (0.4%), because each vote has the poll's votes read once, and a few rows for each person looking. They cost 4 requests and 4,900 sends, which are free. A vote that moves writes one row, and the same one again none. Rows read grow with the square of the people, so 150 of them, all online, read about 80,000 (1.6%). `workers/messages/tests/unit/polls.test.ts` counts it. When a voter's account is erased, their votes go at once and their polls are counted again five a minute, about 4,000 rows each time with 150 online.
- **Rows read by the rest:** about 900,000 (18%), because lists are worked out and not stored. **Run time:** under 10%, and at most 85% if the object never slept.
- **At three times a busy day:** 15% of requests, 63% of rows written, 54% of rows read. Seen, typing and who's online are on top of that: 1.4% of requests, and 102% of rows read if everyone were that busy, which would go past what's free.
- **If the daily cut-off counts every incoming message,** a busy day is about 41% of requests. Twice that still fits, and three times doesn't. The limits run didn't settle it.
- **Stored:** 240,000 short messages took 40 MB in a local test, so a year is well under the 1 GB to plan for. Photos and files: about 4 GB in R2 once a year's worth is kept.
- **Watching it:** the 6:00 am sweep reads the day before's usage from Cloudflare's GraphQL Analytics API and shows it on the System page. The alert starts on, at 60% and 80%.
- **If free stops being enough:** Cloudflare's paid plan is $5 a month and has no daily cut-off. Moving is a choice in its dashboard, not a change to the code, and it's the client's to make.

### Failure behaviour

| What fails | What members see | What happens |
|---|---|---|
| The object restarts or gets new code | "Reconnecting…", if it takes more than 3 seconds | Every tab reconnects with its pass and catches up. What's due is in a table. How far someone has read waits up to 3 seconds in memory before it's written, so new code or a crash can lose that much: the unread count comes back for what they read in those seconds, and a push or an email can go out about it. A tab closing, an HQ call, the alarm and most commands write it first |
| The Worker or Cloudflare is down | "Couldn't reconnect." with Try again. What was typed stays | HQ is unaffected. Its calls wait in the outbox |
| A daily limit is reached | "Messages are paused until 5:00 PM." | Tabs wait for the reset and ask HQ for nothing. It comes back by itself. HQ's own calls wait too, without counting as failed, and go out when the limit starts again |
| The object is overloaded | Slow, then "Not sent." with Try again | Same id, so nothing doubles |
| HQ or its database is down | Chats go on for anyone connected or with a pass. New chats, event cards and reports fail with their own messages | |
| R2 is down | "Couldn't load this photo", "1 photo didn't upload." | Text goes on |
| Bad code reaches everyone | | The switch goes off first: it hides Messages within a minute and deletes nothing. Then `wrangler rollback` |
| One chat is damaged | "Couldn't load this chat." | "Restoring one chat" |

An error in one command is caught and answered for that command alone, so it can't take the object down.

### Measuring

HQ measures how Messages works, never what was said or by whom ([0015](0015-recording-how-members-use-hq.md) has the rules).

- **Errors and speed:** messages not sent, by reason; time from Send to delivered, in bands; lost connections; failed uploads by kind and size band; link cards that failed, by reason and with no site; pushes that failed; the Worker's own crashes.
- **Use,** one summary for each visit: opened Messages, opened a chat, started writing, sent, and which features were used. Group size is a band. Members who turned off "Record my visits" send none of this.
- The Worker isn't Next.js, so it has its own small sender to PostHog with the same rules. A chat's id is taken out of page addresses before they're sent.
- **Rehearsal usage** (December 30, 2026, `pnpm --dir workers/messages load --part week --seed 7`, on one computer with `wrangler dev`, nothing counted against Cloudflare): 150 made-up members, a week squeezed into a short run. On the busiest day, with every member active, it used 25.9% of rows read, 25.7% of rows written and 2.2% of Worker requests. Against the free plan's daily limits that is about 1.3 million of 5 million rows read, about 25,700 of 100,000 rows written and about 2,200 of 100,000 requests.

  | Busiest day | Estimate (100 members) | Rehearsal (150 members) | Free daily limit |
  |---|---|---|---|
  | Rows read | about half (the 18% above for lists, plus seen, typing and who's online) | 25.9% | 5 million |
  | Rows written | about 21% | 25.7% | 100,000 |
  | Requests | about 5% | 2.2% | 100,000 |

  Rows written came out a little above the estimate, with 50% more members, and rows read and requests came out well under it. Every one is under 60% of its limit.

### Running it

- **Local:** `wrangler dev` runs the Worker, its objects and a pretend bucket on the engineer's computer, with no Cloudflare account and nothing counted against the limits. HQ finds it through `MESSAGES_URL`.
- **Tests:** the Worker's own run in Cloudflare's runtime with `@cloudflare/vitest-plugin`, which can run an alarm on demand and put an object to sleep. End-to-end tests run HQ against `wrangler dev` with two browsers. Both run in CI only when messages code changed, and in the merge queue for every change except one that touches only docs or settings nothing reads.
- **Two copies:** `app-messages` for production and `app-messages-dev` for previews, each with its own secret, data and bucket. They share the account's daily limits. The preview copy sends no push.
- **Deploying:** a GitHub Actions job on `main`, when `workers/messages/`, `lib/messages/` or `lib/links/` changes. The Worker goes first and accepts what the current HQ sends, so a change to what they say to each other is added first and removed in a later release. **The other way round holds too:** nothing makes the live site wait for the Worker's deploy, so for a while a newer HQ, and the pages it serves, can meet the older Worker. New app code has to cope with that: a command, call or field the Worker doesn't know yet fails for that feature alone, with its own message, and the rest of Messages goes on. And the Worker never sends a new kind of thing inside an existing event, because a page that is already open drops the whole event without a word. It gets an event of its own, which such a page simply skips. Adding or removing a class is deployed on its own, because Cloudflare can't roll back across it.
- **Changing tables:** each part has its own named steps, and the object keeps a record of which have run. When it wakes, inside `blockConcurrencyWhile`, it runs each step that isn't in the record. There's no shared counter: two parts built side by side would both take the next number, and whichever came second would never run. HQ's own migrations work the same way ([0020](0020-migrations-from-parallel-pull-requests.md)). Steps only add, so old code still works after a rollback.
- **Address:** the free `workers.dev` address to start. Cloudflare recommends a domain of your own for production, and moving later changes one environment variable. Its check on browsers is always on there and refuses callers with a library's default `User-Agent`, so HQ's calls send one of their own.
- **Built in parts:** each feature in Messages is its own files in the contract, the Worker and the screens, listed by a script as HQ's feature switches are. That lets several be built at once without changing the same lines.

## Risks

| Risk | What we do |
|---|---|
| One object can't carry the chapter | The load test runs before anything is deployed, and the fallback changes only the Worker |
| The daily cut-off counts every incoming message | The limits run didn't settle it. Pings are the first thing to slow down |
| A mistake in one check shows a chat to the wrong person | One place decides, and the tests try every command as an outsider |
| The export doesn't work on the free plan, or changes: it's new | Tried early, with Cloudflare's older recovery behind it |
| A second small app for students to maintain | It has no packages of its own when it runs, one deploy job, and runs whole on one computer |
| `workers.dev` isn't recommended for production | The chapter's own domain can take over by changing one variable |
| iPhones stack or drop pushes | Tried on a real iPhone before the switch goes on. The growing waits limit the harm |

## Consequences

- `wrangler` and `@cloudflare/vitest-plugin` are new development packages, and `frimousse` is a new package in HQ. It comes with a copied list of emoji from `emojibase-data`. All need the client's approval.
- Two places hold data about chats. HQ is in charge, the Worker follows, and the daily check repairs differences.
- Every flow in Messages has to answer "does this wake the database?". Reading and writing never do, except an event card on screen. Starting a chat, changing its people or details, blocking and reporting do, and they're rare.
- There's one more permission in HQ, "Manage chapter chats".
- Every new way of changing who holds a position, a group or an account type has to bring chapter chats in step, as it already does for dues tasks.
- HQ holds files it can't open or list by member, on purpose.

## Alternatives considered

- **One object for each chat and each member.** This was the plan until 2026-12-22, and is what Cloudflare advises. Rejected because objects telling each other things used 31% of requests and 52% of rows written on a busy day, and large groups had to go without unread counts and the last message's words.
- **Messages in HQ's own database, with Durable Objects only for live delivery.** One place for all data. Rejected because every message would wake the database and use its 1 GB.
- **Restoring by taking the whole object back in time.** Simpler. Rejected as the main way because every other chat would lose what was sent since.
- **Our own nightly copy of every chat.** Would make restoring simple. Rejected because it's a second store of private messages to protect, for something Cloudflare already keeps.
- **Discord's roles, with allow and deny for each channel.** Rejected because two settings that disagree are hard to explain. HQ already has groups and positions, and one setting for each thing says the same.
- **Adding people to an event's chat when they sign up.** Rejected by the client: joining is their choice.
- **`sendNotification` for every message,** or sending push from the Worker. The first wakes the database for each message. The second needs a second push sender and may pass 10 ms on the free plan.
- **Photos in HQ's own bucket.** Rejected because every photo would wake the database, and the system admin's Stored files page could open private ones.
- **An index for search, or our own emoji picker.** The first adds rows written to every message. The second is work `frimousse` has done.
- **Ably, Pusher or Vercel WebSockets.** Ably and Pusher: rejected by the client. Vercel closes connections after 300 seconds on Hobby.

## Client decisions

**2026-12-02** (the Decisions needed issue, questions 4 to 6): any two members can message each other, and members make groups and can block; only the people in a chat read it, and a reported message with the 10 before it goes to the executive board and admins; messages are kept 12 months.

**2026-12-21:** a full page and a small window on computers; Seen, reactions, "Typing…" and editing for 5 minutes; the email off unless turned on; a group as big as the chapter, with the limit a system setting; any emoji, photos and files, link previews, replies, mentions, search in a chat and a pinned message.

**2026-12-22:**

1. **When:** built as soon as there's capacity, off at launch.
2. **Also in the first version:** the green dot, pinning a chat, event cards, polls, muting for a while, archiving, deleting a chat for yourself, silent messages, and a card for any link that has one.
3. **The same people have one chat.** "There should never be duplicate chats with the same people in it."
4. **When someone writes:** an archived chat comes back unless it's muted.
5. **Event chats:** joining is a button, and a personal setting, off to start, joins by signing up. One chat for a series by default; the organiser can choose one for each date.
6. **Chapter chats** follow HQ's groups, positions and account types, with "some sort of permissions that are customizable, like in discord". The whole chapter's is one of them. Making and changing them is a permission of its own, "Manage chapter chats", which never lets anyone read.
7. **Someone added later** sees that earlier messages are hidden.
8. **A damaged chat** is restored: "if a chat is damanged, we want to restore it."
9. **Removing a reported message:** the executive board and admins can.
10. **Measuring:** how Messages works, with no tally of which sites are shared.

**2026-12-24:** private messages are part of the January 1 launch, switched on once they're finished and checked.

## Sources

Checked 2026-12-22:

- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/) and [rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [`workers.dev`](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) and [Workers roles](https://developers.cloudflare.com/workers/authorization/workers/)
- [WebSockets and hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/). On subprotocols: [MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/WebSocket), and [Cloudflare's note](https://developers.cloudflare.com/sandbox/previews/) that a browser closes a connection that asked for one and got none
- [Export database](https://developers.cloudflare.com/durable-objects/observability/export-database/), [its permissions](https://developers.cloudflare.com/workers/authorization/durable-objects/) and [30-day recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [Testing Durable Objects](https://developers.cloudflare.com/durable-objects/examples/testing-with-durable-objects/) and [usage numbers](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [frimousse](https://github.com/liveblocks/frimousse)
- [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)

Checked 2026-12-21 and not again: [changing classes](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/), [code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/), [HTMLRewriter](https://developers.cloudflare.com/workers/runtime-apis/html-rewriter/) and [emojibase](https://emojibase.dev/docs/datasets/). The WebKit report was read in search results only. `docs/services.md` has Ably, Pusher and Vercel WebSockets.
