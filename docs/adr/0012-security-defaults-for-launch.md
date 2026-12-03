# Security defaults for launch

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review
- **Date:** 2026-12-02

## In plain English

The people who can change permissions must use two-step sign-in. Public forms and sign-in have limits on how often they can be used. The "Report a bug" button files issues as an app the chapter's GitHub organization owns, so it keeps working after any one person leaves. Google sign-in tokens are stored encrypted.

## Context

- The brief has two-step sign-in as an admin setting, off by default. Admins can change every permission, so one stolen admin password exposes the whole chapter.
- Better Auth's two-step plugin offers authenticator apps, backup codes and trusted devices. It can't require two-step sign-in for particular people, and it only asks for the second step on password sign-in. Both need code in HQ.
- Better Auth has rate limits built in, and can keep its counts in the database, which works on serverless.
- Vercel Hobby allows one rate-limit rule per project in its firewall. Vercel BotID's basic mode is free on all plans, but it's another package.
- The guest form is public. Anyone could use it to make HQ send Google invitations to strangers, which could get the chapter's calendar account flagged for spam.
- The bug button was planned with a GitHub token. A personal token belongs to one person, posts as that person, and stops working when it expires or they leave.

## Decision

### Two-step sign-in

- Required for anyone who holds the permission to change permissions, and for the system admin login. They set it up at their next sign-in and can't skip it. They use an authenticator app, with backup codes.
- HQ asks for the second step after Google sign-in too, not only after a password.
- The setting to require it for every member stays, off by default.

### Limits

- Sign-in, password reset and two-step codes use Better Auth's limits, stored in the database.
- Guest join requests:
  - The firewall's one rate-limit rule covers the guest form, per IP address.
  - HQ allows at most 3 join requests per email address per day.
  - Each event has a maximum number of guests (a setting).
  - The form has a hidden field that bots fill in and people don't.
  - If bots get through anyway, the next step is Vercel BotID, which would need the client's approval as a new package.
- Bug reports: only signed-in members can file them, at most 5 per member per day.

### Bug reports through a GitHub App

- A GitHub App owned by the `aposdsu` organization, installed only on this repo, with permission to read and write issues and nothing else.
- For each report, HQ makes a token that lasts an hour, signed with the app's private key from the environment. Issues show as the app, not as a person.
- As the brief says, the report includes only the page, the device and a link to the visit's PostHog recording, which only people with a PostHog login can open (`docs/adr/0015-recording-how-members-use-hq.md`). HQ drops the address's query string, which can contain ids.

### Tokens and sessions

- Refresh tokens for HQ's own Google accounts are encrypted with a key from the environment. Members' Google tokens are encrypted by Better Auth. Neither is ever logged.
- Sessions are checked from a signed cookie for up to 5 minutes (see "Keeping the database inside its free hours"). Someone removed or forced to reset their password can keep a session for up to 5 minutes. Every permission is still checked on the server for each action.
- HQ sends a content security policy on every page.
- The recovery command runs from a computer with production database access, and writes to the audit log.

## Consequences

- Admins need an authenticator app before they can use admin screens.
- The client creates the GitHub App once, from steps in `docs/setup-accounts.md`. Its private key is a secret in Vercel.
- The brief changes: two-step sign-in is required for admins, and the bug-report token belongs to the organization.

## Sources

- [Better Auth two-step plugin](https://better-auth.com/docs/plugins/2fa) and [rate limits](https://better-auth.com/docs/concepts/rate-limit)
- [Vercel firewall rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) and [BotID](https://vercel.com/docs/botid)
- [GitHub Apps: installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
