# HQ's data model: Data and API: #603 Messages service: the Worker, its tests and signed calls (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #603 Messages service: the Worker, its tests and signed calls (switch `messages`)

- **HQ tables:** none.
- **Files and areas:** `workers/messages/`, `lib/messages/`, `agency.json`, `pnpm-workspace.yaml`, `.github/workflows/ci.yml`.
- **Worker routes:** `GET /v1/status` (public: `{ ok, pausedUntil }`; one small write in one fixed object, at most once a minute), `GET /v1/connect` (WebSocket; the token travels in `Sec-WebSocket-Protocol`). Everything else under `/v1/` needs a signed call.
- **Token:** `{ memberId, name, canSend, showsSeen, origin, issuedAt, expiresAt }`, 60 seconds. `origin` comes from HQ's own settings, never from the request (`VERCEL_URL` on a preview). `canSend` and `showsSeen` are used only while the `Inbox` has no state from HQ.
- **Signature:** HMAC-SHA256 over method, path, time and a SHA-256 of the body, in `X-HQ-Signature` and `X-HQ-Time`.
- **Environment:** `MESSAGES_URL`, `MESSAGES_TOKEN_SECRET`, `MESSAGES_CALL_SECRET`, each secret with an optional `_NEXT`. Names go in `check_env.py`'s list.
- **New packages (development only):** `wrangler`, `@cloudflare/vitest-plugin`.
