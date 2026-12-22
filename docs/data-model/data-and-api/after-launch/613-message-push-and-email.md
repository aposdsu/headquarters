# HQ's data model: Data and API: #613 Push and the morning email for messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #613 Push and the morning email for messages (switch `messages`)

- **Tables read:** `push_subscriptions` and `notification_choices`, when they change and in the daily sweep only.
- **Route:** `POST /api/messages/push`, a signed call: `{ devices, title, conversationId }` → the devices that are gone. It never opens a database connection.
- **Changed actions:** `push.subscribe`, `push.unsubscribe` and `notification-settings.choose` queue `messages-member`.
- **Signed call:** `POST /v1/unread` (`{ memberIds }`, 40 at a time → who wrote, since the last email).
- **Worker:** `Inbox.devices`, `Inbox.pushes` (conversation, due at, last sent at), `emailed_up_to`.
- **Email:** kind `message-unread`, recorded in `email_sends`, with the unsubscribe link other notification emails have.
