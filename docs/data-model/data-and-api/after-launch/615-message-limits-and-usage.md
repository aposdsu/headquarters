# HQ's data model: Data and API: #615 Message limits, the daily pause and usage alerts (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #615 Message limits, the daily pause and usage alerts (switch `messages`)

- **HQ tables:** none new; the alert's settings are `chapter_settings` key `alert:messages`, and the last numbers `usage:messages`.
- **Changed code:** `lib/alerts.ts` (`METERS` gains `messages`: on, 60 and 80, because a busy day is expected to reach about 53%), `server/meter-alerts.ts`, the System page.
- **Outside call:** Cloudflare's GraphQL Analytics API once a day, with a read-only token: `CLOUDFLARE_ANALYTICS_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
- **Worker:** `Inbox.counts` (messages, changes, people reached and calls, this minute and today). `Conversation.state` gains requests and rows used today and their day, written with the revision so it costs no extra row: its own rows, and 3 for each delivery or 7 for each `tell`.
