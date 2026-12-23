# HQ's data model: Data and API: #608 Seen, typing and who's online (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #608 Seen, typing and who's online (switch `messages`)

- **HQ tables:** none. The preference and the job that sends it are built.
- **Worker:** worked out from the open connections' attachments. Nothing new is stored: Seen uses the `seats` rows' read up to.
- **From the browser:** `typing`. `visible` and `read` are built. **To the browser:** `seen`, `typing`, `online`, only to tabs that show Messages.
- **Files and areas:** The `presence` part in the contract, the Worker and the screens.
