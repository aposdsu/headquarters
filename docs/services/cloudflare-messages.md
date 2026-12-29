# Cloudflare Workers and Durable Objects: private messages

What the messages service depends on from Cloudflare, on the free plan. **Messages are part of the January 1 launch, switched on once finished and checked.** The design is in [the decision record](../adr/0001-private-messages-on-durable-objects.md); this page is only about Cloudflare. Files are kept in R2: see `r2.md`.

- **Kept true by:** whoever changes what HQ relies on here, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below, and 2026-12-24 for "Visiting other sites".
- **How to read it:** a fact ends with its source, such as [W1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `workers/messages/` (the service), `lib/messages/` (what both sides share) and `server/messages/usage.ts` (how much is used).

## What HQ relies on

- **One object holds every chat.** Cloudflare runs exactly one copy of it, one step at a time, with its own small database.
- **It sleeps after about 10 seconds without anything to do, and connections stay open** [W4]. While it sleeps, its time isn't counted.
- **Connections do end:** when a phone loses signal, and when new code goes out [W5, W6]. Cloudflare's advice is to connect again after a growing, random wait [W5].
- **One alarm at a time.** It runs at least once, so it can run twice. If it fails it's tried up to 6 more times, from 2 seconds on, and then not again [W7]. So the service catches its own errors and sets the next alarm itself.
- **It can go back to any moment of the last 30 days,** all of it together [W8].
- **A copy of the database at a time in the last 30 days** can be downloaded, without waking the object or changing it [W22]. The newest writes can be missing. It's a ZIP with `main.sqlite` and its log, and `INCOMPLETE.txt` when it isn't whole. Two at once and 10 a minute for the account. **HQ:** `scripts/messages/restore-chat.ts` uses it to restore one chat.
- **Its classes are listed in `exports`,** and Cloudflare makes, renames or deletes them to match on each deploy [W11].

## Limits, and what happens at each

For the whole Cloudflare account, and they start over at 00:00 UTC: 4 PM in San Diego in winter, 5 PM in summer.

| Limit | Amount | At the limit |
|---|---|---|
| Requests to the object | See Cloudflare's page [W2]. Opening a connection and an alarm count as one each. Messages coming in count as one for every 20 on the bill, going out nothing | Its calls "may fail with an error" [W2] |
| Rows written | 100,000 a day. Deleting counts, and so does each alarm set [W2] | Calls and writes to the object fail with a 503, `Error: Exceeded allowed rows read or written in Durable Objects free tier.`, until 00:00 UTC. See "What was seen at a limit" |
| Rows read | 5 million a day [W2] | The same |
| Time awake | 13,000 GB-seconds a day [W2] | The same |
| Stored | 5 GB in all, and 1 GB in one object [W1] | Writing fails with `SQLITE_FULL`. Reading and deleting still work [W1] |
| Processor time in the Worker | 10 ms a request [W3] | Error 1102 [W9] |
| Other services in one request | 50 [W3] | Fails |
| One object | About 1,000 requests a second [W1] | "Overloaded" |

There's no bill on the free plan. **What a member notices at a daily limit:** by the design, "Messages are paused until 5:00 PM." The rest of HQ isn't affected.

### What was seen at a limit

Measured on 2026-12-24 Pacific (2026-12-25 UTC) on a throwaway copy ([limits run](https://github.com/aposdsu/headquarters/actions/runs/51693270985), [error while blocked](https://github.com/aposdsu/headquarters/actions/runs/51710129502)).

- **It comes late.** About 184,000 rows were written for the day against 100,000 and every write was answered until about 00:24 UTC. Cloudflare's email came at 02:32 UTC.
- **What stops isn't settled.** The email says requests that write rows return errors. The error run got a 503 for a call that runs no SQL and for a write alike, and its connection was the Worker's own pause socket, so reading and starting the object weren't shown.
- **HQ is told.** HQ's own call to the Worker got 503 with `{"ok":false,"pausedUntil":...}`, the time of the next 00:00 UTC.
- **Cloudflare emails the account** with the reset time: "Service requests are temporarily blocked. You have exceeded the daily Durable Objects free tier limit of 100,000 rows_written. Durable Objects requests that incur rows_written will return errors until the limit resets on 2026-12-26 at 00:00:00 UTC."
- **It resets at 00:00 UTC,** which is 4 PM Pacific in winter.
- **WebSocket messages and the cut-off:** 110,000 small messages over 100 connections were all answered, but so was everything past the row limit for a while, so this doesn't show how the cut-off counts them. Still to find out.

## How it fails

| What the code sees | Meaning | Try again? |
|---|---|---|
| An error marked `retryable` | A passing fault. The message may have been saved | Yes, because each message has its own ID [W10] |
| An error marked `overloaded` | Too much at once | **No,** that makes it worse [W10] |
| "reset because its code was updated" | New code went out. What was saved is safe, what was only in memory is gone [W6] | Yes |
| Any error | The handle to the object can be broken for good | With a new one [W10] |
| Close code 1006 | The connection ended with no goodbye. The code doesn't say why [W5] | Connect again |

## Deploying and going back

**HQ:** `.github/workflows/messages.yml` runs `scripts/messages-live.ts`. It starts when a merge to `main` changes the service, and by hand. After the switch to `staging`, a merge there changes only the previews' copy, and the live copy is deployed from `main` when the version moves to it. How to use it is in `docs/runbooks/messages-service.md`.

- **New code reaches an object that's awake within 5 minutes.** It moves over when it next sleeps, and its connections stay open. If it hasn't slept by then, it restarts and they close [W12]. **HQ:** the live copy keeps that. The previews' copy, and going back, ask for the new code at once.
- **For a moment, the Worker can be newer than the object it calls** [W13]. So a change to what they say to each other is added first and removed in a later deploy.
- **A deploy that fails its class check changes nothing,** and lists every problem at once [W11].
- **Going back** makes an earlier version the running one. What's stored isn't touched [W14].
- **It can't go back past a change to a class** (added, renamed or deleted) [W14]. **HQ:** CI fails a pull request that mixes one with other changes to the service.
- **A version keeps its own secrets.** When one has changed since, Cloudflare asks before going back [W15], and Wrangler answers yes in a job. **HQ:** the job calls the service afterwards, and is red if the secret no longer works.
- **A deploy keeps every secret it isn't sent** [W16]. **HQ:** the job deletes `MESSAGES_SECRET_NEXT` once GitHub no longer has it.
- **The deploy key can't look at R2.** It has one permission, and reading buckets is another. **HQ:** the job says it couldn't check, and goes on. A deploy whose bucket is missing is refused, by others' reports [W17]; Cloudflare's own pages don't say.

## The usage request

**HQ:** the daily sweep asks how much of the free plan the day before used, saves the answer, and the System page and the usage alert read what was saved. Nothing is asked when a page opens.

`POST https://api.cloudflare.com/client/v4/graphql` with `Authorization: Bearer <CLOUDFLARE_ANALYTICS_TOKEN>` and a JSON body of `query` and `variables` [W18]. Once a day, four requests, one for each number it asks for. We wait 10 seconds. The account is `R2_ACCOUNT_ID`, and the numbers are the whole account's, previews included, as the limits are.

| Number | Data set | Field | Source |
|---|---|---|---|
| Requests | `durableObjectsInvocationsAdaptiveGroups` | `sum.requests` | [W19] |
| Rows written, rows read | `durableObjectsPeriodicGroups` | `sum.rowsWritten`, `sum.rowsRead` | The data set is in [W19]. **Unknown:** the field names, and whether they're in this set |
| Run time | `durableObjectsInvocationsAdaptiveGroups` | `sum.wallTime`, then microseconds to seconds, times 0.128 for GB-seconds | The field is read from the `dashboard.json` of [W26]. **Unknown:** its unit (microseconds is assumed, as Cloudflare states none), and whether the invocations' wall time is the duration the limit counts. The limit is 13,000 GB-s a day at 128 MB an object [W2] |
| Stored | `durableObjectsStorageGroups` | `max.storedBytes` | [W19]. The page's example takes the biggest value; HQ takes the biggest row of the day and never adds rows. **Unknown:** whether the unit is bytes, as the name says, and whether the data set takes a `date` filter as the others do |

**HQ:** the first live sweep confirms run time and stored. A field or filter Cloudflare refuses reads as not read, error tracking gets one report with Cloudflare's own message, and the rest of the sweep runs. If run time reads far off Cloudflare's own dashboard, the unit is wrong: change the conversion in `server/messages/usage.ts`. The Grafana starter's other query, `durableObjectsPeriodicGroups { sum { cpuTime } }`, is CPU time, which isn't what the limit counts.

- **What comes back:** `data.viewer.accounts[0].<data set>`, a list of rows, and `errors`, which is `null` when all is well [W18].
- **An error can come with a 200** [W20]. An unknown field is a 400 for the whole query [W20], so each number is asked for alone: a wrong name loses only its own.
- **Other answers:** 401 for a wrong or expired token, 403 for one that may not read this, 429 for asking too much, 5xx for trouble at Cloudflare [W20]. **HQ:** all the same. The page says the number couldn't be read, error tracking gets one report, nobody is emailed, and the sweep asks again the next day.
- **Messages coming in count one by one here,** not 20 to 1 as on the bill: "The 20:1 ratio does not affect Durable Object metrics and analytics" [W2]. **HQ:** shows and compares the number as it comes, so it can read higher than what Cloudflare counts against the limit, never lower for that reason.
- **A connection is counted once it closes** [W19].
- **The numbers can come late and can be estimates** from a sample [W21].
- **No token:** the page says the numbers can't be read yet. That isn't an error.

## When an answer is lost

The sender's tab sends the same message again with the same ID, and gets the first answer back. Nothing is saved twice.

## Visiting other sites

A link's card means the service visits an address that a member typed. **HQ:** `LinkReader` in `workers/messages/src/link-reader.ts` does it, by the rules in `lib/links/`.

- **Can a Worker reach a private address?** Not once it's deployed. Cloudflare always refuses these, whatever flags the Worker has [W23]:

  | The address | What `fetch` answers |
  |---|---|
  | A number in place of a name | 403, with error 1003 |
  | A name that leads to a private, loopback or link-local address: `0.0.0.0/8`, `10.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `255.255.255.255/32`, `::1/128`, `fc00::/7`, `fe80::/10` | 530, with error 1016 |
  | Cloudflare's own internal addresses | 409, with error 1024 or 1001 |

- **Cloudflare's pages disagree about public numbers.** One says every number is refused [W23], the other that public ones stay allowed [W24]. **HQ:** refuses every number itself, before it asks, so either is fine.
- **A Worker can't look up where a name leads before it asks.** **HQ:** so for a name that leads inside a network, the service relies on Cloudflare's own check above. HQ's own reader, on Vercel, looks it up itself.
- **On someone's computer none of this holds.** Tried on 2026-12-24 with `wrangler dev`: a Worker reached `127.0.0.1`, and a public name that leads there. The flag about public addresses has no effect there [W24]. **HQ:** a service started for development or tests is given `LINK_TEST_ADDRESS`, and then visits only hosts ending in `.test`, all at that one address. A deployed one never has it.
- **Being sent on:** Cloudflare says to use `redirect: "manual"` for an address that isn't trusted [W23]. **HQ:** does, and checks each address it's sent on to like the first.
- **Another Worker on the same zone** can't be reached this way: error 1042 [W9]. **HQ:** refuses every `workers.dev` name of its own account as well.
- **What the site is told:** every request from a Worker has a `CF-Worker` header with the name of the zone that owns the Worker [W25]. For another zone's site, `CF-Connecting-IP` is `2a06:98c0:3600::103`, the same for every Worker [W25]. **HQ:** sends nothing else that says whose visit it is: no member, no chat, no cookie and no referring page.
- **The `Host` header can't be set.** Tried on 2026-12-24 with `wrangler dev`: the site got its own name. **HQ:** so in tests the host goes in `x-test-host`.

- **Real pages, read once each through the previews' copy on 2026-12-29** ([the run](https://github.com/aposdsu/headquarters/actions/runs/52419054692)). **HQ:** a card is made only when a page gives a title, and a plain link is the rest:

  | Page | Result |
  | --- | --- |
  | Zoom | card: "One platform to connect \| Zoom" |
  | Google Meet | plain link |
  | A Google Doc that isn't public (a `docs.google.com` link) | plain link, no file name shown |
  | Google Maps | card: "Google Maps" |
  | YouTube | plain link |
  | Instagram profile | plain link |
  | Google Forms | plain link |
  | Facebook | plain link |
  | TikTok | card: "TikTok - Make Your Day" |

## Unknown

- Whether the free plan's cut-off also counts 20 messages as one, or only the bill does. The limits run was inconclusive: the cut-off comes late. *Find out:* a run that stops writing at the limit and counts what came in before it.
- Whether reading, and starting the object, still work past the rows limit. *Find out:* ask the object for a read while the block is on, from a run that reaches it.
- What `CF-Worker` holds for a Worker on `workers.dev` was not measured: no page shows the headers it was asked with, and a link card keeps only a title. Cloudflare's page says it is the name of the zone that owns the Worker [W25], which for `app-messages-dev` is the account's `workers.dev` name. It names the chapter's Cloudflare account, not a member or a chat. *Find out:* only a page whose title shows the request's headers would confirm it.
- The names of the fields for rows and run time, the unit of the run time and whether it is the duration the limit counts, whether `durableObjectsStorageGroups` covers objects that store in SQLite, and whether its rows are one for each class, to be added up. Cloudflare's page says to ask the API for its own schema [W19]. *Find out:* ask it, with the token, once there is one. Until then the rows, run time and stored may read "Couldn't read".
- Whether Cloudflare counts a secret as changed when a deploy sends the same value again. If so, going back only prints a question it answers itself. *Find out:* the first go-back, on the previews' copy.
- Whether exporting an object's data works on the free plan. Cloudflare's page names no plan. *Find out:* "The first try" in `docs/runbooks/restore-a-chat.md`.

## Sources

Read on 2026-12-23, and W23 to W25 on 2026-12-24.

| | Page |
|---|---|
| W1 | [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/) |
| W2 | [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| W3 | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| W4 | [Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) |
| W5 | [WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) |
| W6 | [Troubleshooting](https://developers.cloudflare.com/durable-objects/observability/troubleshooting/) |
| W7 | [Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) |
| W8 | [Point in time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) |
| W9 | [Workers errors](https://developers.cloudflare.com/workers/observability/errors/) |
| W10 | [Error handling](https://developers.cloudflare.com/durable-objects/best-practices/error-handling/) |
| W11 | [Object class exports](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) |
| W12 | [Code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/) |
| W13 | [Known issues](https://developers.cloudflare.com/durable-objects/platform/known-issues/) |
| W14 | [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) |
| W15 | [Workers changelog, 2024-06-20](https://developers.cloudflare.com/workers/platform/changelog/) |
| W16 | [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) |
| W17 | [A deploy refused with error 10085](https://www.answeroverflow.com/m/1284416008806727755), a forum post |
| W18 | [Asking for Workers metrics](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/) |
| W19 | [Durable Objects metrics and analytics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/) |
| W20 | [GraphQL errors](https://developers.cloudflare.com/analytics/graphql-api/errors/) |
| W21 | [Filtering metrics by object, 2026-06-12](https://developers.cloudflare.com/changelog/post/2026-06-12-durable-objects-metrics-filter-by-id-name/) |
| W22 | [Export a database](https://developers.cloudflare.com/durable-objects/observability/export-database/) |
| W23 | [Fetch: outbound IP protections](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections) |
| W24 | [Compatibility flags: global fetch strictly public](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-fetch-strictly-public) |
| W25 | [Cloudflare's HTTP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/) |
| W26 | [Grafana starter for Durable Objects](https://github.com/TimoWilhelm/grafana-do-dashboard/blob/main/dashboard.json) |
