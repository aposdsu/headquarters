# HQ's data model: Data and API: #615 Message limits, the daily pause, the system admin's settings and usage alerts (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #615 Message limits, the daily pause, the system admin's settings and usage alerts (switch `messages`)

- **Settings:** `chapter_settings` keys `messages:group-limit`, `messages:space`, `alert:messages`, `usage:messages`.
- **Server function:** `message-settings.save({ mostPeople })` (built), null for everyone · the system admin only, audited. Nothing is sent to the Worker, since HQ checks the group limit itself. Still to build, with photos and files: `spaceGb`, which queues `messages-settings` (built, and it already carries the space).
- **Outside call:** Cloudflare's GraphQL Analytics API once a day, with `CLOUDFLARE_ANALYTICS_TOKEN` (Account Analytics: Read) and `R2_ACCOUNT_ID` (built). Incoming messages aren't divided by 20: Cloudflare's numbers count each one, so what's shown can read higher than what counts against the limit. Which fields hold the rows and the run time isn't in Cloudflare's pages, so those names are a guess until the API's own schema is read ([Cloudflare](../../../services/cloudflare-messages.md)).
- **Changed code:** `lib/alerts.ts` (`METERS` gains `messages`), `server/meter-alerts.ts` (`shownMeters` leaves it out while the switch is off for everyone), the System page.
- **Worker:** counts in memory and on the connection, saved to `members` at most every 25 and when a connection closes.
- **Files and areas:** `server/actions/message-settings.ts`, `server/messages/usage.ts`, `lib/alerts.ts`, `server/meter-alerts.ts`, `server/jobs/work/message-usage.ts`, the System page, the system admin's Settings; the `limits` part in the contract, the Worker and the screens.
