# Private messages on Cloudflare Durable Objects

- **Status:** Proposed. Planned in December 2026 and built behind the feature switch `messages`. Building starts before launch, as soon as there's capacity and what it relies on is ready; launch work goes first. Switched off at launch.
- **Decided by:** tech lead, with the client's answers on who can message whom, who can read messages, how long they're kept, and what the first version includes (see "Client decisions")
- **Date:** 2026-12-02, rewritten 2026-12-21 after the screens were designed and Cloudflare's documentation was checked again

## In plain English

Members will be able to send each other private messages inside HQ, much like LinkedIn or Messenger. Messages arrive instantly when the other person has HQ open, and as a push notification when they don't. It runs on Cloudflare's free plan, so it costs $0. On a busy day we expect to use about half of the free daily allowance.

Messages are kept in Cloudflare, separate from HQ's main database, so the main database's 1 GB free limit and its limited awake hours stay for chapter records. HQ still decides who may message whom.

Any two members can message each other, and members can make groups, as big as the whole chapter unless the system admin sets a lower limit. Groups of more than 20 people work a little more simply, with no "Seen" or "Typing…", because telling everyone everything would use up the free allowance. Messages can hold any emoji, photos and files (up to 10 MB each), and a link shows a card with the page's title and picture. Members can react with any emoji, reply to one message, mention someone in a group, search inside a conversation and pin one message at its top. They can ask a quick poll, and an HQ event's link shows a card people can sign up from.

Only the people in a conversation can read it. If someone reports a message, that message and up to 10 before it go to the executive board and the admins. Messages are deleted after 12 months, and a deleted account's messages are deleted straight away. Their photos and files go with them.

## Context

- The client chose Durable Objects after comparing Ably, Pusher and Vercel WebSockets (`docs/services.md`).
- HQ runs on Vercel Hobby. Its functions stop after at most 300 seconds, so they can't hold a connection open all day.
- HQ's database is Neon Free: 1 GB, and about 13 awake hours a day (0004). Every message touching it would use up both. 0004 also rules out browsers calling HQ on a timer and outside services waking the database.
- About 150 members. Most will message one to one or in small groups.
- HQ already keeps files in Cloudflare R2, which is free up to 10 GB for the whole account, then billed (about 2 cents a GB a month). HQ's own route for files checks the database each time.
- The screens add what the first version of this record didn't count: a Messages bar on every desktop page, so nearly every open tab holds a connection; "Seen"; "Typing…"; reactions; and editing for 5 minutes.

Cloudflare's free plan, checked 2026-12-21:

- **Durable Objects, per day:** 100,000 requests, 13,000 GB-s of run time, 5 million rows read and 100,000 rows written. 5 GB stored in total. Only SQLite-backed objects.
- **Workers, per day:** 100,000 requests, with 10 ms of processor time each.
- The limits are per account and reset at 00:00 UTC (4:00 pm Pacific in winter, 5:00 pm in summer). Past one, operations "may fail with an error". The documentation doesn't give that error's exact text for Durable Objects.
- **What counts as a request:** opening a WebSocket, each call from one object to another, and each alarm. Messages coming in over a WebSocket count 20 to 1. Messages going out are free.
- Each row written counts, and so does each row deleted and each `setAlarm`. Every row updated in an index counts as another row.
- An object that's idle and able to hibernate isn't charged run time, even before it hibernates. Timers (`setTimeout`, `setInterval`) and the ordinary WebSocket API stop it hibernating.
- Since this record was first written: classes are declared with `exports` in the Wrangler file instead of `migrations`; new code reaches an object when it next sleeps (5 minutes at most), so a deploy no longer drops every connection; and the test tool is `@cloudflare/vitest-plugin`.

## Decision

### Shape

- **One Worker, `app-messages`,** in `workers/messages/`, in TypeScript. It's a package of its own, which Vercel's install leaves out, so HQ's own builds don't grow. What passes between browser, HQ and Worker is one set of zod schemas both sides import: `lib/messages/protocol.ts`.
- **One Durable Object per conversation** (`Conversation`): who's in it, its name, its messages, reactions, how far each person has read, and which people have it on screen (their `Inbox` says when that starts and stops). One object handles one request at a time, so messages have one order.
- **One Durable Object per member** (`Inbox`): their list of conversations with the last message and unread count of each, what they muted, their push devices, and their open connections.
- **One small object for the whole service** (`Space`), which knows how much space photos and files take up and the limit. The files are in R2; see "Photos and files".
- **One more small object** (`Presence`), which knows who has HQ open right now; see "Who's online".
- **One connection per tab,** from the browser to that member's own `Inbox`, using the WebSocket Hibernation API. Everything the member does in Messages goes over it, and the `Inbox` calls the `Conversation`. The browser never talks to a `Conversation`. (The first version of this record said both; this is the one to build.)
- The Worker keeps member ids and each member's display name (for push text). It has no email addresses, phone numbers or roles. The browser gets everyone's names, photos and positions from HQ once per tab (`GET /api/messages/people`, kept for an hour), so a list of conversations never queries the database.

```mermaid
flowchart LR
  A[Sender's tab] -- WebSocket --> IA[Sender's Inbox]
  IA -- call --> C[Conversation]
  C -- call --> IB[Each other person's Inbox]
  IB -- WebSocket --> B[Their tabs]
  IB -- signed call, when no tab shows it --> P[HQ: send a push]
  H[HQ actions and jobs] -- signed calls --> C
  H -- signed calls --> IA
```

### What's in the first version

What each part costs is its share of the free plan's daily requests on a busy day, from the table under "Staying inside the free plan".

| In the first version | Cost |
|---|---|
| One to one, groups, a list with unread counts, block, mute, report | About 5%, mostly delivering messages |
| Groups of more than 20, up to the whole chapter | About 6% for one busy chapter-wide group (10% of rows written) |
| Seen | About 6%, together with opening conversations |
| "Typing…" | About 5%, the first thing to drop if usage runs high |
| Reactions, editing for 5 minutes, deleting | About 1% |
| The green dot for who's online | About 5% (4% of rows written) |
| Polls | About 1% |
| Event cards | Nothing here; a card on screen asks HQ's database |
| Pinning a conversation to the top, and muting it for a while | Nothing to speak of |
| The small window on computers | About 1%, for the extra connections |
| Push, and an optional email each morning | Under 1%, and at most one email a day for each member who turned it on |
| Photos and files | Under 1%, and about 4 GB of R2 once a year's worth is kept, link pictures included |
| Link previews, any emoji, replies, mentions, search in a conversation, one pinned message | About 2% together |

| Later, if members ask | Why not now |
|---|---|
| Voice notes and video | Much bigger files, and something to play them |
| GIF search | Needs another service, which would see what members search for |
| Searching every conversation at once | Has to wake and read each conversation, which uses the daily allowance |
| Archiving, and marking as unread | Small, and the list is short at 150 members |

| Left out | Why |
|---|---|
| Calls | A different kind of service |
| Mentioning everyone | In a chapter-wide group it would be a push to 150 people each time. Announcements do that |
| Forwarding | Makes a private message easy to spread |
| "Last active" times | The dot says who's here now. A history of when people use HQ would feel like being watched |
| Channels | Not part of private messages |
| Accepting requests from strangers, as LinkedIn has | Everyone is in the same chapter. Blocking covers the rest |

### Sending, order and retries

1. The browser makes the message's id (a UUID), shows the message, and sends it.
2. The `Inbox` checks the sender may send and hasn't passed a limit, then calls the `Conversation`.
3. The `Conversation` checks the sender is in it, saves the message with the next number in the conversation and the server's time, and answers. A repeated id returns the first answer and saves nothing, so a retry never doubles a message.
4. In a group of up to 20, it then calls each other person's `Inbox` (larger ones: "Groups of more than 20 people"), which updates their list and count and passes the message to their tabs. If a call fails, the `Conversation` notes who is still owed it and tries again from its alarm.
   - A reaction, or an edit or deletion of an older message, goes only to people who have the conversation on screen. Everyone else gets it when they next open it. An edit or deletion of the last message goes to everyone, because their list shows its words.
5. The number orders messages. Clocks on members' devices never do.

Every change to a conversation (a message, an edit, a deletion, a reaction, a person added) raises its revision number. A browser that reconnects says the last revision it has and gets only what changed since. The list works the same way, per member.

- **No answer in 15 seconds:** "Not sent.", with Try again, which uses the same id.
- **Offline:** messages wait in the tab and go out in order on reconnecting. What was typed is kept in `sessionStorage`, so it's gone when the tab closes, and is cleared on signing out.
- **Reconnecting:** at once, then after growing, randomised waits up to 60 seconds, and only while the tab is visible. The first try after a tab becomes visible is immediate.
- **Reconnecting never keeps the database awake.** Only the first try asks HQ for a token straight away. After a failure the browser asks the Worker's `/v1/status` first, which doesn't involve HQ, and asks HQ for a token only once the Worker answers that it's working. While messages are paused it waits until `pausedUntil`. After 5 failed tries it stops and shows "Couldn't reconnect." with Try again. Coming back online starts the tries over, and being offline doesn't use any up. So a tab left open during an outage asks HQ for at most 5 tokens.
- **Keeping alive:** the browser sends `ping` every 45 seconds while visible, answered by `setWebSocketAutoResponse` without waking the object.
- **A connection older than 12 hours** is closed the next time the object wakes, and the browser signs in again.

### Groups of more than 20 people

There's no Cloudflare limit on a group's size. What matters is the daily allowance: delivered the way small groups are, one message to 150 people would write about 450 rows, so about 220 messages would use up the day for everyone. So a group of more than 20 people is **large**, and works like this:

- **On screen means a visible tab** with the group open. The browser says it left when the tab is hidden, and that it opened the group again when the tab is back, with the last revision it has.
- **People with it on screen** get each message at once (`pass`). Their `Inbox` hands it to those tabs and doesn't touch its list.
- **Everyone else is told once** that there's something new (`tell`). The `Conversation` keeps a mark for each person, the message's number and the time, and doesn't tell them again until they've opened the group, or 3 hours have passed. Leaving the group clears the mark, so the next message tells them again. Being told is what can start a push, so a large group also sends far fewer of those.
- **Nobody misses the last message.**
  - A `pass` that fails, or finds no visible tab, becomes a `tell` for that person straight away.
  - Leaving, a closed connection included, tells the `Conversation` how far they read. If there's something newer, it tells them then. If that call fails, the `Inbox` tries it again from its alarm.
  - A phone that loses signal may not close its connection. So after a `pass` the `Inbox` sets its alarm for 2 minutes later, one for however many messages come in between. If the tab's last `ping` (or its connecting, if it hasn't sent one) is more than 2 minutes old, the `Inbox` closes that connection and leaves the group for it, as above. If it's newer than that but older than the last message, the alarm is set again. A tab that keeps pinging is never closed.
- **Late or repeated calls do no harm.** `tell` carries the message's number, and the `Inbox` ignores one the member has already read past. The mark is saved before the call. The answer changes the mark only if it's still the same one, so an old answer can't silence a newer message. If a `tell` is ignored and a newer message has come since, the `Conversation` tells them again with the newest one. A restore clears every mark, because it brings old ones back.
- **Someone they blocked** doesn't cause a "New messages". `tell` carries who wrote since the member last read, and the `Inbox` ignores it if they blocked all of them. Mentions are judged one by one (see "Mentions"). Then the mark is cleared, so the next person's message tells them.
- **A `tell` that fails** is tried again from the alarm, like any delivery, with the newest message's number and everyone who has written by then.
- **The list never shows a large group's words,** only "New messages" or its size. So an edit or a deletion of the last message has no lists to correct. A new name reaches people with the group on screen at once, and others when they're next told or open it.
- **No Seen and no typing.** The browser doesn't report either, and the `Conversation` drops them. How far a member has read is kept in their connection, saved in their own `Inbox` at most once a minute while they're in the group, and goes to the `Conversation` only with the call that says they left.
- **Crossing 20,** either way, takes effect with the state HQ sends. The `Conversation` tells every `Inbox` once. Going above, the list entry drops the last message's words. Going back to 20 or fewer, each entry gets its unread count, worked out from how far that person had read when they last left, and the last message's words only if they were in the group when it was written. Seen starts from the same numbers.

20 is fixed in the code. It's where the cost changes, not a choice for the chapter.

**The limit on a group's size** is a system setting, "Everyone in the chapter" to start, or a number from 3 to 500. HQ checks it when people are added. Lowering it removes nobody. 500 is a ceiling in any case: a call on the free plan can make 1,000 calls to Cloudflare's own services, and telling a group takes one for each person. The ticket proves on the preview copy that calls between objects count under that 1,000 and not under the 50 for outside addresses. If they don't, the `Conversation` tells and passes to 40 people at a time from its alarm, so a message takes a second or two to reach everyone looking.

**Everyone in the chapter** can be chosen in one step. HQ works out who that is and leaves out, without naming them, people who can't be messaged, who have a block either way with whoever is adding, or who were in the group and left or were removed. A group made this way without a name is saved with the name "Everyone in the chapter". People who join the chapter later aren't added on their own: that would be a channel.

### Signing in to the Worker

- The browser asks HQ for a token (`POST /api/messages/token`) each time it connects. HQ finds the member as every action does (`getActor`), which looks the session's row up, so an ended session, a removed member or one who must set up two-step sign-in gets no token. Then it checks the `messages` switch. A browser told that nobody is signed in stops trying and says so on the page.
- The token is signed with HMAC-SHA256, lasts 60 seconds, and carries the member's id, display name, whether they may send, whether they show Seen, when it was made, and the address of the HQ that made it. It's checked with Web Crypto, so there's no token package.
- It travels in the `Sec-WebSocket-Protocol` header, never in the address, so it stays out of logs. The Worker also refuses a connection whose `Origin` isn't the address in the token. HQ takes that address from its own settings, never from the request, so previews work without a list of their addresses. On a preview that setting is Vercel's own `VERCEL_URL`, the address the preview comment links to.
- **Whether they may send and show Seen** come from the `Inbox`'s own numbered state (below). The token's values are used only while the `Inbox` has no state yet, so a token made just before sending was turned off can't bring it back.
- **Ending access:** removing or deleting a member, changing or resetting a password (an officer's forced reset included), finishing two-step setup, and turning the switch off for someone each queue an outbox job that tells the Worker to close that member's connections, with the time it happened. The `Inbox` keeps that time and refuses any token made before it or in the 5 seconds after, so one made just before can't be used. HQ gives no new token without a valid session. A browser that's still signed in connects again by itself. Signing out on one device closes the connections of every tab in that browser. A member who is newly required to set up two-step sign-in keeps a connection that's already open, for 12 hours at most: it's still the person who signed in, and the next connection is refused.
- **Calls between HQ and the Worker** are signed with a second secret over the method, path, time and a hash of the body, and refused after 5 minutes. Both secrets can hold two values, the current and the next, so either can be changed without stopping messages.

### Who may message whom

- **HQ is in charge of who is in a conversation.** Starting one, adding, removing, leaving, renaming and blocking are HQ actions. HQ's database keeps each conversation's people, never its messages.
- An action saves its change, then tells the Worker straight away, with a 5-second timeout. The same change is also queued in the outbox, so it still arrives if that call fails. Ending access and a member's state are sent the same two ways. Previews have no QStash, so there only the first way works.
- HQ always sends the conversation's whole current state with a version number. The Worker ignores a version it already has or an older one, so calls can repeat or arrive out of order.
- **A member's state** works the same way: whether they may use messages and may send, whom they blocked, their Seen and online choices, push devices, push choice and the app's name (a push's title; a new name arrives with the daily check). It has no version column of its own. The job takes the next number from a database sequence first, then reads the current state, then sends both. Every change queues its own job, so the newest state always has the highest number, and a late retry can't undo a block or turn sending back on.
- **Blocking.** A one-to-one with a block either way takes no messages. The one blocked gets the same answer as for anyone who can't get messages. They may still guess, as in any messaging app; HQ never confirms it. In a shared group nothing changes for the others: the blocker's own `Inbox` marks those messages hidden and sends no push for them.
- **Removed from the chapter:** they leave their groups, and their one-to-ones take no messages. The change raises the version of each of those conversations in the same transaction, and the job sends every one's new state. Restoring them reopens the one-to-ones the same way.
- **People who don't have the switch** (while it's on for some people) or can't sign in can't be added.

### Reactions, editing, deleting, Seen and typing

- **Reactions:** one per person per message, any emoji. The `Conversation` accepts exactly one emoji (`^\p{RGI_Emoji}$` with the `v` flag), so a reaction can't carry text.
- **Editing:** the `Conversation` allows it for 5 minutes by its own clock. It keeps earlier wording for reports only.
- **Deleting:** at any time. The text goes from every list and screen at once. The `Conversation` keeps it for 14 days for reports only, then erases it. Without this, someone could threaten a person and delete it before it could be reported.
- **Seen:** the `Conversation` keeps how far each person has read. When someone reads, it tells only the people whose own last message was just read, if they have the conversation on screen, because Seen shows only under your own last message. A tab reports reading at most once every 3 seconds. One preference turns off Seen and typing, both ways, and it's the `Conversation` that leaves them out, not the browser.
- **Typing:** never stored. Sent at most every 8 seconds, only to people who have the conversation open, and forgotten after 12.

### Who's online

A member is online while HQ is open in a tab that's on their screen, on any page.

- **Knowing it:** the `Inbox` already knows which tabs are visible. It tells `Presence` when the first one appears and when the last one goes. Each visible tab says it's still there every 10 minutes, and `Presence` leaves out anyone not confirmed for 15, so a phone that lost its signal doesn't stay green. There's no timer or alarm, so everything can sleep.
- **Showing it:** nobody is sent a change. The browser asks when Messages or its window opens, then once a minute while it's visible. So the cost follows the people looking, not the number of people times their friends, and a dot can be a minute behind.
- **Who can see it:** any member with Messages, because any two can message each other. Never between two people when either blocked the other, and one setting turns it off both ways, as with Seen. Hiding always goes through: taking someone off, or passing on a new block while they're on the list, isn't stopped by the daily limits and is tried again from the `Inbox`'s alarm if it fails. The `Inbox` remembers whether it put them there, so it takes them off once and not over and over. Groups of more than 20 don't show it.
- **Nothing is kept:** `Presence` holds only who's online now, and the row goes when they leave (a dropped connection's row is cleared the next time anyone asks). No history, and none of it in logs or reports.
- **If it fails,** there are no dots and everything else works. On a very busy day, showing who's online stops with typing and Seen; taking someone off never does.

### Photos and files

They're in a private R2 bucket of their own, `hq-messages` (`hq-messages-dev` for previews), which only the Worker can reach. HQ's own bucket needs a `stored_files` row for every object, which would wake the database for every photo, and the system admin's Stored files page can open what's in it. So this bucket is an exception to that rule, as backups are: the `Conversation` keeps the record.

1. **Asking.** The browser makes photos smaller first, as HQ does everywhere, which also removes their location. It sends `attach` with an id, name, type and size. The `Inbox` checks that the member may send and is under 30 a day. The `Conversation` checks they're in it and that it takes messages, then asks `Space` for room. `Space` is one small object for the whole service that knows the total kept and the limit.
2. **Uploading.** The answer is a signed address for that one file, good for 10 minutes. The signature covers that it's for uploading, and the file's size, type and name, so an address for looking can't be used to upload. The browser sends the file to the Worker, which checks the signature and that the size is exact, reads the first bytes to check they fit the type, and passes the rest straight to R2 without holding it in memory. An address can't replace a file that's already there, or one whose message was deleted: it's refused while the file is in either place, and has run out long before it's erased. The Worker looks again after writing, so a slow second upload can't slip in while the message is being deleted. Cloudflare's own record of each call is off, because it would keep these addresses.
3. **Sending.** `send` names the files. The `Conversation` checks that they're this sender's, not used yet, and really in R2.
4. **Looking.** Each message arrives with signed addresses for its files. They work for 12 to 24 hours, ending at fixed times so the browser's cache is used. Looking involves neither HQ nor an object. An address is like the picture itself: someone who copies one can pass it on, as they could a screenshot. A photo's Download has its own signed address, because browsers open a photo from another site's address instead of saving it. Browsers ask for new ones when theirs run out.

- **What's allowed:** photos as WebP or JPEG, 5 MB after they're made smaller; PDF, `.docx`, `.xlsx` and `.pptx` up to 10 MB; 10 in a message. Older Office files and the kinds that hold macros are refused, and so are SVG, HTML and video. Everything except photos is sent as a download, with `nosniff`. Files aren't checked for viruses, and the screens say so.
- **The space limit** is a system setting, 5 GB to start. When it's used up, `attach` is refused and text goes on. HQ sends the limit to `Space`, and once a day asks for the real total, which the Worker gets by listing the bucket. That corrects `Space`, and is added to HQ's own file storage meter, because both share the 10 GB.
- **Deleting a message** moves its files at once to a place no address points to, for the same 14 days, then erases them. Files also go with their message at 12 months and with a deleted account. An upload that was never sent goes after a day. The `Conversation` removes the file from R2 first and its record second, so a failure is tried again.
- **Reports:** the files in the reported message and the 10 before it are copied for the report, from the `Conversation`'s alarm, 20 at a time. None of them is erased until it's copied. HQ asks the Worker for addresses when someone opens the report, and has the copies deleted with it.
- **Strays:** when the daily check reaches a conversation, the `Conversation` lists its files in R2 and deletes any older than a day with no record. The daily total also lists the reports that have copies, and HQ deletes those of reports it doesn't have, once they're more than a day old, so a report being saved keeps its copies.
- **R2 can't go back in time.** A conversation restored to an earlier moment says "This photo is no longer available." where a file has gone since.

### Link previews

After it has answered the sender, the `Conversation` reads the first web address in the message, saves the page's title, site, description and a copy of its picture (in the bucket above, and counted there), and sends the card to people with the conversation on screen, like a reaction. If it can't, there's no card and nobody is told. It isn't tried again. Just before saving, it checks that the message is still there with that address in it; if not, nothing is kept.

- **Privacy:** the site sees one visit from Cloudflare, with nothing that names the member or the conversation. Nobody's browser loads anything from it. The site may learn that the visit came from HQ: Cloudflare adds a `CF-Worker` header naming the domain a Worker belongs to, and it can't be taken off. The privacy notice says so.
- **Pictures are kept 90 days,** then the card shows without one. They'd otherwise use more space than members' own photos and files.
- **Safety:** the same rules as HQ's own reader (`server/links/`): `http` and `https` on their usual ports, no addresses given as numbers, none of HQ's or the Worker's own, 3 redirects with each one checked, 5 seconds, the first 1 MB of the page, and a picture of up to 2 MB that is really a JPEG, PNG or WebP. A Worker can't reach a private network. The page is read with `HTMLRewriter`, which is part of Workers, so there's no package.
- HQ's reader isn't used, because it would mean a call to HQ and its database for each link.

### Emoji

The picker on computers, and for reactions, is `frimousse`: 0 dependencies, MIT, no styles of its own. It normally loads its list of emoji from another company's address, so HQ serves its own copy of the two English files (from `emojibase-data`, MIT, copied and not installed). They load only when the picker opens. Phones use their own keyboard for writing.

### Event cards

A message with an HQ event's address holds only the address. The browser sees that it's an event's and asks HQ about it (`GET /api/messages/events`), and HQ answers with what that member may see now. So the Worker never learns about events, a card shows the event and not a copy of it, and someone who can't see the event gets nothing but the link.

- **This is an exception to "reading messages never wakes the database".** A card is read when it comes on screen (all of those on screen in one request) or when the member comes back to the tab, and the tab keeps each answer for 5 minutes, so scrolling past it again asks nothing. Only a try at signing up reads it sooner. Nothing repeats on a timer, so 0004's third rule holds and a window left open doesn't keep the database awake. The spots can be a little behind, and signing up checks again. The alternative, a copy of the event kept in the message, would show old times and spots, and would show it to people who may not see it.
- Signing up is the event page's own action, with all its checks.

### Polls

A poll is a message whose text is the question, with its options beside it.

- **Votes** are rows in the `Conversation`, one for each option a person chose. A vote sends everything the member now chooses, not a change, so one that's repeated does no harm. A browser has one vote for a poll on its way at a time and then sends only the newest choice, so an old one tried again can't undo a newer one. From two tabs, the last to arrive counts, and both show it.
- **Voting and seeing who voted** make the same check as loading a message: the member is in the conversation, the poll isn't from before they were added, and it isn't deleted.
- **Who sees them:** everyone in the conversation, names included, and the screen for making a poll says so. A secret vote would still be readable by whoever runs the Worker, so HQ doesn't offer one.
- **Delivery** is like a reaction's: only to people with the conversation on screen. In a group of more than 20 people, votes are passed on together, at most once every 5 seconds, from the alarm. Otherwise 100 votes with 20 people looking would take 2,000 calls.
- A poll and its votes are deleted with the message, and a person's votes with their account. A report has the question and options, not the votes.

### Replies, mentions, search and the pinned message

- **Replies:** a message keeps the number of the one it answers, never a copy of its words, so deleting the original empties every quote. What the quote says is worked out for each person: someone added later gets "An earlier message", not words from before they were in the group. The `Inbox` hides a quote from someone the member blocked.
- **Mentions,** in groups: `send` lists the members named and where. The `Conversation` keeps only people in the group, 10 at most. A mention gets past the two waits other messages have: the 5 minutes between pushes, and the 3 hours between `tell`s in a large group. Muting and blocking still stop it. In a large group that means one extra `tell` for each person named, and it counts towards the sender's limit. Every `tell` carries all the mentions that person hasn't read, each with who wrote it, so one that got lost arrives with the next, and the `Inbox` can drop those from people they blocked. It remembers the newest one it has handled, so nobody is pushed twice. A `tell` sent only because of a mention changes nothing when no mention in it is left to handle: no push, no change to the list, and the 3 hours run on from where they were. People with the group on screen get the mention with `pass`, like any message. Deleting a message takes its mentions out.
- **Search:** the `Conversation` looks through its own messages and file names, the newest 20,000 of them, for the words typed (100 characters at most). It compares them in code, because Cloudflare limits SQLite's `LIKE` to 50 bytes and it ignores capitals only from A to Z. No index: rows read are the one allowance with lots of room (5 million a day), and an index would write more rows for every message. It answers with the newest 50, never deleted messages, ones from before the member was added, or ones from people they blocked, and says how many rows it read. A member can read 300,000 a day this way, 6% of the allowance, so one person can't use it up.
- **Going to a message** (from a quote, a result or the pinned message) loads 25 messages on each side of it, then more in either direction.
- **Pinned message:** one number in the `Conversation`'s state. Anyone in the conversation can change it; in a group of more than 20, only the person who can remove people, whom HQ already names in the state it sends. It isn't sent to someone added after it was written.

### Notifications

**Muting** is a time in the member's `Inbox` (or "for good"), compared with the clock when a message arrives. Nothing has to run when it ends. "Until tomorrow" is 8:00 AM in the chapter's time zone, worked out by the browser with HQ's own date functions. A group of more than 20 people tells each person only once in 3 hours, so being told while muted would use that up. So a muted `Inbox` answers a `tell` with when the mute ends, and the `Conversation` tells them again from then on, or after 3 hours, whichever is first. Unmuting by hand clears the mark. That call is tried again from the `Inbox`'s alarm if it fails, and carries the `Inbox`'s revision, as the answers do, so an older one can't undo a newer one.

HQ's `sendNotification` isn't used for each message: it writes to the database, so every message would wake it (0004), and messages have their own list and count.

- **Push:** the `Inbox` holds the member's push devices and choice, sent by HQ whenever they change. Each connection says which conversation its tab has on screen. When a message arrives and none of their tabs is visible, it waits 10 seconds, then makes a signed call to HQ (`POST /api/messages/push`) with the devices and who wrote. That route sends with `web-push` and **never touches the database**. Encrypting a push could go past a Worker's 10 ms, and this way there's one push sender.
- At most one push per conversation in 5 minutes. A push replaces the last one from the same conversation, and alerts again. It says who wrote, never what.
- The route answers with the devices that are gone. The `Inbox` stops using them and remembers them until the daily check sends that member's devices again. It answers with the ones that are gone, and HQ deletes them then, while the database is awake anyway.
- **This is an exception to [0005](0005-background-jobs.md),** which sends everything outside HQ through the outbox. The outbox is in the database, so using it would wake the database for every message. The cost is that a push that fails isn't tried again. The message itself is safe, and still shows as unread.
- **The daily email** (off unless a member turns it on): the 6:00 am sweep asks the Worker which of those members have unread messages they haven't been emailed about, and queues one email each. Only once those are queued does it tell the Worker they were, so a failure on the way means the email goes the next day, not never. One email a member a day, by its key.
- **Reports** use `sendNotification`, as they're rare and belong on the notifications page.

### Reports

1. The browser calls an HQ action with the conversation, the message, a reason and a note.
2. HQ asks the Worker for the message and up to 10 before it. The `Conversation` answers only if the reporter is in it, and only with messages the reporter could see.
3. HQ saves the copy, with earlier wording of edited messages and the names of any photos and files (see "Photos and files" for the files themselves), and notifies the executive board and admins, except the person reported. If the Worker can't be reached, nothing is saved and the reporter is told to try again.

- Only the executive board and admins open reports, never one about themselves, and the audit log records each opening. Those entries name nobody in the report and link to nothing, and the person it's about doesn't see them, in the log or its download.
- A photo in a report stays hidden until the person reading chooses to see it.
- They can **turn off sending** for a member: that member can read but not write, attach, react, edit, pin or start conversations.
- Reports are deleted 12 months after they're made. They're the one copy that outlives a deleted account or message.

### What HQ records about messaging

The audit log records report openings, closings and turning sending off or on. It doesn't record starting a conversation, adding people, blocking or leaving: that would show officers who talks to whom. These actions pass `audit` nothing to write, which is an exception to "every action writes one audit row".

Message text is never logged, by HQ or the Worker, and session recordings mask everything in Messages, as they mask all text.

### Deleting after 12 months, and deleted accounts

- Each `Conversation` has one alarm, set for the earliest thing it has to do: a message turning 12 months old, a deleted message turning 14 days old, a link's picture turning 90 days old, an upload not sent within a day, a report's files to copy, votes to pass on, or a delivery to retry. An empty conversation tells its Inboxes to drop it.
- **A deleted account:** an outbox job tells each conversation they were ever in to erase their messages, files, reactions and earlier wording, then erases their `Inbox`. It retries until every one has answered. In HQ their rows say "Former member".
- **A daily check** in the 6:00 am sweep covers a seventh of conversations a day: it compares versions, sends HQ's state again where they differ, and deletes conversations that have been empty for 12 months from both sides. It also sends every member's push devices and choices again, so a missed change lasts a day at most.

### Limits against abuse and mistakes

| Limit | Value | Kept by |
|---|---|---|
| Messages a member can send | 30 a minute, 500 a day | `Inbox` |
| Reactions, votes, edits, deletions, pins, muting, and pinning a conversation to the top | 30 a minute, 500 a day | `Inbox` |
| Photos and files | 10 in a message, 30 a day, 10 MB each | `Inbox`, `Conversation` |
| Space for all photos and files | the system setting, 5 GB to start | `Space` |
| Link previews | 100 a day | `Inbox` |
| Mentions | 10 in a message | `Conversation` |
| A poll | 10 options of 80 characters, a question of 200 | Browser, `Conversation` |
| Searching | 200 searches or 300,000 rows read a day, whichever comes first | `Inbox`; the `Conversation` answers with how many it read |
| People reached by anything a member does (messages, changes, Seen, typing), added up | past 2,500 a day typing, Seen and who's online stop; everything stops at 5,000 a day (250 messages in a group of 20, or 33 in a group of 150 with everyone looking) | `Inbox`; the `Conversation` answers with how many it reached |
| What one conversation uses, over everyone in it | a quarter of the day's requests or of its rows written, 25,000 of either, whichever comes first. That's about 380 messages in a group of 20 (65 rows each), about 160 in a group of 150 with everyone looking, and far more when few are. Then nobody can write there until 00:00 UTC, and everything else goes on | `Conversation`, which counts its own rows and 3 for each delivery or 7 for each `tell` |
| Length of a message | 2,000 characters | Browser, `Inbox` |
| Size of anything sent over the connection | 16 KB | `Inbox`, which closes the connection |
| Anything sent over the connection | 120 a minute, then it's closed | `Inbox` |
| Calls one member's `Inbox` makes to conversations and `Presence` | past 2,000 a day it drops typing, Seen and who's online; past 4,000 it stops until 00:00 UTC. Taking the member off who's online, or passing on a new block while they're on it, always goes through | `Inbox` |
| Connections per member | 10; the oldest is closed | `Inbox` |
| Conversations pinned to the top | 5 | `Inbox` |
| New conversations a member can start | 20 an hour | HQ |
| People in a group | the system setting, 500 at most; checked with the conversation's row locked | HQ |

A busy group of 20, all looking at it, costs about 60 requests a message: 1 to send, 19 to deliver, 19 reads, and 19 to tell the sender.

Together these keep any one member to about 15% of the day's requests and 35% of its rows written, and any one conversation to 25% of either. They're there for mistakes, broken code and ordinary abuse. They don't stop a deliberate flood by several people, or by someone outside who calls the Worker's public address over and over. That would pause messages until the reset, and nothing else in HQ. The answer is to turn off sending for those members, or turn the switch off.

### Staying inside the free plan

An estimate for a busy day, not a measurement: 100 members, 1,500 messages in conversations of 2.5 people on average, and one group of 150 with 100 messages, 20 people looking at a time.

| What | Requests a day | Rows written a day |
|---|---|---|
| Connections (1,500, reconnecting included) | 1,500 | few |
| Messages, each reaching everyone (1 + 1.5 calls) | 3,800 | 19,000 |
| Opening and leaving conversations, reading and Seen | 6,000 | 9,000 |
| Typing | 4,600 | 0 |
| Who's online | 4,800 | 3,800 |
| Reactions, edits and deletions (500) | 1,300 | 2,000 |
| Alarms for push and clean-up | 800 | 800 |
| HQ's calls and the daily check | 600 | 400 |
| Deleting messages after 12 months | few | 4,800 |
| Photos and files (40), link previews (50) | 250 | 900 |
| Mentions (100), searches and going to a message (150) | 250 | 700 |
| Polls (3, one of them in the group of 150 with 100 votes) | 1,000 | 500 |
| The group of 150 | 5,900 | 10,300 |
| **Total** | **about 31,000 (31%)** | **about 52,000 (52%)** |

- **Who's online:** 1,500 visits, each told twice (3,000 requests and rows), half of them still there after 10 minutes (750 of each), and 100 members with Messages on screen for 10 minutes, asking once a minute (1,000 requests).
- **Polls:** 100 votes over several minutes take 100 requests and, passed on together about 40 times to 20 people, 840 more. Each vote writes about 4 rows, and each time they're passed on, 1.
- **Rows for one message,** about 12: 4 in the `Conversation` (the message, its two indexes, the revision), 3 in each of 2.5 inboxes (the conversation's row, its index, the revision), and 1 for the sender's count.

- **The group of 150:** 100 messages sent (100 requests, 500 rows); 2,000 passed to people looking; each person told about 6 times (900 requests, 900 more for push alarms, 7 rows each); 500 visits (1,000 requests, 5 rows each); 1,000 alarms that check a tab is still there (1 row each). A second group as busy adds the same again, so about 4 more fit.
- **Photos and files, in R2:** about 9 MB on an ordinary day, so about 3.3 GB after a year, when the oldest start to go. That's 30 photos of 250 KB and 10 files of 1 MB on a busy day, and half that on others. Link pictures add about 0.7 GB (50 of 300 KB on a busy day, half that on others, kept 90 days), so about 4 GB in all. Reads and writes stay under 1% of what's free each month.
- Rows read: about 500,000 (10%), searches included. Run time: under 5%, at about 50 ms a request.
- The Worker itself: about 3,500 requests a day (4%), uploading and looking at photos included.
- Stored: about 300 MB a year with every conversation's and inbox's own overhead (6% of 5 GB). It stops growing after 12 months.
- Typing is the largest avoidable part, so it's the first thing to drop if the numbers turn out higher. A load test before switching on replaces these estimates with measured ones.

**Watching it:** the 6:00 am sweep reads the day before's usage from Cloudflare's GraphQL Analytics API and shows it on the System page with the other meters, under the name "Messages". The alert starts on, at 60% and 80% of any limit (a busy day is expected to pass 50%), to the system admin and the advisor. Cloudflare's numbers arrive late and are sampled, so this warns of a trend; it doesn't catch a sudden spike.

**If the free plan stops being enough:** Cloudflare's paid plan is $5 a month for the account and has no daily cut-off. It includes 1 million requests and 50 million rows written a month. Our busy day, every day, would be about 930,000 and 1.6 million, so the bill should stay at about $5. More requests are $0.15 a million. R2 is billed apart on either plan: 10 GB free, then $0.0185 a GB a month from 2027. Moving is a choice in Cloudflare's dashboard, not a change to the code, and it's the client's to make.

**Past a limit:** the Worker treats a refused operation as paused, and the browser shows when messages come back, in the chapter's time zone. A browser that can't connect asks the Worker's `/v1/status`, because a failed WebSocket doesn't say why. To answer, the Worker makes one small write in one fixed object, at most once a minute. The limits ticket finds the exact error by using up a day on the preview copy, before anyone uses messages; until the Worker recognises an error as the limit, members see "Couldn't load your messages." The rest of HQ is unaffected.

### Running it

- **Local:** `wrangler dev` runs the Worker and its objects on the engineer's computer, with no Cloudflare account and nothing counted against the limits. HQ finds it through `MESSAGES_URL`.
- **Tests:** the Worker's own tests run in Cloudflare's runtime with `@cloudflare/vitest-plugin`, which can also run an alarm on demand and put an object to sleep. End-to-end tests run HQ against `wrangler dev` with two browsers. Both run in CI only when messages code changed, plus in the merge queue.
- **Two copies:** `app-messages` for production and `app-messages-dev` for previews, each with its own secrets and data. Each has its own bucket. They share the account's daily limits, so load tests run locally, never on either. The one exception is finding the limit's error, once, before members have messages. The preview copy sends no push, because it can't tell which preview to call; push is tested locally and in production by the testers.
- **Deploying:** a GitHub Actions job runs on `main` when `workers/messages/` or the shared schemas change. The Worker goes first and accepts what the current HQ sends, so a change to what they say to each other is added first and removed in a later release.
- **Changing a class** (adding, renaming or deleting one) is deployed on its own, because Cloudflare can't roll back across it.
- **Changing an object's tables:** each object brings its own tables up to date when it wakes, inside `blockConcurrencyWhile`. Changes only add, so old code still works after a rollback.
- **Rolling back:** the switch comes first. Turning `messages` off hides everything and stops tokens within a minute, and nothing is deleted. The Worker's code goes back with `wrangler rollback`.
- **Recovering a conversation:** any object can go back to any moment in the last 30 days. A developer runs a script for one conversation:
  1. It saves in HQ's database that the restore has started, then tells every person's `Inbox`. Until the last step the inboxes refuse to read or write that conversation and ignore anything it sends, and HQ refuses to change or report it. Restoring replaces everything inside the `Conversation`, so the mark can't be kept there; every member reaches it through their `Inbox`, so nothing gets past.
  2. It reads what must not come back or go backwards (the messages deleted or edited since that moment, and the current message and revision numbers) and saves it in HQ's database, as numbers with no text. If it can't read them, it undoes step 1 and restores nothing.
  3. It restores the object, then deletes those messages again (edited ones too, because their new words can't be brought along), erases accounts deleted since, sets both numbers past the old ones, and has HQ send the current people.
  4. It sends the list entries again, opens the conversation in the inboxes, and clears what it saved.

  If it stops partway, the conversation stays closed, and running it again carries on from the saved step.

  Messages sent after that moment are lost, so this is for real damage only. Messages aren't in HQ's nightly backup, because they aren't chapter records.
- **What "erased" means:** erased text is gone from HQ and the Worker at once, but stays in Cloudflare's recovery history for up to 30 days. Only someone who can deploy the Worker could reach it. The privacy notice says so.
- **Address:** the free `workers.dev` address to start. HQ's content security policy names it, and moving to `messages.aposdsu.org` later changes one environment variable.

### Other choices

- **HQ's content security policy** lets pages load photos from the Worker's address and upload to it.
- **Not end-to-end encrypted.** Cloudflare encrypts stored data, but whoever runs the Worker could read messages. End-to-end encryption would rule out reports, and it's a lot of work for a student-run app. The privacy notice says this plainly.
- **Leaving Cloudflare:** Cloudflare's own tool exports an object's database. HQ doesn't get a button that exports everyone's messages, because nobody should be able to read them.

## Consequences

- Students maintain a second, small app in this repo, with its own deploy. `wrangler` and `@cloudflare/vitest-plugin` are new development packages, and `frimousse` is a new package in HQ itself. All three need the client's approval.
- Two places hold data about conversations. HQ is in charge, the Worker follows, and the daily check repairs differences.
- Every table and flow in Messages has to answer "does this wake the database?". Reading and writing messages never does, except an event card on a member's screen. Starting a conversation, adding people, blocking and reporting do, and they're rare.
- On a very bad day, messages can be paused until 4 or 5 pm Pacific.
- HQ holds files it can't open or list by member, on purpose. A question about one goes through a report.
- The unread count appears a moment after a page loads, once its connection is open.

## Alternatives considered

- **Messages in HQ's own database, with Durable Objects only for live delivery.** One place for all data and one backup. Rejected because every message would wake the database and use its 1 GB.
- **The browser connecting to each conversation as well as its inbox.** Saves a call per message, but opens a connection for every conversation viewed and needs a token that names conversations. Rejected: more to get wrong for a small saving.
- **`sendNotification` for every message.** The same path as everything else. Rejected because it wakes the database for each one.
- **Sending push from the Worker.** One call fewer. Rejected because it needs a second push sender and may pass 10 ms on the free plan.
- **Erasing a deleted message at once, for reports too.** Simpler to explain. Rejected because it lets someone delete a threat before it's reported.
- **Delivering to large groups the same way as small ones.** Simpler, with Seen and the last message in the list. Rejected because about 220 messages a day in one chapter-wide group would pause messages for everyone.
- **Keeping groups at 20.** Rejected by the client, who wants the whole chapter to fit.
- **Photos and files in HQ's own bucket.** One place, and pages that already exist. Rejected because every photo would wake the database, and because the system admin's page could open private ones.
- **Uploading straight to R2 with its own signed links.** Skips the Worker. Rejected because it needs another set of keys, and nothing would check the file before it's stored.
- **Reading a link in the sender's or the reader's browser.** Other sites don't allow it, and it would tell them who looked.
- **An index for search** (SQLite's FTS5). Faster on very long conversations. Rejected because each message would write several more rows, the allowance we're closest to.
- **Our own emoji picker.** No package. Rejected because keyboard use, skin tones and search are all work that `frimousse` has done.
- **Ably or Pusher for live delivery.** Also $0, with fewer moving parts. Rejected by the client in favour of Durable Objects.
- **Vercel WebSockets.** Rejected: connections close after 300 seconds on Hobby.

## Client decisions

**2026-12-02** (the Decisions needed issue, questions 4 to 6):

1. **Who can message whom:** any two members, and groups members make themselves, up to 20 people (changed on 2026-12-21, below). Members can block someone. A blocked member can't start a one-to-one with the person who blocked them, or add them to a group.
2. **Who can read messages:** only the people in a conversation. A reported message and the 10 before it go to the executive board and admins, and the audit log records each time someone opens a report.
3. **How long messages are kept:** 12 months. When an account is deleted, its messages are deleted from every conversation.

**2026-12-21,** while the screens were designed:

4. **On computers:** both a full page and a small window on every page, "like LinkedIn".
5. **In the first version:** Seen, reactions, "Typing…", and editing a message, "maybe within 5 minutes".
6. **Email about unread messages:** off unless a member turns it on.
7. **How big a group can be:** "do the whole chapter, then have the group limit as a system setting". This replaces the limit of 20.
8. **Emoji, photos and files:** "can we also have emoji support and reactions? like imessage?" and "can we also send photos and files in the messages as well?". This replaces six fixed reactions, and text and links only.
9. **Link previews:** asked for, with HQ's service reading the page once.
10. **Also in the first version:** replies, mentions, search inside a conversation, and a pinned message.

**2026-12-22:**

11. **When it's built:** "we can do private messaging developement as soon as we have capacity and all designs and features are ready". This replaces waiting for a milestone 4 that's on schedule, or Spring.
12. **Who's online:** "lets put in the green dot for now. that is useful to see who is online or not" (question 61). This replaces leaving it out.
13. **Pinning a conversation** to the top of your own list: asked for the same day.
14. **Event cards, polls, and muting for a while** (question 62): yes to all three. Polls had been left for later.
15. **On phones,** Messages is a tab at the bottom: "Chat should be added to the bottom nav for mobile". This replaces an icon in the app bar.

**Waiting for the client's agreement with this plan:** groups of more than 20 people have no Seen or "Typing…", and the list says "New messages" and not the words; the executive board and admins can turn off a member's sending; a deleted message is kept out of sight for 14 days for reports; the three new packages; and the limits on photos and files (10 MB each, 5 GB in all to start, not checked for viruses). Erased messages also stay in Cloudflare's own recovery history for up to 30 days, which HQ can't turn off.

## Sources

Checked 2026-12-21:

- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) and [limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [WebSockets and the Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [When an object sleeps](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)
- [Error handling](https://developers.cloudflare.com/durable-objects/best-practices/error-handling/)
- [Changing classes](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) and [how code updates reach objects](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)
- [SQLite storage and 30-day restore](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [R2 from a Worker](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/) and [HTMLRewriter](https://developers.cloudflare.com/workers/runtime-apis/html-rewriter/)
- [frimousse](https://github.com/liveblocks/frimousse) and [emojibase](https://emojibase.dev/docs/datasets/)
- [Testing Durable Objects](https://developers.cloudflare.com/durable-objects/examples/testing-with-durable-objects/)
- [Usage numbers](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/)
- `docs/services.md` for Ably, Pusher and Vercel WebSockets
