# HQ's data model: Data and API: #614 Delete messages after 12 months and with an account, and the daily check (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #614 Delete messages after 12 months and with an account, and the daily check (switch `messages`)

- **Column added:** `conversations.restore` (jsonb: `{ at, step, deleted, edited, lastNumber, revision }`, numbers only; null unless a restore is under way). The daily check skips a conversation that has one, and HQ's actions on it are refused, except removing a member from the chapter and deleting an account, which always go through (the restore sends the current people when it finishes).
- **Tables written:** `conversations.emptied_at`; rows of empty conversations deleted.
- **Jobs:** `messages-account-deleted` (one row per account, a step per 20 conversations), and `messages-check` in the 6:00 am sweep (a seventh of the conversations a day, by id).
- **Tables written:** `push_subscriptions` (gone devices deleted).
- **Signed calls:** `POST /v1/conversations/{id}/erase` (`{ memberId }`), `DELETE /v1/members/{id}`, `DELETE /v1/conversations/{id}`, `POST /v1/versions` (40 at a time), `GET /v1/conversations/{id}/since` (`{ at }` → numbers of messages deleted and edited since, and the current message and revision numbers; no text), `POST /v1/conversations/{id}/restore` (`{ at }`), `POST /v1/conversations/{id}/reapply` (what `since` answered), and `PUT /v1/conversations/{id}/closed` (`{ memberIds, closed }`: marks it in each person's `Inbox`, which then refuses to read or write it and ignores what it sends).
- **Script:** `scripts/restore-conversation.ts`. Point-in-time restore doesn't run locally, so its test covers everything around it, and the real restore is tried once on the preview copy.
- **Data left alone:** `message_reports` keep their copy for their own 12 months.
