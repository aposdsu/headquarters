# HQ's data model: Data and API: #795 Measure how Messages works, never what's said (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #795 Measure how Messages works, never what's said (switch `messages`)

- **HQ tables:** none.
- **Worker:** the PostHog project token and address come in `PUT /v1/settings` (built, #605's job sends them), from production only. The token is public by design.
- **Rules:** decision record 0015 › Private messages.
- **No new package.** The Worker posts to PostHog's capture address with `fetch`.
- **Files and areas:** `lib/posthog.ts`, `lib/messages/measure.ts`, `workers/messages/src/measure.ts`.
