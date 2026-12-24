# Gmail: sending email and reading bounces

What Gmail does with each request the app makes, from Google's own pages. The mock (`server/mocks/gmail.ts`) is built from this page: change both together.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. Nothing was sent to Gmail.
- **Compared with:** Google's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest) of the API, `gmail:v1` revision 20261214. It lists requests, fields and permissions, not errors.
- **Where HQ does this:** `server/email/` (`send.ts`, `bounces.ts`, `notices.ts`, `notice-source.ts`, `limit.ts`, `pace.ts`, `refusals.ts`) and `server/google/` (`client.ts`, `ask-again.ts`).
- **How to read it:** a fact ends with its source, such as [M1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.

## The short version

1. **A 200 from Gmail means "accepted", not "delivered".** Google says so itself, and says a sending limit can take several minutes to show [M1]. Only a bounce notice, which comes later, says an email failed.
2. **A send can't be safely repeated.** Gmail has no documented way to say "this is the same email" [M8]. After a timeout or a 5xx, the email may already have gone [M7].
3. **A bounce notice doesn't always mean a bad address.** The same kind of notice comes for a full inbox, a spam block, a server that was busy too long, or our own sending limit [M6].
4. **Changing the sending account's password ends HQ's access,** because the access includes Gmail permissions [M5].

## The workflow, in order

1. Ask Google for an access token (request 1).
2. Send one email (request 2). **HQ** repeats 1 and 2 for each person, taking turns under Gmail's limit a minute, and asks for a new token for every call.
3. 30 to 45 minutes later, and once a day, list the new notices from the mail system (requests 1 and 3).
4. Read each notice (requests 4 and 5), look up the email it's about in Sent (requests 6 and 7), and mark a bad address as bouncing.

## The requests

Gmail addresses start with `https://gmail.googleapis.com/gmail/v1/users/me/messages`. `me` is the account whose access is used [M2]. **HQ** asks for two permissions, `gmail.send` and `gmail.readonly` (`server/google/accounts.ts`). "Cost" is in Gmail's quota units [M9].

| | Request | Where | Permission HQ uses | We send | What comes back | Cost |
|---|---|---|---|---|---|---|
| 1 | `POST https://oauth2.googleapis.com/token` [M4] | `ask` in `server/google/client.ts`, before every call | None of its own | Form fields `grant_type=refresh_token`, `refresh_token`, `client_id`, `client_secret` | 200 with `access_token` and `expires_in` [M4] | Not a Gmail unit |
| 2 | `POST /send` [M2] | `sendEmails` in `server/email/send.ts` | `gmail.send` [M2] | `{"raw": "<the whole email as base64url>"}`, in the RFC 2822 format [M3] | 200 with a `Message`. **HQ** reads only `id` | 100 |
| 3 | `GET ?q=…` [M13] | `listNotices` in `server/email/bounces.ts` | `gmail.readonly` [M13] | `q=from:mailer-daemon after:<seconds>`, `includeSpamTrash=true`, `maxResults=500`, `pageToken` | `messages` (`id` and `threadId` only), `nextPageToken`, `resultSizeEstimate` [M13] | 5 |
| 4 | `GET /{id}?format=full` [M21] | `readOne` | `gmail.readonly` [M21] | Nothing else | A `Message`: `internalDate` and `payload` [M10] | 60 |
| 5 | `GET /{id}/attachments/{attachmentId}` [M22] | `readOne`, only when a delivery report is kept apart. At most 2 a notice, none over 100,000 bytes | `gmail.readonly` [M22] | Nothing else | `data`, as base64url [M10] | 20 |
| 6 | `GET ?q=rfc822msgid:<id> in:sent&maxResults=1` [M13] | `emailSent` | `gmail.readonly` | The `Message-ID` of the email the notice returns | As request 3 | 5 |
| 7 | `GET /{id}?format=metadata` [M21] | `emailSent` | `gmail.readonly` | Nothing else | `labelIds`, `internalDate` and the headers, with no body [M9, M10] | 20 |
| 8 | `GET /{id}?format=minimal` [M21] | `arrivedAt`, when a notice couldn't be read | `gmail.readonly` | Nothing else | `internalDate`, with no headers or body [M9, M10] | 20 |
| 9 | `GET ?maxResults=1` | `isAboutGoogle` in `bounces.ts` (is it the notice or Google that failed?), and `server/google/ask-again.ts` (does a refused account work again?) | `gmail.readonly` | Nothing else | As request 3. **HQ** ignores the content | 5 |

For each request, other permissions would also do, such as `gmail.modify` or `https://mail.google.com/` [M2, M13, M21, M22]. With `gmail.metadata` alone, `q` isn't allowed [M13].

**About the answers**
- Google shows no filled-in answer for any of these. The fields are from its description [M10]. An access token's shape is in [`token-ok.json`](../../server/mocks/answers/google-sign-in/token-ok.json).
- A list is newest first [M14], 100 a page unless asked, 500 at most [M13]. **HQ** reads up to 10 pages, then turns the list round to read the oldest first.
- A message's `payload` is the email taken apart: `mimeType`, `headers`, `body` and `parts`. A body's text is in `body.data` as base64url, unless it was stored apart. Then `body.attachmentId` is there instead [M10].
- `internalDate` is in milliseconds [M10]. In `q`, `after:` takes seconds, and a plain date would mean midnight Pacific time [M15].
- Gmail adds the `SENT` label itself to what's sent this way [M11].

**Unknown:** which fields a send returns. *Find out:* send one email to ourselves and keep the answer.

**Side effects on people**
- The person gets the email, and there's no request here that takes it back.
- A copy stays in the sending account's Sent mail [M11].
- It counts towards the account's daily limit, with anything else sent from that account by any app or person [M1].
- The reads change nothing in the mailbox.

## What HQ does around every call

- **It waits 10 seconds** for each answer, the token's too. After no answer it doesn't ask again at once: the work fails and is tried in a later delivery (a bounce notice is read once more).
- **A 429, a "too fast" 403 and a 5xx are tried again** after 1, 2, 4 and 8 seconds, 30 seconds of waiting at most. A time Google gives of 20 seconds or less is waited out. A longer one on a "too fast" answer ends the tries at once.
- **Work that fails 5 times** is left to the daily job.
- **A refused account is left alone.** Its work waits without using up a try, and HQ asks again with request 9 after 15, 30, 60 and then every 120 minutes, on the daily job, and on "Try now". An email someone is waiting for, such as a password reset, still gets its own try.
- **An address that bounces is skipped,** except for an email its owner just asked for.

## Errors

Google sends two levels: the HTTP status, and a JSON body whose `error.errors[0].reason` says which case it is [M1].

### Getting a token

| Error | Meaning | Try again? | What HQ does | What a person notices |
|---|---|---|---|---|
| `invalid_grant` | The refresh token expired or was ended, or the account was deleted or disabled [M4] | Not until the account is approved again | On a 400, marks this access as ended. Its work waits | Admins: "Google ended its access to the sending account.", with how many emails wait. The System page says which command gives new access. Whoever sent a group email: "HQ can't reach Gmail right now." Someone waiting for a password link: it doesn't come |
| `invalid_client` | The client secret is wrong [M4] | Not until it's fixed | Stops all of HQ's Google accounts and asks again at growing intervals | Email, calendars and uploads stop. Admins are told to ask the system admin, and the System page says how |
| `deleted_client` | The OAuth client was deleted. It can be restored for 30 days [M4] | Restore it, or make a new one and approve every account again | The same | The same |
| `admin_policy_enforced` | A Workspace admin's rules don't allow a permission [M4, M5] | Not until the admin allows it | Stops the sending account and asks again at growing intervals | "Google Workspace doesn't let HQ use the sending account.", and who can allow it |

If `GOOGLE_INTERNAL_CLIENT_ID` or `_SECRET` is missing, **HQ** asks nothing and shows the same as for a wrong secret.

**Unknown:** the HTTP status and body of each of these at the token address. Google names the codes on its sign-in errors without showing the token request's answer. The OAuth standard says 400, and allows 401 for `invalid_client` [M20]. *Find out:* send a made-up refresh token, then a real one with a made-up secret, from a throwaway client.

**When a refresh token stops working** [M5]: someone removes the app's access, it goes unused for six months, **the account's password changes (because of the Gmail permissions)**, the account has more than 100 refresh tokens for this client (the oldest stops, with no warning), access given for a limited time ran out, or an admin restricts the service. An "External" app still in "Testing" also loses it after 7 days. **HQ**'s own accounts use an "Internal" one.

### Sending

| Status, reason | Meaning | What Google says to do | What HQ does | What a person notices |
|---|---|---|---|---|
| 400 `badRequest` | Something is missing or invalid. The list of causes isn't complete [M1] | Read the message and fix the request | Takes it as this one email refused. The others still go. Three refused, with none of the same kind sent in 10 minutes, stops the job. At the last try it gives up on one or two | That one person gets nothing |
| 400 `failedPrecondition` | Gmail's page doesn't list it. Google's shared list: don't repeat until the state is fixed [M7] | | Takes it as about the account: the whole job fails and is tried later | Emails are late |
| 400 with no reason | | | The same | The same |
| 401 `authError` | The token is invalid or expired. A missing permission can also cause it [M1] | Get a new token. If that fails, approve the account again | The token is seconds old, so it stops the sending account | Shown as disconnected. Emails wait |
| 403 `domainPolicy` | A Workspace admin turned off Gmail apps [M1] | Ask the domain's admin | Stops the sending account. Emails wait | "Google Workspace has Gmail turned off for the sending account.", and who can turn it on |
| 403 `insufficientPermissions`, or `ACCESS_TOKEN_SCOPE_INSUFFICIENT` in `error.details` [M12] | A permission is missing. **Neither is on Gmail's error page** | | Emails wait without using up a try | Admins: HQ doesn't have permission to send from the account. The System page says which command gives new access, and that asks for every box |
| 403 `dailyLimitExceeded` | The **project's** own daily cap is used up [M1] | Raise the cap in Google Cloud | Holds all email (see below) | "The daily limit set for HQ in Google Cloud is reached." |
| 403 `rateLimitExceeded`, `userRateLimitExceeded` | Too fast [M1, M9] | Wait longer each time, starting at a second or more | Tries again as above. If that isn't enough, holds all email | A short delay, or "Gmail isn't taking more email from HQ for now." |
| 429, message ending `(Mail sending)` | The **account's** daily sending limit [M1] | Wait. It can last several hours. The answer has a retry time | Holds all email | The same words, with when HQ tries again. **An invitation or a password link can be hours late** |
| 429, `User-rate limit exceeded` | Bandwidth limit. It can last hours [M1] | The same | As too fast | As too fast |
| 429, `Too many concurrent requests for user` | Too many requests at once for this account [M1] | Fewer at once | As too fast | As too fast |
| 500 `backendError`, 502, 503, 504 | Google's own trouble [M1] | Wait longer each time and try again | Sends again as above, then fails and is tried later | A delay. **Sometimes the same email twice** |
| No answer, or a 200 without `id` | | | Fails and is tried later | The same |

**Holding email.** One email tries again after 15, 30, 60 and then every 120 minutes, or at the time Gmail gave (taken from the `Retry-After` header, the message or the details, if it's less than a day away). An email someone just asked for still gets a try. Once one goes through, the rest follow. The group email's page shows "Gmail isn't taking more email from HQ for now." and "HQ tries again at …", and the System page shows "Emails paused until …".

**Example answers** are in [`server/mocks/answers/gmail/`](../../server/mocks/answers/gmail/), one file for each case. The mock, the tests and this page use the same files, and [the list of examples](examples/README.md) says which are Google's own. Google shows examples for `badRequest`, `authError`, `dailyLimitExceeded`, `domainPolicy`, `rateLimitExceeded`, `userRateLimitExceeded` and `backendError` [M1], and no body for a 429.

### Reading

| Error | What HQ does | What a person notices |
|---|---|---|
| 404, the message isn't there [M1] | Counts that notice as unreadable, reports a count, reads on | Nothing |
| 401, or a refusal for the account | As for sending. The read stops where it is, and the rest is read later | As for sending |
| A permission is missing | The read stops | The System page says "Needs a permission", and which command gives new access |
| 429, 403 "too fast", 5xx, no answer | Tries again as above, then stops and reads the rest later. A notice that fails by itself is tried twice, then counted as unreadable | Bounces show later |

Reading changes nothing, so it's safe to repeat.

**About "What a person notices":** read from the code of HQ's screens, not seen running.

## What a bounce notice looks like

**What Google says** [M6]: it comes from "Mail Delivery Subsystem" (`mailer-daemon@googlemail.com`), in the inbox **or in spam**, and its subject is often "Delivery Status Notification (Failure)".

**What the standard says** (RFC 3464 [M16]): it's a `multipart/report` email with a `message/delivery-status` part, holding a block of fields for each person. This is from the standard's own published example. The address is the standard's, not a member's:

```
Reporting-MTA: dns; cs.utk.edu

Original-Recipient: rfc822;louisl@larry.slip.umd.edu
Final-Recipient: rfc822;louisl@larry.slip.umd.edu
Action: failed
Status: 4.0.0
Diagnostic-Code: smtp; 426 connection timed out
```

- `Action: failed` means it gave up. `Action: delayed` means it's **still trying**. One notice can hold both, for different people [M16].
- `Status` starts with 5 for a lasting failure and 4 for a temporary one. After a temporary one, sending later may work [M17].

| Status | Meaning [M17] | **HQ** marks the address? |
|---|---|---|
| `5.1.1`, `5.1.2`, `5.1.3`, `5.1.6`, `5.1.10` (the last is defined in [M23]) | No such mailbox or domain, not an address, moved | Yes |
| `x.2.1` | Mailbox turned off, perhaps for a while | No |
| `x.2.2` | Mailbox full | No |
| `x.4.x` | Network trouble | No |
| `x.7.x` | Blocked by a rule, such as a filter | No. It's about us or the message |

**HQ** counts only notices it can confirm are Google's, about an email in its Sent mail to the address that failed. It marks only for an email sent in the last 8 days. The others are reported as counts, with no addresses. A read takes 17 notices or a minute at most, and books the next a minute later.

**What a person notices:** officers see that the member's email bounces, and group emails skip them, until the address is corrected or an officer says it works.

## When an answer is lost, or a request is made twice

- Google's shared error list says a 504 can come back **even though the work was done**, and that it isn't always safe to repeat something after a 503 [M7]. That list covers all of Google's services. Gmail's own page says to try again [M1].
- Neither the send page nor the sending guide mentions a key that stops the same email going twice [M2, M3, M8].
- **HQ** writes a record before each send and marks it sent on a 200. With no answer, a 5xx or a crash between the two, it sends again. **So one person can get the same email twice.** A second copy is a smaller problem than a missing one.
- **A token asked for twice,** or any read made twice, changes nothing.
- **A possible check before sending again:** give each email an ID and search Sent for it (`rfc822msgid:`), as reading bounces does. **HQ** doesn't, because of the unknown below.

**Unknown**
- **Whether Gmail keeps the `Message-ID` we set, and returns it in its bounce notices.** Reading bounces depends on it: if not, no notice would ever be matched to an email. *Find out:* send one email to an address that doesn't exist, and compare the IDs.
- **How soon a sent email can be searched.** *Find out:* send one to ourselves and search at once.

## Limits

| Limit | Amount | How close HQ comes |
|---|---|---|
| Speed, per account in the project | 6,000 units a minute [M9] | 45 emails a minute is 4,500. Bursts of urgent email reach 55, or 5,500. A bounce read of 17 notices adds up to about 2,100, so both at once can go over, and HQ then waits and tries again |
| Speed, per project | 1,200,000 units a minute [M9] | Far below |
| Emails per account | 2,000 in any 24 hours [M18] | One email per person: 150 members is 150, or 7.5% |
| Different people | 3,000 in any 24 hours, 2,000 of them outside [M18] | As above |
| All recipients, counted each time | 10,000, and 3,000 outside [M18] | As above |
| Recipients of one email, through the API | 500 [M18] | 1 |
| Size of one email | 36,700,160 bytes for an upload [M10]. 25 MB with attachments in the Business, Education and Enterprise editions [M18] | A few KB, with no attachments |
| Trial accounts | 500 emails [M18] | Not a trial |
| After a sending limit | No sending for up to 24 hours. Receiving still works [M18] | |
| Cost | No charge on the Standard Tier [M9] | $0 |

- The day is a rolling 24 hours, and Google can change the limits without notice [M18].
- "Outside" means outside the **primary** domain, and other domains of the same organization count as outside [M18].
- **HQ**'s System page counts what HQ sent this day of the chapter's, against 2,000. It can't see anything else sent from the account, and its day isn't Google's rolling one.
- **Unknown:** whether the Nonprofits edition has these numbers. The page doesn't name it. *Find out:* ask Google Workspace support.

**Keeping out of spam** [M19]: every sender to personal Gmail accounts needs SPF or DKIM, and spam reports under 0.3%. Above 5,000 a day it also takes SPF, DKIM and DMARC together, and one-click unsubscribe on subscribed mail. None of the answers above shows any of this. Only a real email does.

## Unknown

- **The body of any 429,** and where its retry time is. *Find out:* can't be done safely on purpose. HQ keeps the answer, without addresses, with the first report of each limit.
- **What a missing permission really answers:** 401, or a 403 with which reason. HQ reads both kinds of 403 and takes a 401 as a refused sign-in. *Find out:* connect a test account without `gmail.readonly` and list its messages.
- **An address Gmail won't take:** a 400 at once, or a bounce later. *Find out:* send to a badly formed address and to a domain that doesn't exist.
- **What an empty search answers:** `messages` missing or empty. HQ takes both.
- **Whether a search `after:` a second includes that second.** HQ lists it again and passes over what it has read.
- **Whether `from:mailer-daemon` finds every notice,** and how soon after it arrives.
- **What Google's own notices look like as a whole,** including the headers HQ reads to tell they're Google's. *Find out, with the two above:* send to addresses that don't exist at Gmail and elsewhere, and keep the notices with made-up names.

## The mock

`server/mocks/gmail.ts`, with [the mock of signing in](google-sign-in.md#the-mock) for its tokens, on the dev site and on a computer with `APP_MOCKS=1`. Its page is `/test/mocks`.

- **It takes an email as this page says Gmail does,** and refuses one with no recipient, a malformed one, more than 500 of them, too many bytes, or past the limits a minute and a day. Every request counts toward the minute at the cost in the table above, reads included.
- **It plays:** refused, permission missing, access ended, too fast, service down, no answer, a lost answer (the email is kept), the sending limit, the project's limit, Gmail turned off, sign-in refused, and a wrong client secret. For the next call, or until changed.
- **Bounces:** `5.1.1`, `4.2.2` and `5.7.1`, in the inbox or in spam, with the report in the notice or as an attachment.
- **It doesn't play yet:** a limit that shows late, a notice about two people, a delayed one, and one from another mail system. Tests of the reading code cover the last three.

**Guesses in it,** until the unknowns above are settled: a malformed address is refused at once, the `Message-ID` we set is kept, `after:` includes its second, an empty search leaves out `messages`, a 401 for a wrong secret, and the bodies for a missing permission, a 404 and the sending limit.

## To find out once, with one real test account

One sitting, with an account made for it and nobody else's address: the send answer, a missing permission, the empty search, the `Message-ID`, and real bounces. Keep every answer, with addresses replaced, beside this page. Daily limits stay unknown until they happen.

## Sources

Read on 2026-12-23. "Updated" is the date on the page.

| | Page | Updated |
|---|---|---|
| M1 | [Resolve errors](https://developers.google.com/workspace/gmail/api/guides/handle-errors) | 2026-11-27 |
| M2 | [users.messages.send](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send) | 2026-04-15 |
| M3 | [Create and send email messages](https://developers.google.com/workspace/gmail/api/guides/sending) | 2026-09-10 |
| M4 | [OAuth 2.0 for web server apps](https://developers.google.com/identity/protocols/oauth2/web-server) | 2026-12-10 |
| M5 | [Refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration) | 2026-11-19 |
| M6 | [Fix bounced or rejected emails](https://support.google.com/mail/answer/6596) | not shown |
| M7 | Google's shared error codes: [code.proto](https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto) | not shown |
| M8 | No idempotency key: none appears in M2 or M3 | |
| M9 | [Quotas](https://developers.google.com/workspace/gmail/api/guides/quotas) | 2026-12-12 |
| M10 | [Machine-readable description](https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest), revision 20261214 | 2026-12-14 |
| M11 | [Manage labels](https://developers.google.com/workspace/gmail/api/guides/labels) | 2026-09-10 |
| M12 | Google's shared error reasons: [error_reason.proto](https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto) | not shown |
| M13 | [users.messages.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) | 2026-04-15 |
| M14 | [List Gmail messages](https://developers.google.com/workspace/gmail/api/guides/list-messages) | 2026-09-10 |
| M15 | [Search and filter messages](https://developers.google.com/workspace/gmail/api/guides/filtering) | 2026-09-10 |
| M16 | [RFC 3464](https://www.rfc-editor.org/rfc/rfc3464), delivery status notifications | 2003-01 |
| M17 | [RFC 3463](https://www.rfc-editor.org/rfc/rfc3463), mail status codes | 2003-01 |
| M18 | [Gmail sending limits in Google Workspace](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace) | 2026-12-17 |
| M19 | [Email sender guidelines](https://support.google.com/mail/answer/81126) | not shown |
| M20 | [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749), OAuth 2.0, section 5.2 | 2012-10 |
| M21 | [users.messages.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get) | 2026-04-15 |
| M22 | [users.messages.attachments.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages.attachments/get) | 2026-04-15 |
| M23 | [RFC 7505](https://www.rfc-editor.org/rfc/rfc7505), a domain that takes no mail | 2015-06 |

Google's developer pages are under CC BY 4.0 and their code samples under Apache 2.0, so the examples can be kept with a credit.
