# Gmail: sending email and reading bounces

What Gmail does with each request the app makes, from Google's own pages. A mock and its tests should be built from this page, not from memory.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. Nothing was sent to Gmail.
- **Compared with:** Google's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest) of the API, `gmail:v1` revision 20261214. It lists requests and fields, not errors.
- **Where HQ does this:** `server/email/` (`send.ts`, `bounces.ts`, `pace.ts`, `refusals.ts`) and `server/google/client.ts`.
- **How to read it:** a fact ends with its source, such as [S1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.

## The short version

1. **A 200 from Gmail means "accepted", not "delivered".** Google says so itself, and says a daily limit can take several minutes to show [S1]. Only a bounce notice, minutes to days later, says an email failed.
2. **A send can't be safely repeated.** Gmail has no documented way to say "this is the same email". After a timeout or a 5xx, the email may already have gone [S7, S8].
3. **A bounce notice doesn't always mean a bad address.** The same kind of notice comes for a full inbox, a spam block, a server that was busy too long, or our own sending limit [S6].
4. **Changing the sending account's password ends the app's access,** because the access includes Gmail permissions [S5].

## The whole workflow, in order

1. Ask Google for an access token (request 1).
2. Send one email (request 2). Repeat 1 and 2 for each person. **HQ** asks for a new token for every call.
3. 30 to 45 minutes later, and once a day, list new notices from Gmail's mail system (requests 1 and 3).
4. Read each notice in full (requests 1 and 4), and mark bad addresses as bouncing.

## Request 1: an access token

| | |
|---|---|
| Address | `POST https://oauth2.googleapis.com/token` [S4] |
| Where | `server/google/client.ts`, before every call |
| Permission | None of its own. The token gets the permissions given when the account was connected |
| We send | Form fields `grant_type=refresh_token`, `refresh_token`, `client_id`, `client_secret` [S4] |

**What comes back:** 200, with a token that works for `expires_in` seconds. Google's example [S4]:

See `examples/google-sign-in/token-ok.json`.

**Errors**

| Error | Meaning | What to do | What HQ does | What a person notices |
|---|---|---|---|---|
| `invalid_grant` | The refresh token expired or was ended, or the account was deleted or disabled [S4] | Ask an admin to connect the account again | Marks the account disconnected when it comes with a 400. Emails wait | Admins: "Needs reconnecting" and how many emails are waiting. Whoever sent a group email: "HQ can't reach Gmail right now." Someone waiting for a password link: nothing, it just doesn't come |
| `invalid_client` | The client secret is wrong [S4] | Fix `GOOGLE_INTERNAL_CLIENT_SECRET` | Fails, and is tried again later | Emails are late until it's fixed |
| `deleted_client` | The OAuth client was deleted. It can be restored for 30 days [S4] | Restore it, or make a new one and reconnect | The same | The same |
| `admin_policy_enforced` | A Workspace admin restricted one of the services [S5] | Ask the Workspace admin | The same | The same |

**Unknown:** the HTTP status and full body of each of these. Google's page names the codes without showing the answers. The OAuth standard says 400, and allows 401 for `invalid_client` [S20]. Google's pages don't say they follow it. *Find out:* send a made-up refresh token, then a real one with a made-up secret, from a throwaway client.

**When a refresh token stops working** [S5]: someone removes the app's access, it goes unused for six months, **the account's password changes (because of the Gmail permissions)**, the account has more than 100 refresh tokens for this client (the oldest stops, with no warning), or an admin restricts the service. For an app whose users are "External" and still in "Testing", it also ends after 7 days. Ours is "Internal".

## Request 2: send one email

| | |
|---|---|
| Address | `POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send` [S2] |
| Where | `sendEmails` in `server/email/send.ts` |
| Permission | One of `gmail.send`, `gmail.compose`, `gmail.modify` or `https://mail.google.com/` [S2]. We ask for `gmail.send` |
| We send | `{"raw": "<the whole email, as base64url>"}`. The email has to follow RFC 2822 [S3] |
| Cost | 100 quota units [S9] |

**What comes back:** 200 with a `Message` [S2]. Google shows no example answer on this page. From its description of `Message`, the fields are `id`, `threadId`, `labelIds`, `snippet`, `historyId`, `internalDate`, `payload`, `sizeEstimate` and `raw` [S10]. **HQ** needs only `id`.

**Unknown:** which of those fields a send returns. *Find out:* send one email to ourselves and keep the answer.

**Side effects on people**
- The person gets the email, with no way to take it back.
- A copy goes in the sending account's Sent mail: Gmail adds the `SENT` label itself [S11].
- It counts towards the account's daily limit, with anything else sent from that account, by any app or person [S1].

**Errors.** Google sends two levels: the HTTP status, and a JSON body whose `error.errors[0].reason` says which case it is [S1]. The bodies in the examples are Google's own examples.

| Status, reason | Meaning | What Google says to do | What HQ does | What a person notices |
|---|---|---|---|---|
| 400 `badRequest` | Something is missing or invalid. The list isn't complete [S1] | Read the message and fix the request | Counts as Gmail refusing this one email. The others still go. Three refused with nothing going out stops the job | That one person gets nothing |
| 401 `authError` | The access token is invalid or expired. A missing permission can also cause it [S1] | Get a new token. If that fails, connect the account again | Fails, and is tried again later | Emails are late |
| 403 `dailyLimitExceeded` | The **project's** own daily cap is used up [S1] | Raise the cap in Google Cloud | Waits for the next day | Whoever sent a group email: "Gmail's daily limit was reached", and when the rest goes. Everyone else just waits |
| 403 `domainPolicy` | A Workspace admin turned off Gmail apps [S1] | Ask the Workspace admin | Fails like any other refusal | Emails are late until it's fixed |
| 403 `insufficientPermissions` | A permission is missing. **HQ's guess at Google's answer:** it isn't on Gmail's list | | The email waits without using up a try | Admins: the Google connection page asks them to connect the account again |
| 403 `rateLimitExceeded`, `userRateLimitExceeded` | Too fast [S1] | Wait longer each time, starting at a second or more | Tries again after 1, 2, 4 and 8 seconds | A short delay |
| 429, message ending `(Mail sending)` | The **account's** daily sending limit [S1] | Wait. It can last several hours. The answer carries a retry time | Waits for the next day in the chapter's time zone | The same as the daily limit above. **An invitation or a password link can be a day late** |
| 429, `User-rate limit exceeded` | Bandwidth limit [S1] | The same | Treated as too fast: gives up after about 15 seconds and tries again later | A delay of minutes |
| 429, `Too many concurrent requests for user` | Too many calls at once for this account [S1] | Fewer at once | The same | A delay of minutes |
| 500 `backendError`, 502, 503, 504 | Google's own trouble [S1] | Wait longer each time and try again | Sends again after 1, 2, 4 and 8 seconds. See "When an answer is lost" | A short delay. **Sometimes the same email twice** |

**Example answers** are in `examples/gmail/`, one file for each case, and `examples/README.md` says which are the service's own. Google shows no body for a 429, so there is none.

**About "What a person notices":** read from the code of HQ's screens, not seen running.

**Unknown**
- **The body of any 429.** Google gives the message and says there's a retry time, but not where it is or what it looks like. *Find out:* can't be done safely on purpose. Keep the body, without addresses, the first time it happens.
- **What a missing permission really answers.** HQ expects a 403 `insufficientPermissions`. Gmail's error page names 401 [S1]. Google's shared error list has a different name for it, `ACCESS_TOKEN_SCOPE_INSUFFICIENT`, in a different place in the body [S12]. *Find out:* connect a test account without `gmail.readonly` and list its messages. Nobody gets an email.
- **`failedPrecondition` with a 400.** HQ treats it as a problem with our account. Google's shared list says 400 is right for it, and that it means "don't try again until something is fixed" [S7]. Gmail's page doesn't say when it's used.
- **An address Gmail won't take:** whether it's a 400 at once or a bounce later. *Find out:* send to an address with a wrong shape, such as two dots together, and to a domain that doesn't exist.

## Request 3: list the bounce notices

| | |
|---|---|
| Address | `GET https://gmail.googleapis.com/gmail/v1/users/me/messages` [S13] |
| Where | `readBounces` in `server/email/bounces.ts` |
| Permission | We have `gmail.readonly`, which is enough [S10]. With `gmail.metadata` alone, `q` isn't allowed [S13] |
| We send | `q=from:mailer-daemon after:<seconds>`, `includeSpamTrash=true`, and `pageToken` for the next page |
| Cost | 5 quota units [S9] |

**What comes back:** newest first [S14], up to 100 unless we ask for more, and at most 500 [S10]. Each message has only `id` and `threadId`. The shape, from Google's page [S13]:

`examples/gmail/list-last-page.json` and `list-more-pages.json`, built from that shape.

- `after:` takes seconds since 1970. A plain date would mean midnight Pacific time [S15].
- `resultSizeEstimate` is only an estimate [S13].

**Side effects:** none. Reading doesn't change the mailbox.

**Errors:** the same as for sending. There is nothing to repeat by mistake, so trying again is safe.

**Unknown**
- What comes back when nothing matches: whether `messages` is missing or empty. HQ takes both. *Find out:* search for something that isn't there.
- Whether `from:mailer-daemon` finds every notice. Google's help gives the sender as `mailer-daemon@googlemail.com` [S6], but doesn't say how `from:` matches part of an address, and other mail systems send notices under other names. *Find out:* cause one bounce through Gmail and one from another provider, and search.
- How soon after a notice arrives a search finds it.

## Request 4: read one notice

| | |
|---|---|
| Address | `GET https://gmail.googleapis.com/gmail/v1/users/me/messages/{id}?format=full` [S10] |
| Where | `readBounces` in `server/email/bounces.ts` |
| Permission | `gmail.readonly` [S10] |
| Cost | 60 quota units for `full`, 20 for `metadata`, which has the headers but no body [S9, S10] |

**What comes back:** a `Message` whose `payload` is the email taken apart: `mimeType`, `headers` (name and value), `body`, and `parts`, each with the same fields. A body's text is in `body.data` as base64url, **unless it was stored as a separate attachment**. Then `body.attachmentId` is there and the text has to be fetched with another request [S10].

**Error:** 404 when the message isn't there [S1].

## What a bounce notice looks like

**What Google says** [S6]: it comes from "Mail Delivery Subsystem", in the inbox **or in spam**, and its subject is often "Delivery Status Notification (Failure)".

**What the standard says** (RFC 3464 [S16]): it's a `multipart/report` email with a part of type `message/delivery-status`, holding a block of fields for each person. This is the end of the standard's own published example. The address in it is the standard's, not a member's:

```
Reporting-MTA: dns; cs.utk.edu

Original-Recipient: rfc822;louisl@larry.slip.umd.edu
Final-Recipient: rfc822;louisl@larry.slip.umd.edu
Action: failed
Status: 4.0.0
Diagnostic-Code: smtp; 426 connection timed out
```

- `Action: failed` means it gave up. `Action: delayed` means it's **still trying**. One notice can hold both, for different people: the standard's second example does [S16].
- `Status` starts with 5 for a lasting failure and 4 for a temporary one. A temporary one can still end in `failed`, and sending again later may work [S17].

| Status | Meaning [S17] | Is the address bad? |
|---|---|---|
| `5.1.1` | No such mailbox | Yes |
| `5.1.2` | No such domain | Yes |
| `x.2.1` | Mailbox turned off | For now |
| `x.2.2` | Mailbox full | No |
| `x.4.x` | Network trouble, or it took too long | No |
| `x.7.x` | Blocked by a rule, such as a spam filter | No. It's about us or the message |

**Why a notice comes, in Google's help** [S6]: the address doesn't exist, the email was flagged as spam or put off for now, **we reached our own sending limit**, the other side had a temporary problem, or their inbox is full.

**Unknown**
- **`X-Failed-Recipients`,** the header HQ looks at first. None of the sources here mentions it.
- **The subject of a "still trying" notice.** HQ looks for "(delay)" or "delayed". Google's help gives only the failure subject.
- **What Gmail's own notice looks like as a whole.** *Find out all three:* send to an address that doesn't exist at Gmail, one at another provider, and one whose server never answers. Keep the three notices, with made-up names, as the mock's examples.

**How long HQ waits:** 10 seconds for each answer, from Gmail and from the token request. After no answer it doesn't ask again at once, as it does after a 5xx: the job runs again later.

## When an answer is lost

- Google's shared error list says a 504 can come back **even though the work was done**, and that it isn't always safe to repeat something after a 503 [S7]. That list covers all of Google's services. Gmail's own page just says to try again [S1].
- Neither the send page nor the guide mentions a key or a name that stops the same email going twice [S2, S3].
- So after a timeout, a dropped connection or a 5xx, nobody can tell from the answer whether the person got it.

**HQ** writes a record before each send, and sends again when no answer came. **So one person can get the same email twice.** This is a known limit: a second copy is a smaller problem than a missing one.

**A way to check, using only what we have:** Gmail's search can find an email by its own ID, with `q=rfc822msgid:<id>` [S13], and `gmail.readonly` allows that search. If each email had an ID we chose, a retry could first look whether it's already in Sent. **Unknown:** whether Gmail keeps the `Message-ID` we set, and how soon Sent can be searched. *Find out:* one email to ourselves with a chosen ID, then search.

## Limits

| Limit | Amount | Source |
|---|---|---|
| Speed, per account | 6,000 units a minute: 60 emails, or fewer with reads in between | [S9] |
| Emails, per account | 2,000 in any 24 hours | [S18] |
| Different people | 3,000 in any 24 hours, of which **2,000 outside** | [S18] |
| All recipients counted each time | 10,000, of which 3,000 outside | [S18] |
| People in one email, through the API | 500 | [S9, S18] |
| Trial accounts | 500 emails | [S18] |
| After reaching one | No sending for up to 24 hours. Receiving still works | [S18] |

- The day is a rolling 24 hours, not midnight to midnight, and Google can change the limits without notice [S18].
- "Outside" means outside the **primary** domain, and other domains of the same organization count as outside [S18].
- **HQ** sends one email per person, at most about 45 a minute, and never more than 55. An email to 100 members is 100 messages, 5% of a day's.
- **Unknown:** whether the Nonprofits edition has these numbers. The page has a table for paid accounts and one for trials, and doesn't name Nonprofits. *Find out:* ask Google Workspace support.

**Keeping out of spam** [S19]: every sender to personal Gmail accounts needs SPF or DKIM, and complaints under 0.3%. Above 5,000 a day it also takes SPF, DKIM and DMARC together, and one-click unsubscribe on subscribed mail. No API answer shows any of this. Only a real email does.

## What a mock has to be able to do

- **Send:** keep the email so a test can read it, and answer 200. Also: 400 for one address; 401; each 403; each 429; 500, 503 and 504; no answer at all.
- **Lost answer:** keep the email, then answer 504 or nothing. This is the only way to see whether we send twice.
- **Late limit:** answer 200 for a few minutes past the limit, then 429.
- **Bounce:** put a notice in the inbox or in spam, minutes later: `5.1.1`, `4.2.2`, `5.7.1`, one with two people of whom one is `delayed`, one with no `X-Failed-Recipients`, one from another mail system, and one whose status part is an attachment.
- **Access:** the refresh token ends (password changed), the secret is wrong, a permission is missing.
- **Pages:** more than 100 notices, so a second page is needed.

Until the unknowns are settled, those answers in the mock are guesses, and their tests should say so.

## To find out once, with one real test account

One sitting, with an account made for it and nobody else's address: the send answer, the shape of a missing permission, the empty list, a chosen `Message-ID`, and three real bounces. Keep every answer, with addresses replaced, beside this page. Daily limits stay unknown until they happen.

## Sources

Read on 2026-12-23. "Updated" is the date on the page.

| | Page | Updated |
|---|---|---|
| S1 | Gmail API: [Resolve errors](https://developers.google.com/workspace/gmail/api/guides/handle-errors) | 2026-11-27 |
| S2 | Gmail API: [Method users.messages.send](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send) | 2026-04-15 |
| S3 | Gmail API: [Create and send email messages](https://developers.google.com/workspace/gmail/api/guides/sending) | 2026-09-10 |
| S4 | Google Identity: [OAuth 2.0 for web server apps](https://developers.google.com/identity/protocols/oauth2/web-server) | 2026-12-10 |
| S5 | Google Identity: [Refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration) | 2026-11-19 |
| S6 | Gmail Help: [Fix bounced or rejected emails](https://support.google.com/mail/answer/6596) | not shown |
| S7 | Google's shared error codes: [code.proto](https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto) (`UNAVAILABLE`, `DEADLINE_EXCEEDED`, `FAILED_PRECONDITION`) | not shown |
| S8 | No idempotency key: absence from S2 and S3, both read in full | |
| S9 | Gmail API: [Quotas](https://developers.google.com/workspace/gmail/api/guides/quotas) | 2026-12-12 |
| S10 | Gmail API's [machine-readable description](https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest), revision 20261214 | 2026-12-14 |
| S11 | Gmail API: [Manage labels](https://developers.google.com/workspace/gmail/api/guides/labels) | 2026-09-10 |
| S12 | Google's shared error reasons: [error_reason.proto](https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto) | not shown |
| S13 | Gmail API: [Method users.messages.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) | 2026-04-15 |
| S14 | Gmail API: [List Gmail messages](https://developers.google.com/workspace/gmail/api/guides/list-messages) | 2026-09-10 |
| S15 | Gmail API: [Search and filter messages](https://developers.google.com/workspace/gmail/api/guides/filtering) | 2026-09-10 |
| S16 | [RFC 3464](https://www.rfc-editor.org/rfc/rfc3464), delivery status notifications: section 2.3.3 and appendix E | 2003-01 |
| S17 | [RFC 3463](https://www.rfc-editor.org/rfc/rfc3463), mail status codes: sections 2 and 3 | 2003-01 |
| S18 | Google Workspace: [Gmail sending limits](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace) | 2026-12-17 |
| S19 | Gmail Help: [Email sender guidelines](https://support.google.com/mail/answer/81126) | not shown |
| S20 | [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749), OAuth 2.0: section 5.2 | 2012-10 |

Google's developer pages are under CC BY 4.0 and their code samples under Apache 2.0, so the examples can be kept with a credit.
