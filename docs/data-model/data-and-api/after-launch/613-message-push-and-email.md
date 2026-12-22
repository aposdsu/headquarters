# HQ's data model: Data and API: #613 Push and the morning email for messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #613 Push and the morning email for messages (switch `messages`)

- **Tables read:** `push_subscriptions` and `notification_choices`, when they change and in the daily sweep only.
- **Route:** `POST /api/messages/push`, a signed call: `{ devices, title, body, conversationId }` → the devices that are gone. It sends with the same function as other pushes (`sendWebPush`) and tells which devices are gone with `expired`, both exported from `server/notifications/push.ts`. The `Inbox` words the title and body, so later tickets change the words there, not the route. It never opens a database connection.
- **Needs** aposdsu/headquarters#625 (push) and aposdsu/headquarters#642 (push stops on signing out).
- **Changed code:** everything that adds, moves or deletes a `push_subscriptions` row queues `messages-member`: `push.subscribe` (on a shared device it moves the row to the new member, so it reads the old owner first and queues both), `push.unsubscribe`, `removeFromChapter`, each function in `server/notifications/devices.ts` (signing out, password changes and resets), and the push job when a device is gone. So do `notification-settings.choose` and saving the `notifications` or `push-notifications` switch.
- **Push choice sent to the Worker:** on only when both of those switches are on for the member and they chose push for "Someone messages you". The member's state also carries the app's name, which is the push's title, so the route needn't read the settings. If the name changes, the daily check brings the new one.
- **What the service worker gets:** `{ title, body, url, tag, renotify }`, with `url` `/messages/{conversation}` and `tag` the conversation's id, which is what makes a later push replace the last. `public/sw.js` passes `renotify` on, `true` only for messages. Without it, a push that replaces one still showing makes no sound.
- **Signed call:** `POST /v1/unread` (`{ memberIds }`, 40 at a time → who wrote, since the last email), then `POST /v1/unread/emailed` (`{ memberIds, upTo }`) once those emails are queued. Only that second call moves `emailed_up_to`.
- **Signed call changed:** `PUT /v1/members/{id}` also takes devices and choices, and answers with the devices that are gone.
- **Preview copy:** it sends no push (no `HQ_URL` is set there).
- **Worker:** `Inbox.devices` (with gone at), `Inbox.pushes` (conversation, due at, last sent at), `emailed_up_to`.
- **Email:** kind `message-unread`, recorded in `email_sends`, with the unsubscribe link other notification emails have.
