# Better Auth: signing in

What HQ depends on from this package for passwords, sessions and two-step sign-in. It runs inside HQ and keeps everything in our own database, so it has no account, no bill and no server of its own to go down. For Google, see `google-sign-in.md`.

- **Kept true by:** whoever changes what HQ relies on here, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below.
- **How to read it:** a fact ends with its source, such as [B1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `server/auth.ts`, `server/two-step-auth.ts` and `lib/sign-in.ts`. Version 1.7.30.

## What HQ relies on

- **Passwords** are stored as `scrypt` hashes [B4], and have 8 to 128 characters.
- **A session lasts 7 days,** and each day it's used gives it 7 more [B2]. HQ keeps this.
- **The browser holds a signed copy of the session for 5 minutes,** which saves a trip to the database [B2]. HQ also looks up the session itself when it finds the member, so one that was ended stops working at once.
- **Cookies** can't be read by code in the page, and are only sent over a secure connection on the live site [B5]. Requests from other sites' pages are refused [B4].
- **A link to set a new password** works for 1 hour, and once.
- **Two-step sign-in** with an app, an emailed code (10 minutes) or a backup code [B3].

HQ adds its own rules on top: nobody can make an account by themselves, a removed member can't sign in, and a new password signs out every device.

## Limits

They count for each internet address, in our database so that every running copy of HQ shares them [B1].

| What | Better Auth's own limit | At the limit |
|---|---|---|
| Signing in with a password | 3 tries in 10 seconds [B1] | 429, with `X-Retry-After` in seconds [B1] |
| Two-step codes | 3 in 10 seconds [B1] | The same |
| Anything else | 100 in 10 seconds [B1] | The same |
| Wrong two-step codes in a row | The page gives no number [B3] | The account is locked for a while, for every kind of code. 429 with `ACCOUNT_TEMPORARILY_LOCKED` [B3] |

The limits HQ uses now are in `server/auth.ts`. They can differ from these.

## How it fails

| What | What a person notices | What to do |
|---|---|---|
| The database is down | Nobody can sign in, and people who are signed in can't open pages | See `neon.md` |
| Gmail is down | Emailed codes and links to set a password are late. The app and backup codes still work | Wait, or use another kind of code |
| `BETTER_AUTH_SECRET` is replaced | Everyone has to sign in again. Codes from an app and saved Google connections can't be read any more | Better Auth can keep the old one beside the new one [B4]. See `docs/environment-variables.md` before touching it |
| `BETTER_AUTH_URL` doesn't match the site's address | Signing in is refused, and links in emails go to the wrong place | Fix the setting |
| The package has a security fix | Nothing | Update it before anything else. This package decides who gets in |

## When an answer is lost

Signing in again just makes another session. Asking for another link or code sends another email. A link that has been used says it no longer works.

## Unknown

- What the next version changes. Each one can add columns to our tables. *Find out:* read its notes before updating, and run its check of the database.

## Sources

Read on 2026-12-23.

| | Page |
|---|---|
| B1 | [Rate limits](https://better-auth.com/docs/concepts/rate-limit) |
| B2 | [Sessions](https://better-auth.com/docs/concepts/session-management) |
| B3 | [Two-step sign-in](https://better-auth.com/docs/plugins/2fa) |
| B4 | [Security](https://better-auth.com/docs/reference/security) |
| B5 | [Cookies](https://better-auth.com/docs/concepts/cookies) |
