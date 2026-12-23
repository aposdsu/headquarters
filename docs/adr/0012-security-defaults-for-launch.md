# Security defaults for launch

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review. Two-step sign-in changed by the client on 2026-12-03, and again on 2026-12-04 (Optional added).
- **Date:** 2026-12-02

## In plain English

The system admin login must use two-step sign-in. For admins and members, the system admin decides whether it's required and which kinds are allowed. Sign-in and bug reports have limits on how often they can be used. There is no public guest form. The "Report a bug" button files issues as an app the chapter's GitHub organization owns, so it keeps working after any one person leaves. Google sign-in tokens are stored encrypted.

## Context

- The brief has two-step sign-in as an admin setting, off by default. Admins can change every permission, so one stolen admin password exposes the whole chapter.
- Better Auth's two-step plugin offers authenticator apps, codes sent by email or phone, backup codes and trusted devices. It can't require two-step sign-in for particular people, and it only asks for the second step on password sign-in. Both need code in HQ.
- Better Auth has rate limits built in, and can keep its counts in the database, which works on serverless.
- Vercel Hobby allows one rate-limit rule per project in its firewall. Vercel BotID's basic mode is free on all plans, but it's another package.
- There is no public guest form: guests are added by organisers inside HQ and never use HQ themselves (client answer to question 19, 2026-12-03). The public surface is the sign-in screen at `/`, the About page, the privacy notice and the password reset pages.
- The bug button was planned with a GitHub token. A personal token belongs to one person, posts as that person, and stops working when it expires or they leave.

## Decision

### Two-step sign-in

- Required for the system admin login, set up at its first sign-in, with an authenticator app and backup codes.
- For admins, and separately for every member, a setting only the system admin can change: off, optional (each person can turn it on for themselves in Settings) or required, and which kinds are allowed (authenticator app, a code sent by email, or both). Admins never get less than everyone. Both start off (the client's decisions, 2026-12-03 and 2026-12-04). Backup codes always come with it.
- Turning a setting off stops HQ asking for the second step but keeps what members set up, so turning it back on asks them again without a new setup.
- The tech lead recommended requiring it for admins, because an admin can change every permission and one stolen admin password exposes the whole chapter. The client chose to leave it to the system admin; the risk is accepted and the setting is one switch away.
- Whenever two-step sign-in applies to someone, HQ asks for the second step after Google sign-in too, not only after a password.

### Limits

- Sign-in, password reset and two-step codes have limits on tries, by account and by network address, counted in the database (`server/sign-in-limits.ts`). Members at a meeting share one address, so the limit by address has room for one, and a sign-in that works doesn't count.
- The firewall's one rate-limit rule covers sign-in and password reset, per IP address, with the same room, so floods are stopped before they reach the database.
- Bug reports: only signed-in members can file them, at most 5 per member per day.

### Bug reports through a GitHub App

- A GitHub App owned by the `aposdsu` organization, installed only on this repo, with permission to read and write issues and nothing else.
- For each report, HQ makes a token that lasts an hour, signed with the app's private key from the environment. Issues show as the app, not as a person.
- As the brief says, the report includes only the page, the device and a link to the visit's PostHog recording, which only people with a PostHog login can open (`docs/adr/0015-recording-how-members-use-hq.md`). HQ drops the address's query string, which can contain ids.

### Tokens and sessions

- Refresh tokens for HQ's own Google accounts are encrypted with a key from the environment. Members' Google tokens are encrypted by Better Auth. Neither is ever logged.
- Sessions are read from a signed cookie for up to 5 minutes (see "Keeping the database inside its free hours"), but an ended session stops working at once: the query that finds the signed-in member also requires the session's row, so it costs no extra trip to the database. That covers a password change or reset, an officer-forced reset, removal, two-step setup and sign-out. HQ's own two-step endpoints read the session from the database. Every permission is still checked on the server for each action.
- HQ sends a content security policy on every page.
- The recovery command runs from a computer with production database access, and writes to the audit log.

## Consequences

- The system admin needs an authenticator app. Admins need one only if the system admin requires it.
- The client creates the GitHub App once, from steps in `docs/setup-accounts.md`. Its private key is a secret in Vercel.
- The brief changes: two-step sign-in is required for the system admin and set by the system admin for everyone else, and the bug-report token belongs to the organization.

## Sources

- [Better Auth two-step plugin](https://better-auth.com/docs/plugins/2fa) and [rate limits](https://better-auth.com/docs/concepts/rate-limit)
- [Vercel firewall rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) and [BotID](https://vercel.com/docs/botid)
- [GitHub Apps: installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
