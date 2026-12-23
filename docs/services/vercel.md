# Vercel: where HQ runs

What HQ depends on from Vercel, on the free Hobby plan.

- **Kept true by:** whoever changes what HQ relies on here, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below.
- **How to read it:** a fact ends with its source, such as [V1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `vercel.json`, `next.config.ts`, `maxDuration` in the two job routes, and `@vercel/functions`.

## What HQ relies on

- **A push to `main` builds and goes live.** The build checks the migrations, changes the database, sets the daily schedule, then builds (`vercel.json`). If any step fails, the old version stays live. **A change already made to the database stays made.**
- **Other branches aren't built.** A pull request gets a preview only when someone asks for one.
- **Settings are fixed when a version is built.** Changing one in Vercel changes nothing until the next build, and going back to an older version brings its old settings back [V4].
- **Work after the answer.** HQ answers first and then hands jobs to QStash (`waitUntil`, `after`). If that part is lost, the work waits in the database for the next job.
- **The person's own address** in `X-Forwarded-For`, which HQ uses to count sign-in tries.

## Limits, and what happens at each

| Limit | Amount | At the limit | What a person notices |
|---|---|---|---|
| New versions | 100 a day, across the whole account [V1] | Nothing more can be built until a day has passed | Nothing. A fix has to wait |
| Building | 45 minutes, one at a time [V1] | The build fails, or waits its turn | Nothing |
| One request | 300 seconds [V2] | 504 `FUNCTION_INVOCATION_TIMEOUT` [V3] | An error page. Jobs carry on in the next call |
| What someone sends | 4.5 MB [V2] | Refused | Nothing: files go straight to R2 or Drive |
| Memory | 2 GB [V2] | 500 `FUNCTION_INVOCATION_FAILED` | An error page |
| Processor time | 4 hours a month [V5] | **Vercel can pause the whole account** [V6] | **HQ is down for everyone** |
| Requests | 1 million a month [V5] | The same | The same |
| Data sent | 100 GB a month [V5] | The same | The same |

- **A paused account doesn't come back by itself** when the month is over [V6]. Someone has to restore it. There's no bill on Hobby.
- **Logs are kept for one hour** [V7]. After that, only errors sent to PostHog are left.

**How close HQ comes:** the number to watch is processor time. **Unknown** until members use it. *Find out:* the account's Usage page, after the first week.

## Going back to an older version

Vercel can put the version before the current one back at once [V4]. On Hobby it's only the one before, not any older one.
- The database doesn't go back with it, so the older code has to work with the newer database.
- **New versions stop going live by themselves** afterwards, until someone undoes the rollback or promotes a newer one [V4].

## How it fails

| What | What a person notices | What to do |
|---|---|---|
| A build fails | Nothing: the old version stays | Read the build's log |
| A page's code crashes | That page shows an error. The others work | It's in PostHog |
| Vercel itself is down | HQ doesn't open | Look at Vercel's status page. Nothing is lost: jobs wait in the database |
| The account is paused | Vercel's own error page | Restore it in the account |

**Unknown:** what the error page looks like when the account is paused. Vercel's list has both `DEPLOYMENT_PAUSED` (503) and `DEPLOYMENT_DISABLED` (402) [V3], without saying which.

## Sources

Read on 2026-12-23.

| | Page |
|---|---|
| V1 | [Limits](https://vercel.com/docs/limits) |
| V2 | [Function limits](https://vercel.com/docs/functions/limitations) and [duration](https://vercel.com/docs/functions/configuring-functions/duration) |
| V3 | [Errors](https://vercel.com/docs/errors) |
| V4 | [Instant rollback](https://vercel.com/docs/instant-rollback) |
| V5 | [Hobby plan](https://vercel.com/docs/plans/hobby) |
| V6 | [Fair use](https://vercel.com/docs/limits/fair-use-guidelines) |
| V7 | [Runtime logs](https://vercel.com/docs/logs/runtime) |
