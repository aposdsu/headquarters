# Google: signing in, and connecting accounts

What Google does when someone signs in with it, and when an account is connected to the app. The mock (`server/mocks/google-sign-in.ts`) is built from this page: change both together.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. Nobody signed in.
- **Compared with:** Google's [description of its sign-in addresses](https://accounts.google.com/.well-known/openid-configuration), as it was on 2026-12-23. It has no revision number, and lists no errors.
- **How to read it:** a fact ends with its source, such as [G1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `server/auth.ts` with the package `better-auth` and `server/google/members-code.ts` (members), `server/google/approval.ts`, `accounts.ts`, `tokens.ts` and `client.ts` (HQ's own accounts), with the commands in `scripts/google/`, `member-calendar.ts` and `revoke.ts`.

## The short version

1. **Two Google projects.** The internal one is for the app's own three accounts. The members' one is for signing in, and later for members' own calendars.
2. **A person can untick permissions.** Google shows boxes whenever we ask for who they are plus anything else, even one thing [G3]. So "yes" never means "yes to all", and we have to check.
3. **Signing in works while the members' project is in "Testing".** Members' calendars don't, not for real use: a warning, and access that ends after 7 days [G4].
4. **Ending one permission ends them all,** for everything that person gave that project [G2].
5. **Google refuses to sign anyone in inside another app's own browser,** on its own error page [G2].

## The four flows

| | Project | We ask for | Kept |
|---|---|---|---|
| A. Sign in with Google | Members | `openid email profile` | The connection. The person has to connect it in settings first |
| B. Approve one of the app's accounts, with a command on a computer | Internal | `openid email` and that account's permissions | A refresh token, in the hosting's settings |
| C. Connect a member's own calendar (off at launch) | Members | Two calendar permissions | A refresh token, encrypted |
| D. Pick a file from Drive | Internal | `drive.file openid email` | Nothing. See `drive.md` |

**A to C go the same way:**
1. We send the person to Google (request 1).
2. Google asks them, and sends them back with a code, or with an error.
3. We trade the code for tokens (request 2).
4. We check who it is and what they allowed.
5. Later, B and C ask for a new access token when they need one (request 3).
6. Disconnecting gives the access back (request 5).

## Request 1: Google's own screen

`https://accounts.google.com/o/oauth2/v2/auth`, opened in the person's browser [G1]

| We send | Meaning |
|---|---|
| `client_id`, `response_type=code` | Who we are, and that we want a code |
| `redirect_uri` | Where to come back. Has to match one in Google Cloud exactly, down to the last slash [G1] |
| `scope` | What we ask for |
| `state` | A value we check when they return, so nobody can fake it [G1] |
| `code_challenge`, `code_challenge_method=S256` | A and C: a scrambled form of a secret we keep, so only we can use the code [G7] |
| `access_type=offline` | B and C: also give a refresh token [G1] |
| `prompt=consent` | B and C: show the screen every time, even if they said yes before [G1] |
| `login_hint` | B: fills in the address we expect. A help, not a rule: they can choose another [G2] |
| `include_granted_scopes=true` | C: the new access also covers what they gave this project before [G2] |

**They come back** with `?code=...&state=...`, or `?error=access_denied` if they said no [G2].

**Errors Google shows on its own page.** The person never comes back to us, so we don't know it happened [G2].

| Error | Meaning | What a person notices |
|---|---|---|
| `disallowed_useragent` | They opened our link inside another app, and that app shows pages in its own window instead of the real browser | Google's error page. Can happen to members who open a link from a chat app. Their password still works, and so does opening the page in Safari or Chrome |
| `redirect_uri_mismatch` | The return address isn't listed in Google Cloud | Google's error page, for everyone. It's a setup mistake |
| `org_internal` | Someone outside the organization used the internal project | Google's error page, for someone who tried to approve one of the app's accounts as themselves |
| `admin_policy_enforced` | Their Workspace admin doesn't allow the app | Google's error page. Could happen with a university account |
| `invalid_client`, `deleted_client` | The client is wrong or gone. A deleted one can be brought back for 30 days | Google's error page, for everyone |

## Request 2: trade the code for tokens

`POST https://oauth2.googleapis.com/token` with `grant_type=authorization_code`, `code`, `client_id`, `client_secret` and `redirect_uri` [G1]. A and C also send `code_verifier`, the secret behind request 1's `code_challenge`.

**What comes back** [G1]: `access_token`, `expires_in` in seconds, `id_token`, `scope`, `token_type`, and `refresh_token` only when we asked for offline access. **`scope` is what they allowed,** and the only place that says so [G3].

**The `id_token`** says who it is. Example claims: `server/mocks/answers/google-sign-in/id-token-claims.json`.
- `sub` never changes for a person. The email address can, so Google says never to use it to recognize someone [G1].
- It doesn't need its signature checked when it came straight from Google in this answer [G1].

**Errors:** `invalid_grant` when the code is invalid. Google says to start the sign-in again, and doesn't give the status [G2]. The standard says 400 [G6].

## Request 3: a new access token

`POST https://oauth2.googleapis.com/token` with `grant_type=refresh_token`, `refresh_token`, `client_id` and `client_secret` [G2]. The answer is like request 2's, without a new refresh token: `server/mocks/answers/google-sign-in/token-ok.json`.

**When a refresh token stops working** [G5]:
- The person took the access away
- Nobody used it for six months
- The password changed, when the permissions include Gmail. So only the sending account
- The person has more than 100 of them for this client. The oldest stops, with no warning
- The project is External and in "Testing": 7 days, unless we only ask who the person is

**HQ** marks the access as ended only on a 400 with `invalid_grant`.

## Request 4: who is this?

`GET https://openidconnect.googleapis.com/v1/userinfo` with the access token. That's the address Google publishes [G7]. Flow A only. HQ reads `sub`, `email`, `email_verified`, `name` and `picture`, waits 5 seconds, and accepts only an address Google has verified.

- People and their organizations can hold back some fields [G1].
- **Unknown:** whether `email_verified` comes as `true` or as the text `"true"`. Google's own example of the claims has the text [G1]. HQ takes both. *Find out:* one real sign-in, or Google's OAuth Playground.

## Request 5: give the access back

`POST https://oauth2.googleapis.com/revoke` with `token`, an access or a refresh token [G2].

- 200 when done, 400 with an error code when not [G2]. HQ takes a 400 as "already ended".
- **It ends everything the person gave that project,** in every one of its clients [G2]. So disconnecting a member's calendar also ends their Google sign-in permission. They keep the connection in the app, and Google just asks again next time.
- It can take a while to have its full effect [G2].

## The project's status

| | Internal project | Members' project |
|---|---|---|
| Audience | Internal: only the organization's own accounts [G4] | External: anyone with a Google account [G4] |
| Status | Doesn't have one [G4] | Not published yet, so in "Testing" |

**In "Testing"** [G4]:

| | Only signing in | Anything more, such as calendars |
|---|---|---|
| Who can use it | Anyone | Only people named in Google Cloud |
| Warning screen | No | Yes |
| Ends after 7 days | No | **Yes, the refresh token too** |

Members' calendars stay off until Google has approved the permissions they need, and nobody should test them on the live project.

## Unticked boxes

| We ask for | Boxes? [G3] |
|---|---|
| Only who they are (A) | No. Yes or no to everything |
| Who they are, and one or more others (B, D) | Yes, one for each other permission |
| Two or more others (C) | Yes |

An app the Workspace admin has marked as trusted skips the boxes, and gets everything or nothing [G2]. That's a setting of the whole Workspace, so it's not ours to change.

**Unknown:** whether the boxes start ticked. *Find out:* approve any account.

**HQ:** B keeps nothing unless every permission is there, and names the ones that are missing. C saves it, and calls the access ended when one is missing.

## What a person notices

| What happened | On our screen |
|---|---|
| A, they said no, or Google sent any error | "Couldn't sign in with Google. Use your email and password, or connect Google from Settings first." |
| Connecting A with another address | "That Google account uses ..." and what to do |
| Connecting A, already used by someone else | "That Google account is connected to another HQ account. Choose a different one." |
| B, they said no | In the terminal: "It wasn't approved on Google's page." |
| B, the wrong account | In the terminal: who approved, and who has to |
| B, a box was left unticked | In the terminal: what HQ couldn't do, such as "upload files", and to tick every box |
| C, a box was left unticked | "Google Calendar stopped working. Reconnect it to see your own events." |
| Google is down | C: "Couldn't connect to Google. Try again." A: the first line above. B: "Google's answer couldn't be used." |

**About "What a person notices":** read from the code of HQ's screens, not seen running.

**How long HQ waits:** 5 seconds to ask Google who someone is, and 10 for trading a code and for disconnecting.

## When an answer is lost

- **Trading the code:** a code works once [G1], so asking again fails. The person presses the button again. Google may have made a refresh token nobody has. It counts towards the 100.
- **A new access token:** ask again. Nothing is used up.
- **Giving access back:** ask again. A second time gives a 400.

## Limits

- 100 refresh tokens for each person and client [G5].
- Google also limits how fast new people can say yes, and doesn't give a number on these pages [G4].

## The mock

`server/mocks/google-sign-in.ts`, on the dev site and on a computer with `APP_MOCKS=1`. HQ sends the browser to its own consent page, `/test/mocks/google`, in place of Google's. That page looks nothing like Google's, says it's a mock, and never asks for a password.

- **On it a person** chooses a made-up account or types another address on `example.test`, unticks permissions one by one where Google shows boxes, and allows or cancels. It serves both projects, so flows A, B and C.
- **It keeps to this page:** a code works once, for ten minutes and for the address and client that asked. An access token ends after its time. A refresh token ends when the person ends access, when the access is given back, after six months without use, and when it's the oldest of more than 100. Giving one token back ends everything of that project. The `id_token` is signed, with a key each server makes up for itself.
- **It plays:** a refused code, access ended, a wrong client secret, service down, no answer, a lost answer (the code is used up), access that ends only a minute after it's given back, `email_verified` as `false`, as text and missing, and each error Google shows on its own page. Choose one on `/test/mocks`, which also lists who gave access, with a button to end it.
- **It doesn't play by itself:** the 7 days of "Testing", and access ending with a new password: set "Access ended". It takes any made-up account for the internal project, so set "Stopped: not in the organization" to see that page. Flow D has no mock yet, because Drive has none.

**Guesses in it,** until they're settled: the boxes start ticked, unticking every box counts as saying no, a wrong secret answers 401, and the error for a token that's already given back is `invalid_token`.


## Sources

Read on 2026-12-23. "Updated" is the date on the page.

| | Page | Updated |
|---|---|---|
| G1 | Google: [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) | 2026-11-19 |
| G2 | Google: [OAuth 2.0 for web server apps](https://developers.google.com/identity/protocols/oauth2/web-server) | 2026-12-10 |
| G3 | Google: [Granular permissions](https://developers.google.com/identity/protocols/oauth2/resources/granular-permissions) | 2026-11-19 |
| G4 | Google Cloud help: [Manage app audience](https://support.google.com/cloud/answer/15549945) and [Unverified apps](https://support.google.com/cloud/answer/7454865) | not shown |
| G5 | Google: [Refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration) | 2026-11-19 |
| G7 | Google's [description of its sign-in addresses](https://accounts.google.com/.well-known/openid-configuration) | not shown |
| G6 | [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749), OAuth 2.0: section 5.2 | 2012-10 |
