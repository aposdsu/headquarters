# HQ's data model: Data and API: #788 The messages contract: what's sent, how it's signed, who may do what, and a stand-in service (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #788 The messages contract: what's sent, how it's signed, who may do what, and a stand-in service (switch `messages`)

- **HQ tables:** none. The switch and the preference are entries in lists (`feature_switches` and `member_preferences` are built).
- **Preference** `messages`: `{ showSeen, showOnline, showBar, joinEventChats }`, all on to start but the last.
- **Token:** `{ memberId, name, origin, issuedAt, expiresAt }`, 60 seconds. **Pass:** the same with `signedInAt`, the first token's time, made by the Worker. It ends 12 hours after `signedInAt`. `origin` comes from HQ's own settings, never from the request.
- **Signature:** HMAC-SHA256 with Web Crypto. Calls sign the method, path, time and a SHA-256 of the body, in `X-App-Signature` and `X-App-Time`. Keys come from `MESSAGES_SECRET` (or `MESSAGES_SECRET_NEXT`) by HKDF with the labels `token`, `call`, `pass`, `file` and `restore`.
- **Member state** (`PUT /v1/members/{id}`): `version`, `name`, `mayUse`, `maySend`, `showSeen`, `showOnline`, `blocked`, `devices`, `push`.
- **Chat state** (`PUT /v1/chats/{id}`): `version`, `kind`, `name`, `description`, `photo`, `takesMessages`, `everyone` (the whole chapter's), `event` (`{ kind, id }`: one event, or its series), `startedBy` (who started it; left out when HQ no longer knows), `settings` (a chapter chat's own, for each of the six things: everyone, admins or some; null in every other kind), `readOnly` (`{ until, why }`), and `people` (each: member id, name, group admin, whether they're in it now, `leftHow` (left, removed, cancelled or followed), `gone` (left the chapter, or account deleted), the periods they can read as `{ from, until }`, and what a chapter chat's settings let them do).
- **A new one-to-one or group** is known only to whoever started it until someone writes in it: it isn't in the others' lists, and nothing about it is sent to them. They can still open it and write in it.
- **Someone who's out of a chat** is shown it as it was when they went: never a later name, description, photo, person or number of people, and nothing about it is sent to them after.
- **Lines,** beside a chat's state in the same call: `{ key, at, byMemberId?, what, memberIds?, value? }`, where `what` is joined, left, added, removed, named, described, photographed, made an admin, stopped being one, who it's for, earlier messages on or off, or an event's change. `byMemberId` is empty when HQ made the change itself, such as at a new term.
- **Settings** (`PUT /v1/settings`): `version`, `appUrl`, `appName`, `spaceBytes`, `posthog` (`{ token, address }`). Every field but the version is optional: previews send none of them.
- **Between browser and Worker:** `{ type, requestId, chatId?, … }` one way, `{ type, … }` the other. Every message is named by its id. `n` is only for order.
- **`may(person, chat, thing)`:** thing is write, react, add, pin, remove or edit.
- **Files and areas:** `lib/messages/contract.ts`, `shapes.ts` and `part.ts` (what parts import), `sign.ts`, `may.ts`, `stand-in.ts`, `stand-in-chats.ts`, `load-stand-in.ts` (the only way a screen reaches the stand-in), `parts/`; `next.config.ts` (leaves the stand-in out of the live app); `server/features/entries/messages.ts`, `server/preferences.ts`; `scripts/lists.ts`; `tests/unit/messages/`, `tests/launch-switches.json` and `tests/acceptance/fixtures/app-lists-before.json`. The parts folders are `lib/messages/parts/`, `workers/messages/src/parts/` and `app/(app)/(shell)/messages/_parts/`.
