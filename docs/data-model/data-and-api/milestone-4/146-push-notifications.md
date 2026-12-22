# HQ's data model: Data and API: #146 Push notifications (switch `push-notifications`)

Part of [HQ's data model](../../../data-model.md).

#### #146 Push notifications (switch `push-notifications`)

- **Tables read:** `notification_choices`.
- **Tables added:** `push_subscriptions`: `id`; `member_id` → members cascade; `endpoint` text unique; `p256dh` text; `auth` text; `created_at`; `last_used_at`.
- **Server functions:** `push.subscribe({ endpoint, keys })`, `push.unsubscribe({ endpoint })` · any-member.
- **Jobs:** `sendNotification` queues an outbox `push` job when the member has a subscribed device and chose push for the kind (or the announcement has an urgent banner); the handler sends with `web-push` and deletes subscriptions answered 404 or 410. A push that must wait (`pushFrom`: a held spot offered outside waking hours) is a `scheduled_job` until then.
- **Routes:** `/settings/notifications` (turn on push); the service worker from #52.
