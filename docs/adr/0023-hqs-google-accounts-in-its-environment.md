# HQ's own Google accounts are set up in its environment, not in the app

- **Status:** Proposed
- **Decided by:** Kingsley (2026-12-24: these are backend systems, so nothing about them belongs in the app's screens); the way it's done, tech lead, for #60
- **Date:** 2026-12-24
- **Replaces:** the Google connection screen, and how access is stored, in [0006](0006-how-hq-signs-in-to-google.md). Its two projects, its permissions and its refusal of domain-wide delegation stay

## In plain English

HQ sends email, keeps calendars and uploads files as three Google accounts of its own. An admin used to connect them on a screen in the app. Now each account is one secret setting on Vercel, like the database's address, and no screen in the app can add, change or connect one.

Google only gives access after someone signs in as the account and says yes. That happens on a computer: `pnpm google-account` opens Google's page, checks the answer, and copies the value to paste into Vercel. It's done once for each account, and again if Google ends the access.

## Context

- **A person has to approve, once.** The only way without that is a service account with domain-wide delegation, which could act as every account in the chapter's Workspace (0006).
- **Access belongs to the OAuth client that got it.** A refresh token works only for the client it was issued to [1], so the command has to ask as the client the live site uses, **App internal**.
- **That client can send its answer to a computer.** It's a "Web application" client. Google makes them use HTTPS, except for addresses on the computer itself [2], so `http://127.0.0.1:4180/approved` only has to be added to its list.
- **Nobody can read its secret again.** Google shows a client secret once, and Vercel never shows a Secret. A client can have two secrets at a time, and deleting one doesn't end the access already given [3], so a second one is made for the command and deleted afterwards.
- **Google ends access** when it's removed, after six months unused, and, for the sending account, when its password changes, because of the Gmail permissions [4].

## Decision

1. **Three variables,** each a Secret for Production only: `GOOGLE_SENDING_ACCOUNT`, `GOOGLE_CALENDAR_ACCOUNT` and `GOOGLE_FILES_ACCOUNT`. The value is `<address>:<refresh token>`, one text, so an address and another account's access can't be mixed up.
2. **The site starts without them.** A missing or malformed one is reported at start by its name, never its value. That account's work waits, and the rest of HQ runs. A site that didn't start would take everything down for one account.
3. **`pnpm google-account [sending|calendar|files]`** opens Google's page, takes the answer on 127.0.0.1 only, and checks that the right account approved with every permission HQ needs. The value goes to the clipboard, kept out of Windows's clipboard history, and is cleared when the person presses Enter. Nothing secret is printed, written to a file, or typed where the terminal's history keeps it.
4. **What Google said about a value** (it ended, it was refused) is kept in the table `google_access`, by a fingerprint of the value and never the value itself. A new value starts clean, so new access works from the first deploy that has it. It's noted only once Google has answered, so a value Google never answered about is asked about again.
5. **When access ends,** nothing changes for the work: it waits in order. PostHog's alert goes out by email, admins get a warning on every page saying whom to ask, and the System page tells the system admin which command to run and which setting to change. Opening the System page after the redeploy tries the new value, and what waited goes out.
6. **The dev site and a computer with mocks** get all three variables filled in, with accounts of the made-up Google. They use the same code as the live site, so sending, calendars and uploads work from the first start, and ended access, a missing permission and limits can be played there. The live site takes no made-up account: such a value counts as not set up.
7. **One thing stays in the app:** the folder uploads go to, which the system admin picks in Google's picker. HQ's permission covers only folders picked that way.

## Moving over

- Connections made in the app aren't carried over. They're encrypted in `google_connections` with `GOOGLE_TOKEN_ENCRYPTION_KEY`, and copying one out would show it to someone. Each account is approved once more.
- The new version never reads that table or the addresses in `chapter_settings`. Both stay for one release, because the version before is still running while this one deploys, and going back to it has to work. The release after drops them, and then the key can be deleted from Vercel.
- Until the variables are set, email and calendar changes wait and uploads are off. Setting them before this lands leaves no gap, because the version before ignores them.

## Consequences

- Changing an account, or renewing its access, takes someone with this code, the internal Google Cloud project and Vercel. An admin can't do it from a phone.
- A leaked value gives that account's email, calendars or uploads to someone who also has the client secret. Removing the app's access at Google ends it at once.
- The database no longer holds a way into Google, so a copy of a backup doesn't either.
- Every chapter running HQ needs one person who can run a command.

## Alternatives considered

- **Keep the screen, for the system admin only.** It still puts a backend secret's setup in the app, with an address on the public site that takes Google's answers.
- **A separate "Desktop app" client for the command.** Its access wouldn't work with the live site's client, so the live site would have to use a second client too.
- **Google's OAuth Playground,** with our client. It needs no command, but nothing checks the account or the permissions, and the secret and the access pass through another website.
- **The command writes to Vercel itself.** That needs a key that can change every setting of the live site, on a computer.

## Sources

Checked 2026-12-24.

1. [RFC 6749, section 6](https://www.rfc-editor.org/rfc/rfc6749#section-6)
2. [OAuth for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server)
3. [Manage OAuth clients](https://support.google.com/cloud/answer/15549257)
4. [Refresh token expiry](https://developers.google.com/identity/protocols/oauth2#expiration)
5. [Vercel's Secret variables](https://vercel.com/docs/environment-variables/sensitive-environment-variables)
