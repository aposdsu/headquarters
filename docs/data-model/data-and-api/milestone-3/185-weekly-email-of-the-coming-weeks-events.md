# HQ's data model: Data and API: #185 Weekly email of the coming week's events (switch `notifications`)

Part of [HQ's data model](../../../data-model.md).

#### #185 Weekly email of the coming week's events (switch `notifications`)

Built on the paused branch `feat/185-weekly-events-email`; the slice reuses it.

- **Tables read:** `events`, `event_sign_ups`, `members`, `notification_choices`, `chapter_settings` (time zone).
- **Tables added:** none. The kind `weekly-events` is email only (`emailOnly` in `server/notifications/kinds.ts`), on to start.
- **Server functions:** `notification-settings.choose` refuses a push choice for an email-only kind.
- **Jobs:** a daily task in `server/email/weekly-events.ts` schedules the coming Sunday's 6:00 PM job (chapter time, key `weekly-events:<date>`); its handler emails each member the events they may join next week (`server/audience.ts`), their sign-ups first, through the outbox, skipping members with nothing to show or who turned it off.
- **Routes:** the Notifications settings row; the existing `/unsubscribe/[token]` and its one-click route turn the kind off.
