# HQ's data model: Data and API: #604 Messages service: lists, unread, retries and catching up (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #604 Messages service: lists, unread, retries and catching up (switch `messages`)

- **HQ tables:** none.
- **Tables in the object:** `seats` gains read up to, sees from and sees until. A gray line is a `messages` row with a kind and no sender.
- **Signed calls from HQ:** `POST /v1/members/close` (`{ memberIds, endedAt }`, 40 at a time), `POST /v1/versions` (every chat's version, for the daily check).
- **From the browser:** `list`, `open`, `leave`, `older`, `newer`, `send`, `read`, `visible` (whether the tab is on screen). **To the browser:** `list`, `chat`, `message`, `changed`, `sent`, `refused`, `pass`.
- **On each connection's attachment** (16 KB at most): member, chat on screen, whether it's visible, today's counts.
- **Files and areas:** `workers/messages/src/` (`object.ts`, `visible.ts`, `parts/lists.ts`, `parts/reading.ts`, `parts/access.ts`), `lib/messages/contract.ts`.
