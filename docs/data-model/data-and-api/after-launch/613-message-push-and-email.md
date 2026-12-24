# HQ's data model: Data and API: #613 Push, silent messages and the morning email (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #613 Push, silent messages and the morning email (switch `messages`)

- **Tables read:** `push_subscriptions` and `notification_choices`, only when they change and in the daily sweep.
- **Route:** `POST /api/messages/push`, a signed call: `{ pushes: [{ devices, title, body, chatId }] }` → `{ gone, untried }`: the devices that are gone, and those there was no time for in its 20 seconds, which the Worker tries again. It uses `sendWebPush` and `expired` from `server/notifications/push.ts`. The Worker words the push, for each person from their own newest unread message.
- **The service worker** gets `{ title, body, url, tag, renotify }`: `url` is `/messages/{chat}` and `tag` the chat's id. `public/sw.js` passes `renotify` on, for messages only.
- **`seats` gains:** `pushed_at`, `push_step`, `emailed_n`. `chats` gains `push_after` (not looked at for pushes before then) and `members` gains `gone_devices`. `messages` has `silent`. **In `due`:** pushes 10 seconds after a message, one note for each chat however much is written meanwhile, and one for when the first wait of someone held back ends.
- **Who gets one** is worked out as it's sent: in the chat now, not looking at HQ, push on in their settings and by the `push-notifications` switch, may use Messages, the chat not muted, and an unread message that isn't silent, deleted or removed, isn't from someone they blocked or whose sending is off, and came after their last push and their last mute. A failed call is tried 3 times, a minute and then two apart, for whoever is owed one by then.
- **Devices that are gone:** the Worker stops using them when HQ's route says so. The answer to HQ's next `PUT /v1/members/{id}`, at the latest in the daily sweep, has them as `gone`, and HQ deletes those rows. The route itself never opens the database.
- **Signed calls:** `POST /v1/unread` (`{ memberIds }`, 40 at a time) → `{ members: [{ memberId, chats, from, upTo }] }`, where `from` is who wrote, the latest first, without muted and archived chats, silent messages, or anyone whose sending is off. The job that emails them asks it, once HQ can send email, so the names are never older than the email. Then `POST /v1/unread/emailed`, for those whose email went. The next job tells it again from `email_sends` before it asks, so a call that failed never means a second email about the same messages. A job from an earlier day sends nothing: that day's sweep has queued its own.
- **Preference** `messages-push-asked`: they've been asked whether to turn push on.
- **Email:** kind `message-unread`, recorded in `email_sends`, with the unsubscribe link other notification emails have.
- **Files and areas:** `app/api/messages/push/`, `server/notifications/push.ts`, `server/notifications/kinds.ts`, `server/jobs/work/message-email.ts`, `public/sw.js`; the `push` part in the contract, the Worker and the screens.

**What a busy day costs.** Measured in a test: a chat of 500 where 499 people have a phone and none of them open it, with a message every 20 seconds.

| | An hour | 16 hours of it (worked out) | The free day |
|---|---|---|---|
| Rows written, the messages' own included | 2,544 | about 15,000 | 100,000 |
| Rows read | 53,416 | about 850,000 | 5,000,000 |
| Calls to HQ | 4 | 10, up to about 460 if people read at different times | |
| QStash messages | 0 | 0. The morning email adds 1 | 1,000 |

- Each push to one person writes one row, and the growing waits stop at about 10 pushes each in those 16 hours.
- A chat is looked at every 10 seconds at most, and less often when it's bigger: a quarter of a second for each person in it, so 500 people are 2 minutes apart after the first. That keeps one chat under about 1.1 million rows read in a day, however much is written there.
- The email is one for each member who turned it on, so 500 of Gmail's 2,000 at most.

**On an iPhone with HQ installed, 5 pushes from one chat show:** not tried yet. It needs someone holding an iPhone.
