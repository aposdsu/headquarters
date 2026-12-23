# HQ's data model: Data and API: #604 Messages service: lists, unread, retries and catching up (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #604 Messages service: lists, unread, retries and catching up (switch `messages`)

- **HQ tables:** none.
- **Tables in the object:** `seats` gains read up to and the periods from HQ. `visible` allows a message sent inside one of them. A gray line is a `messages` row with a kind, who did it, and its key as the id.
- **Tables added after planning:** `ended` (when a member's access last ended), `chats.erased_n` (kept by a trigger, so a number is never used twice), `seats.kept` (the chat as it was when someone went: its name, description, size, first people, event, settings, whether it's the whole chapter's, whether it takes messages, and whether it can only be read).
- **Who gets in:** a member HQ has sent a state for (`PUT /v1/members/{id}`) with `mayUse` true. Being named in a chat's state isn't enough, so HQ sends the member's own state before their first connection. A later state with `mayUse` false closes their connections.
- **Signed calls from HQ:** `POST /v1/members/close` (`{ memberIds, endedAt }`, 40 at a time; `endedAt` is kept and compared with `signedInAt`), `POST /v1/versions` (every chat's version, for the daily check).
- **From the browser:** `list`, `open`, `leave`, `older`, `newer`, `send`, `read`, `visible` (whether the tab is on screen). **To the browser:** `list`, `chat`, `message`, `changed`, `sent`, `refused`, `pass`.
- **On each connection's attachment** (16 KB at most): member, `signedInAt`, chat on screen, whether it's visible, today's counts.
- **Closed by the alarm:** a connection 12 hours after its token, and one whose tab says it's on screen but hasn't pinged for a minute. The second closes with 1001, and the tab reconnects.
- **Files and areas:** `workers/messages/src/` (`object.ts`, `visible.ts`, `parts/lists.ts`, `parts/reading.ts`, `parts/access.ts`), `lib/messages/contract.ts`.
