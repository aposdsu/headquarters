# QStash: background jobs

What QStash does with each request the app makes, and what it sends back to us, from Upstash's own pages. The mock (`server/mocks/qstash.ts`) is built from this page: change both together.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. Nothing was sent to QStash.
- **Compared with:** Upstash's [OpenAPI file](https://upstash.com/docs/qstash/openapi.yaml), version 2.0.0, as it was on 2026-12-23. It has no revision number. **It covers** every request we can make: publishing, schedules, messages, failed messages, keys and logs. **It doesn't cover** the calls QStash makes to us, how it repeats them, the 202 for a repeat, or the 412 and 429 for publishing.
- **Where HQ does this:** `server/jobs/` (`qstash.ts`, `routes.ts`, `schedule.ts`, `sweep-schedule.ts`) and the two routes in `app/api/jobs/`.
- **How to read it:** a fact ends with its source, such as [Q1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.

## The short version

1. **QStash repeats a job until we answer with a 2xx:** up to 3 more times, after about 12 seconds, 2½ minutes and 30 minutes [Q1]. So every job has to be safe to run twice. Ours are recorded step by step for that reason.
2. **Every attempt counts towards the 1,000 a day,** repeats and scheduled ones too [Q2].
3. **The same ID within 10 minutes is sent once** [Q3]. After that it's a new message.
4. **There's an official stand-in** for computers [Q4], but it can't run on the dev site, so we have [a mock](#the-mock).

## The workflow, in order

1. An action saves its work in our database, and asks QStash to call `/api/jobs/deliver`.
2. QStash calls us, with a signature. We check it before touching the database.
3. We do all the waiting work and answer 200, or 500 if any of it failed.
4. After a 500, no answer or a lost connection, QStash calls again.
5. Once a day a schedule calls `/api/jobs/sweep`, which picks up whatever was left.

## What we ask for

The address is `QSTASH_URL`, which differs by region. Every request has `Authorization: Bearer <QSTASH_TOKEN>`.

### Send a message: `POST /v2/publish/{address to call}`

Made in `server/jobs/qstash.ts`.

| We send | Meaning |
|---|---|
| The body, as JSON | Passed on to us unchanged [Q5]. At most 1 MB on the free plan [Q2]. **HQ** sends `{}`, or `{"job": "<key>"}` for a job with a time of its own |
| `Upstash-Delay: 90s` | Wait that long. At most 7 days on the free plan [Q2, Q6]. **HQ** keeps anything later in our own database |
| `Upstash-Deduplication-Id` | Only one message with this ID in 10 minutes [Q3] |

We don't set how often to repeat, so the default of 3 applies [Q1].

**What comes back** [Q3, Q7]:

| Status | Meaning | What a person notices |
|---|---|---|
| 200 | Accepted. `{"messageId": "..."}` | Nothing: the work starts within seconds |
| 202 | Accepted, but it's a repeat, so nothing new is sent. The `messageId` is the first one's, with `deduplicated: true` | Nothing |
| 400 | Something in the request is wrong. `{"error": "..."}` | What they did is saved. Its email or calendar change comes with the next job, or with the daily one at 6 AM |
| 401 | The token is wrong. `{"error": "..."}` | What they did is saved. Its email or calendar change is late until the token is fixed |
| 412 | The body is over the size limit [Q2] | The same as 400. Ours are tiny, so it can't really happen |
| 429 | Over the daily limit for a long time, and they couldn't reach us [Q2] | The same as 400 |

**Example answers** are in [`server/mocks/answers/qstash/`](../../server/mocks/answers/qstash/), one file for each case, and `examples/README.md` says which are the service's own. 

**About "What a person notices":** read from the code of HQ's screens, not seen running.

**HQ** waits 5 seconds, once. If anything goes wrong the work stays in our database, and goes out with the next call or the daily one.

**When the answer is lost:** ask again with the same ID. Upstash gives exactly this as the reason for the ID [Q3].

### The daily schedule: `POST /v2/schedules/{address}`, `GET /v2/schedules`, `DELETE /v2/schedules/{id}`

- Made in `server/jobs/sweep-schedule.ts`, through Upstash's own library. We choose the ID, `daily-sweep`, and making it again replaces it [Q8].
- The time is `CRON_TZ=<time zone> 0 6 * * *`. Any standard time zone name works [Q8].
- A new schedule can take up to 60 seconds to start [Q8].
- 10 schedules at most on the free plan [Q2]. We use one.

**Unknown:** whether the time follows the time zone's summer time. Upstash's page doesn't say. *Find out:* look at the time of the first call after March 14, 2027.

## What QStash sends us

`POST` to our address, with the body as we gave it and these headers [Q5]:

| Header | Meaning |
|---|---|
| `Upstash-Signature` | Proof that it's from QStash |
| `Upstash-Retried` | How many times it was tried before. The first try says 0 |
| `Upstash-Message-Id` | The message |
| `Upstash-Schedule-Id` | Only for a schedule |

**The signature** [Q9, Q10] is a signed token (HS256), made with our current signing key. It's right only if:
- `iss` is `Upstash`
- `sub` is the address we published to, even if QStash followed a redirect
- `exp` hasn't passed (5 minutes after it was made) and `nbf` has
- `body` is the SHA-256 of the body exactly as it arrived

Check it with the current key, then with the next one, so that changing the keys doesn't refuse real calls [Q11]. **HQ** does all of this through Upstash's library, and builds the address from `BETTER_AUTH_URL`. **If that setting doesn't match the address QStash calls, every call is refused.** A call that fails the check gets a 401, "Not from QStash", and QStash treats that like any other failure.

**What our answer does** [Q1]:

| We answer | QStash does | What a person notices |
|---|---|---|
| Any 2xx | Finished | Nothing |
| Anything else, or nothing for 15 minutes on the free plan [Q2] | Tries again: after 12 seconds, 2 minutes 28, 30 minutes 8 | A delay of seconds to half an hour. After the last try, the next job or the daily one picks it up |
| With a `Retry-After` | Waits that long instead, up to a day | We don't send it |
| 489 with `Upstash-NonRetryable-Error: true` | Gives up at once | We don't send it |

After the last try the message goes to a list of failed ones, kept for 3 days on the free plan [Q2, Q12]. **HQ** doesn't look at that list. The daily call picks the work up from our own database.

## Limits, on the free plan [Q2]

| Limit | Amount |
|---|---|
| Messages a day, every attempt counted | 1,000 |
| Data a month | 50 GB |
| One message | 1 MB |
| Longest delay | 7 days |
| Longest we may take to answer | 15 minutes. Ours stop after 5 |
| Delivered at the same time | 10 |
| Schedules | 10 |

- The daily limit is a soft one. Going over now and then blocks nothing. Going over for a long time can end in 429s [Q2].
- There's no limit on how fast messages can be sent. They wait their turn and aren't lost [Q2].
- Regions are independent, each with its own token and keys, and "Usage in each region is tracked and billed independently" [Q13].

**Unknown:** whether each region has its own free 1,000, and when the day starts. HQ's own count uses the UTC day, and the System page shows it.

## Side effects on people

None directly. A message only makes us do work we'd already saved. What a repeat does to people depends on that work.

## The mock

`server/mocks/qstash.ts`, on the dev site and on a computer with `APP_MOCKS=1`. Its page is `/test/mocks`. It takes what HQ books, and calls HQ signed, with the same repeats and IDs as above.

**Nothing in it runs on a timer,** so nothing keeps the dev database awake:
- A message due within a minute is waited for by the server that took it. That covers all email someone just asked for, and the first repeat.
- A later one stays in the database. It goes when its time has come and HQ next books something, or when someone opens the mock's page.
- The daily job never runs by itself. The page has a button.

**It plays:** refused, a wrong token, too many, service down, no answer, a lost answer (the message is kept), delivered twice, out of order, and signed with the wrong key. Making, listing and deleting the daily schedule fail the same ways.

**It doesn't:** jump ahead in time (HQ leaves a job alone before its own time, so HQ's clock would have to move too), send to the list of failed messages, or read `Retry-After` and 489, which HQ never sends. A 5xx for publishing isn't on Upstash's pages, so its body is a guess.

**Why not Upstash's own server for computers** (`npx @upstash/qstash-cli dev`, or a Docker image [Q4]): it's a program that has to keep running, which a site on Vercel hasn't got, it keeps everything in memory, and nothing says it can fail on purpose. One mock then does for both the dev site and a computer. It's still good for checking the mock against: it takes the same four settings.

**Don't use `QSTASH_DEV=true` or `devMode`** with it. They make Upstash's library download and start a program by itself, and ignore the address, token and keys we give it [Q4].

## Read for Services

Services' QStash page reads `GET /v2/logs?count=15` (what QStash did lately; it keeps 3 days on the free plan) and `GET /v2/dlq` (messages it couldn't deliver), with `QSTASH_TOKEN`: QStash has no read-only token. Neither sends a message, so neither counts against the 1,000 a day. Asked when the page opens, on coming back after more than a minute and on Refresh, never within 30 seconds of the last answer. Without the token, the page says the app has no key yet.

## Sources

Read on 2026-12-23. None of these pages shows when it was updated.

| | Page |
|---|---|
| Q1 | [Retry](https://upstash.com/docs/qstash/features/retry) |
| Q2 | [QStash pricing](https://upstash.com/pricing/qstash), the comparison table and the questions |
| Q3 | [Deduplication](https://upstash.com/docs/qstash/features/deduplication) |
| Q4 | [Local development](https://upstash.com/docs/qstash/howto/local-development) |
| Q5 | [Receiving messages](https://upstash.com/docs/qstash/howto/receiving) |
| Q6 | [Delay](https://upstash.com/docs/qstash/features/delay) |
| Q7 | [Machine-readable description](https://upstash.com/docs/qstash/openapi.yaml), version 2.0.0. It lists 200, 400 and 401 for publishing |
| Q8 | [Schedules](https://upstash.com/docs/qstash/features/schedules) |
| Q9 | [Verify signatures](https://upstash.com/docs/qstash/howto/signature) |
| Q10 | [Security](https://upstash.com/docs/qstash/features/security) |
| Q11 | [Roll signing keys](https://upstash.com/docs/qstash/howto/roll-signing-keys) |
| Q12 | [Dead letter queue](https://upstash.com/docs/qstash/features/dlq) |
| Q13 | [Regions](https://upstash.com/docs/qstash/howto/multi-region) |
