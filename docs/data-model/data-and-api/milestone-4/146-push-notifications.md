# HQ's data model: Data and API: #146 Push notifications (switch `push-notifications`)

Part of [HQ's data model](../../../data-model.md).

#### #146 Push notifications (switch `push-notifications`)

- **Tables read:** `notification_choices`.
- **Tables added:** `push_subscriptions`: `id`; `member_id` → members cascade; `endpoint` text unique; `p256dh` text; `auth` text; `public_key` text (the app's key the device subscribed with; null until a push reaches one from before it was kept); `refused_at` (when its push service first refused that key, until it takes a push again); `created_at`; `last_used_at`.
- **Server functions:** `push.subscribe({ endpoint, keys, publicKey?, replaces? })`, `push.unsubscribe({ endpoint })` · any-member.
- **Jobs:** `sendNotification` queues an outbox `push` job when the member has a subscribed device and chose push for the kind (or the announcement has an urgent banner); the handler sends with `web-push`, using one signed token for each push service for up to 6 hours, and deletes subscriptions answered 404 or 410. A 400, 401, 403 or 413 isn't tried again. A 401 or 403 is about our key: it's reported once and shows on the System page. Devices that subscribed with another key aren't sent to, and Settings offers push there again. A push that must wait (`pushFrom`: a held spot offered outside waking hours) is a `scheduled_job` until then.
- **Routes:** `/settings/notifications` (turn on push); the service worker from #52.
