# HQ's data model: Data and API: #615 Message limits, the daily pause, the system admin's settings and usage alerts (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #615 Message limits, the daily pause, the system admin's settings and usage alerts (switch `messages`)

- **Settings:** `chapter_settings` keys `messages:group-limit`, `messages:space`, `alert:messages`, `usage:messages`.
- **Server function:** `message-settings.save({ mostPeople, spaceGb })` · the system admin only, audited. It queues `messages-settings` (built), which now carries the space.
- **Outside call:** Cloudflare's GraphQL Analytics API once a day, with `CLOUDFLARE_ANALYTICS_TOKEN` (Account Analytics: Read) and `R2_ACCOUNT_ID` (built). Incoming messages are divided by 20 or not, as the load test found. Which of its data sets hold the rows isn't in Cloudflare's pages: look at the API's own schema.
- **Changed code:** `lib/alerts.ts` (`METERS` gains `messages`), `server/meter-alerts.ts`, the System page.
- **Worker:** counts in memory and on the connection, saved to `members` at most every 25 and when a connection closes.
- **Files and areas:** `server/actions/message-settings.ts`, `server/messages/usage.ts`, `lib/alerts.ts`, `server/meter-alerts.ts`, `server/jobs/work/message-usage.ts`, the System page, the system admin's Settings; the `limits` part in the contract, the Worker and the screens.
