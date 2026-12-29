# Neon: the database

What HQ relies on from Neon, and the one request it makes to Neon itself, for how much of the month is used.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. Nothing was asked of Neon.
- **Compared with:** Neon's [OpenAPI file](https://neon.com/api_spec/release/v2.json), version `v2`, as it was on 2026-12-23. It has no revision number.
- **How to read it:** a fact ends with its source, such as [N1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `server/db/index.ts` (the connection), `server/database-hours.ts` and `server/system-page.ts` (usage).

## The database itself

Ordinary Postgres, version 18, on the free plan. HQ connects through Neon's pooled address, with at most two connections for each running copy of the app, closed after 5 idle seconds, and 10 seconds to connect (`server/db/index.ts`).

**What HQ relies on**
- **It sleeps after 5 minutes without queries,** and this can't be turned off on the free plan [N2, N4]. Waking takes a few hundred milliseconds, a bit more after a week asleep [N4]. The first queries after that are slower too.
- **Neon also wakes it now and then by itself,** to check on it [N4].
- **The pooled address keeps nothing between transactions:** no `SET`, no `LISTEN`, no advisory lock outside a transaction [N5]. HQ's locks are the kind that end with the transaction.
- **It can go back up to 6 hours,** within 1 GB of changes [N2]. For anything older there's HQ's own nightly backup.

**Two projects.** The live database is in one. The other has the shared development database, one for each open preview, and the dev site's, `dev_site`. The limits below are for each project, so testing never uses up the live one's.

**Limits, and what happens at each** [N2]

| Limit, for each project | Amount | At the limit | What a person notices |
|---|---|---|---|
| Compute | 100 hours a month at size 1. HQ runs at 0.25, so 400 hours awake | The database stops until the month ends, or until the plan is upgraded | HQ doesn't work, except the pages that don't need the database |
| Sent out | 5 GB a month | The same | The same |
| Stored | 1 GB | Reading and deleting still work. Adding and changing fail | Pages open. Saving fails |
| Connections through the pool | 10,000 [N5] | New ones are refused | Nothing: HQ is far below |

The nightly backup counts as sending out, and can't run while the database is stopped [N2].

**How it fails**

| What Postgres says | Meaning | What HQ does |
|---|---|---|
| `53000` | The month's compute or sending is used up [N2] | The request fails |
| "terminating connection due to administrator command" | It went to sleep on an open connection [N6] | Makes a new connection for the next query |
| "could not extend file because project size limit has been exceeded" | Full [N6] | The change isn't saved |
| No answer in 10 seconds | Neon or the network has trouble | The request fails |

A failed change is never half saved: each one is a single transaction. When an answer is lost after the database saved it, HQ can't tell, so doing it again has to be safe. That's why jobs and forms carry their own IDs.

**Unknown**
- When the month starts over for this project. The usage request answers it, in `consumption_period_end`.
- Whether Neon warns by email before a free project stops. *Find out:* the account's notification settings.

## The usage request

### Why it matters

The month's compute and the data sent out each have an amount [N2], and this is how HQ sees how much is left. Both are watched the same way:
- **By email:** the daily check writes to the people the system admin chose, when a level they set is reached and when the month is on pace to run out, once for each. Reasons that come up on the same day share one email. Compute and data each have their own. In the first three days of a month there's no pace yet.
- **On the System page:** how much is used, and the day it runs out when it's on pace to. After that, the day it's back.

### The request

`GET https://console.neon.tech/api/v2/projects/{project}` with `Authorization: Bearer <NEON_API_KEY>` [N1]. Once a day, and when someone opens the System page. We wait 10 seconds.

**What comes back:** 200 with `project`, and in it [N1]:

| Field | Meaning |
|---|---|
| `compute_time_seconds` | Compute used this period. One at full size for one second counts 1 |
| `data_transfer_bytes` | Sent out of Neon this period |
| `consumption_period_start`, `consumption_period_end` | The period. Everything goes back to zero when it ends |

**These numbers lag, and Neon says they're "not intended for billing or metering"** [N1]. The exact ones come from another request, which free plans can't use.

Neon's example: `server/mocks/answers/neon/project.json`.

**Asking doesn't wake the database** [N3]. Neon says that of its other usage requests, and this one goes to the same place. **Unknown** for this one. *Find out:* ask while it sleeps, and look in the console.

### Errors

The body has `message`, `code` and sometimes `request_id` [N1]. The file describes them all as one "general error", without listing the statuses.

| What | What HQ does | What a person notices |
|---|---|---|
| Any status but 2xx, or an answer with another shape | Reports it to PostHog. The rest of the day's work goes on | The system admin: the System page says it couldn't be read. Members: nothing |
| 429, too many requests [N3] | The same | The same |

**About "What a person notices":** read from the code of HQ's screens, not seen running.

Asking again is always safe: it only reads.

## What a mock has to be able to do

Answer 200, 429, 500, something broken, and nothing at all. Give a month with the hours or the 5 GB nearly used. For the database itself: refuse with `53000`, be asleep, close a connection in the middle, and be full.

## Read for Services

Services' Neon page reads the project's details (above, now also `synthetic_storage_size` for storage) and `GET /projects/{project_id}/operations?limit=5`, the newest operations, such as the database waking and sleeping. Both with `NEON_API_KEY`, which can also change the project: Neon offers no read-only key. Asked when the page opens, on coming back after more than a minute and on Refresh, never within 30 seconds of the last answer. Neon allows 700 requests a minute.

## Sources

Read on 2026-12-23.

| | Page |
|---|---|
| N1 | Neon's [OpenAPI file](https://neon.com/api_spec/release/v2.json), "Retrieve project details" |
| N2 | [Plans](https://neon.com/docs/introduction/plans) |
| N3 | [Usage requests](https://neon.com/docs/guides/consumption-metrics) |
| N4 | [Compute lifecycle](https://neon.com/docs/introduction/compute-lifecycle) |
| N5 | [Connection pooling](https://neon.com/docs/connect/connection-pooling) |
| N6 | [Connection errors](https://neon.com/docs/connect/connection-errors) |
