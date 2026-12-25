# How HQ signs in to Google: two Google Cloud projects, no domain-wide delegation

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review; updated for adding members' events (the client's calendar decisions, 2026-12-04, including question 31: a second review)
- **Date:** 2026-12-02, updated 2026-12-04
- **Partly replaced by** [0023](0023-hqs-google-accounts-in-its-environment.md) (2026-12-24): there is no connection screen, and access to HQ's own accounts is kept in the environment, not the database

## In plain English

Google decides once per Google Cloud project whether its sign-in screen is "internal" or "external". Internal means only the chapter's own Workspace accounts can use it, and Google doesn't review it. External means anyone can use it, and Google reviews any sensitive permission. HQ needs both kinds, so it uses two projects in the chapter's Google Cloud: one internal and one external.

HQ acts as its own two Google accounts because someone signs in as each of them once and approves it, with a command on a computer (0023). HQ doesn't use a "service account with domain-wide delegation", which could act as anyone in the chapter's Workspace, including officers' own mailboxes.

## Context

Checked on Google's own pages, 2026-12-02:

- Internal or external is a setting on each project. Internal is only offered when the project belongs to the Workspace's Cloud organization, and internal apps need no verification, even for restricted permissions such as reading Gmail. If the Workspace restricts which apps may use Gmail or Drive, an admin ticks "Trust internal apps".
- Users on a secondary domain belong to the same Workspace account and organization, so `app.aposdsu.org` accounts should count as internal. Google doesn't say this in so many words; it's checked when the accounts are first connected.
- Domain-wide delegation gives an app "access to the data belonging to all of your users". It can't be limited to particular accounts. Cloud organizations created since May 3, 2024 also block service account keys by default.
- Google revokes a refresh token when the user revokes it, after about 6 months unused, when an admin restricts the app, and, for tokens with Gmail permissions, when the account's password changes.
- Reading a person's calendar events is a sensitive permission, so the external project needs Google's review. Sign in with Google alone (name, email, profile) needs only the branding check.
- Google asks apps to plan verification time for "any new features that require a new scope", up to 10 days, and to explain for each sensitive permission why a narrower one isn't enough (checked 2026-12-04).
- The narrowest permission that lets an app add events to a person's own calendars is `calendar.events.owned`: "See, create, change, and delete events on Google calendars you own." `calendar.app.created` covers only calendars the app made, and `calendar.events` covers every calendar, including ones shared with them (checked 2026-12-04).

## Decision

- Both projects are created as `services@app.aposdsu.org`, so they sit inside the chapter's Google Workspace organization, which an internal project requires, and the chapter's Workspace administrator can always reach them. Kingsley's own chapter account (`kingsleyramos@aposdsu.com`) is a second owner of both, so one account having a problem can't lock anyone out (`docs/accounts.md`, decided 2026-12-09, replacing creating them with Kingsley's account).

### Project "APOSDSU App internal" (`aposdsu-app-internal`, internal)

- HQ's own accounts, each approved once with `pnpm google-account` (0023):

  | Account | Permissions | For |
  |---|---|---|
  | `notifications@app.aposdsu.org` | Send email (`gmail.send`); read its own mailbox (`gmail.readonly`) | All app email; reading bounces |
  | `calendar@app.aposdsu.org` | Manage the calendars HQ creates (`calendar.app.created`) and share them (`calendar.acls`). Once Kingsley agrees, also read events on calendars shared with it (`calendar.events.readonly`, proposed 2026-12-09) | One calendar per requirement, invitations, sharing; subscribed calendars (`docs/adr/0016-reading-calendars-shared-with-the-chapter.md`) |

  These are the narrowest calendar permissions on paper. The first calendar ticket confirms they cover everything; if not, the calendar account gets the full `calendar` permission, which is still limited to that one account. The calendar account also gets read-only access to file details (`drive.metadata.readonly`), but only if the daily shared-file check can't work with an API key (see "Shared files").
- Officers picking shared files from the chapter's Drive with their chapter accounts (`drive.file`). See "Shared files".
- An API key for the daily shared-file check.

### Project "APOSDSU App members" (`aposdsu-app-members`, external, verified)

- Sign in with Google: name, email and profile only.
- Members' own calendars, behind the feature switch: the list of their calendars (`calendar.calendarlist.readonly`) and their events (`calendar.events.readonly`). HQ works out busy times from the events, so it doesn't ask for a separate free/busy permission.
- Adding the events a member signs up for to a calendar they own (`calendar.events.owned`, the client's decision of 2026-12-04). HQ asks for it with incremental authorization, only once adding events is switched on, and Google reviews it in a second review, after reading's (the client's answer to question 31, 2026-12-04). That review is sent once adding works in milestone 2, and not while the first review is still open if adding a permission would restart it. Until Google approves, adding stays switched off and members use "Add to calendar". The "Add them to" choice lists only calendars the member owns. If a member unticks it on Google's screen, adding stays off and their Google Calendar settings say so.
- This is the project that goes through Google's branding check and permission review, with the About page (`app.aposdsu.org/about`) as its home page and the privacy notice on `app.aposdsu.org`.

### Tokens

- Refresh tokens for HQ's own accounts are Secret environment variables, never stored in the database or logged (0023).
- Members' tokens are stored by Better Auth with its token encryption turned on.

### When a connection breaks

If Google revokes one of HQ's own tokens (after a password change, for example):

- HQ stops calling Google for that account and keeps every email or calendar change waiting in the outbox.
- The System page tells the system admin which command gives new access.
- Admins get a warning on every page in the app. Email may be the thing that's broken, so HQ doesn't rely on it.
- An error alert goes through PostHog to the channel the client picked (`docs/adr/0015-recording-how-members-use-hq.md`).

Once there's new access, the waiting changes go out in order.

## Consequences

- Someone signs in as each HQ account once at setup, and the sending account again after its password changes. HQ's accounts should have two-step verification with a recovery method the admins control.
- Two OAuth clients, two secrets and an API key live in Vercel's environment.
- Every chapter running HQ creates both projects. The external one needs its own Google review if the chapter wants calendar reading.
- The About page and privacy notice say HQ can't change a member's calendar. They have to say that it adds the events members sign up for before Google reviews `calendar.events.owned`.

## Alternatives considered

- **A service account with domain-wide delegation.** No sign-in to maintain, and it survives password changes. Rejected: it can act as every account in the chapter's Workspace for the permissions granted, so a leaked key would expose officers' own mail, and new organizations block the keys it needs.
- **One external project for everything.** Then reading bounces would need a restricted Gmail permission on an external app, which means Google's paid security assessment.

## Sources

- [OAuth consent and user types](https://support.google.com/cloud/answer/15549945), [configure the consent screen](https://developers.google.com/workspace/guides/configure-oauth-consent), [when verification isn't needed](https://support.google.com/cloud/answer/13464323)
- [Refresh token expiry](https://developers.google.com/identity/protocols/oauth2)
- [Domain-wide delegation](https://knowledge.workspace.google.com/admin/apps/control-api-access-with-domain-wide-delegation), [secure-by-default organizations](https://docs.cloud.google.com/resource-manager/docs/secure-by-default-organizations)
- [Calendar scopes](https://developers.google.com/workspace/calendar/api/auth), [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
