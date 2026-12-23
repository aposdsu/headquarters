# HQ's data model: Data and API: #613 Push, silent messages and the morning email (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #613 Push, silent messages and the morning email (switch `messages`)

- **Tables read:** `push_subscriptions` and `notification_choices`, only when they change and in the daily sweep.
- **Route:** `POST /api/messages/push`, a signed call: `{ pushes: [{ devices, title, body, chatId }] }` → the devices that are gone. It uses `sendWebPush` and `expired` from `server/notifications/push.ts`. The Worker words the push.
- **The service worker** gets `{ title, body, url, tag, renotify }`: `url` is `/messages/{chat}` and `tag` the chat's id. `public/sw.js` passes `renotify` on, for messages only.
- **`seats` gains:** `pushed_at`, `push_step`, `emailed_n`. `messages` gains `silent`. **In `due`:** pushes 10 seconds after a message.
- **Signed calls:** `POST /v1/unread` (`{ memberIds }`, 40 at a time), then `POST /v1/unread/emailed` once those emails are queued.
- **Email:** kind `message-unread`, recorded in `email_sends`, with the unsubscribe link other notification emails have.
- **Files and areas:** `app/api/messages/push/`, `server/notifications/push.ts`, `server/notifications/kinds.ts`, `server/jobs/work/message-email.ts`, `public/sw.js`; the `push` part in the contract, the Worker and the screens.
