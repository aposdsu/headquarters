# HQ's data model: Data and API: #new-1 The messages contract: what's sent, how it's signed, who may do what, and a stand-in service (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #new-1 The messages contract: what's sent, how it's signed, who may do what, and a stand-in service (switch `messages`)

- **HQ tables:** none.
- **Token:** `{ memberId, name, origin, issuedAt, expiresAt }`, 60 seconds. **Pass:** the same, 12 hours, made by the Worker. `origin` comes from HQ's own settings, never from the request.
- **Signature:** HMAC-SHA256 with Web Crypto. Calls sign the method, path, time and a SHA-256 of the body, in `X-App-Signature` and `X-App-Time`. Keys come from `MESSAGES_SECRET` (or `MESSAGES_SECRET_NEXT`) by HKDF with the labels `token`, `call`, `pass`, `file` and `restore`.
- **Member state** (`PUT /v1/members/{id}`): `version`, `name`, `mayUse`, `maySend`, `showSeen`, `showOnline`, `blocked`, `devices`, `push`.
- **Chat state** (`PUT /v1/chats/{id}`): `version`, `kind`, `name`, `description`, `photo`, `takesMessages`, `earlierVisibleSince`, and `people` (each: member id, name, group admin, since when, until when, and what a chapter chat's settings let them do).
- **Between browser and Worker:** `{ type, requestId, chatId?, … }` one way, `{ type, … }` the other. Every message is named by its id. `n` is only for order.
- **`may(person, chat, thing)`:** thing is write, react, add, pin, remove or edit.
- **Files and areas:** `lib/messages/contract.ts`, `sign.ts`, `may.ts`, `stand-in.ts`, `parts/`; `scripts/lists.ts`; `tests/unit/messages/`. The parts folders are `lib/messages/parts/`, `workers/messages/src/parts/` and `app/(app)/(shell)/messages/_parts/`.
