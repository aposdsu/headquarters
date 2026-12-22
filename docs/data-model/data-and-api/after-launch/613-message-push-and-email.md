# HQ's data model: Data and API: #613 Push and the morning email for messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #613 Push and the morning email for messages (switch `messages`)

- **Tables read:** `push_subscriptions` and `notification_choices`, when they change and in the daily sweep only.
- **Route:** `POST /api/messages/push`, a signed call: `{ devices, title, conversationId }` → the devices that are gone. It never opens a database connection.
- **Changed actions:** `push.subscribe`, `push.unsubscribe` and `notification-settings.choose` queue `messages-member`.
- **Signed call:** `POST /v1/unread` (`{ memberIds }`, 40 at a time → who wrote, since the last email), then `POST /v1/unread/emailed` (`{ memberIds, upTo }`) once those emails are queued. Only that second call moves `emailed_up_to`.
- **Signed call changed:** `PUT /v1/members/{id}` also takes devices and choices, and answers with the devices that are gone.
- **Preview copy:** it sends no push (no `HQ_URL` is set there).
- **Worker:** `Inbox.devices` (with gone at), `Inbox.pushes` (conversation, due at, last sent at), `emailed_up_to`.
- **Email:** kind `message-unread`, recorded in `email_sends`, with the unsubscribe link other notification emails have.
