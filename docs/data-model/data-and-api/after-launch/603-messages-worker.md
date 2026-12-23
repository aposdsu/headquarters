# HQ's data model: Data and API: #603 Messages service: the Worker, the chapter's object, and one message sent and received (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #603 Messages service: the Worker, the chapter's object, and one message sent and received (switch `messages`)

- **HQ tables:** none.
- **Classes,** declared with `exports`, both with SQLite: `ChapterMessages` (one object, named `chapter`) and `LinkReader` (empty for now, so adding it later isn't a deploy of its own).
- **Tables in the object:** `members`, `chats`, `seats`, `messages`, `due`, `settings`, `steps`, as in [Messages](../../messages.md#in-the-worker). `messages` is keyed by chat and number, `WITHOUT ROWID`, with a unique index on the id. Check with `rowsWritten` that this really is 2 rows a message: Cloudflare's pages don't say how `WITHOUT ROWID` tables are counted.
- **Routes:** `GET /v1/status` (public: `{ ok, pausedUntil }`), `GET /v1/connect` (WebSocket). The browser offers the subprotocols `app-messages.v1` and `token.` with the token or pass in base64url, and the Worker answers with the first. Everything else under `/v1/` needs a signed call: `PUT /v1/chats/{id}` (a state and its lines), `PUT /v1/members/{id}`, `PUT /v1/settings`.
- **A part** exports its table steps by name, its commands, what it does when something in `due` comes up, and what it does when a message, a member or a chat is erased.
- **Environment:** the Worker reads `MESSAGES_SECRET`, and `MESSAGES_SECRET_NEXT` if it's set. HQ reads those and `MESSAGES_URL`. They go in `.env.example`, marked optional while the switch is off.
- **New packages (development only, in the Worker's own `package.json`):** `wrangler`, `@cloudflare/vitest-plugin` (1.4 or later, for the Vitest 5 HQ uses).
- `invocation_logs` is off in the Wrangler file, because those record addresses. No name in it has the chapter's: `scripts/check-address.ts` reads it too.
- **Files and areas:** `workers/messages/`, `agency.json`, `.github/workflows/ci.yml`, `tsconfig.json`, `eslint.config.mjs` and `vitest.config.mts` (leave the folder out), `.env.example`. It has a `pnpm-workspace.yaml` of its own, so pnpm doesn't use the one above it, and so its commands need no `--ignore-workspace`, which would also ignore which install scripts are allowed.
