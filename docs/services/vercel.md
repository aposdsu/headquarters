# Vercel: where HQ runs

What HQ depends on from Vercel, on the free Hobby plan.

- **Kept true by:** whoever changes what HQ relies on here, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below.
- **How to read it:** a fact ends with its source, such as [V1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `vercel.json`, `next.config.ts`, `maxDuration` in the two job routes, and `@vercel/functions`.

## What HQ relies on

- **A push to `main` builds and goes live.** The build checks the migrations, changes the database, sets the daily schedule, then builds (`vercel.json`). If any step fails, the old version stays live. **A change already made to the database stays made.**
- **The production branch stays `main`.** Once the switch to `staging` is made, changes land on `staging`, which Vercel builds as a preview (the dev site), and a workflow moves `main` to a version only after its check ([the decision](../adr/0022-a-dev-site-before-the-live-site.md)). Everything here about a live build is still about `main`.
- **One build at a time.** When a newer commit arrives on the same branch, Vercel skips the ones still waiting [V8]. The newest live build took 3 minutes 54 seconds.
- **Every address but the live domain asks for a Vercel login.** An automated check gets past it with the header `x-vercel-protection-bypass`, on every plan [V9].
- **Vercel may reuse a build of the same commit** instead of building it for another branch [V10]. **Unknown** when it does, in particular for a commit moved from `staging` to the production branch, or from `main` to `staging`. So the workflows wait for Vercel's own build and ask with a deploy hook, which names the branch [V11], only when none arrives. *Find out:* step 6 of [Turn on the dev site](../runbooks/turn-on-the-dev-site.md) says which happened for `staging`, and the first landing after the switch for `main`. Sending the same hook again cancels its earlier build [V11].
- **Branches whose names are on the list in `vercel.json` aren't built,** such as `feat/` and `fix/`. Any other branch would be, so a new kind of name has to be added there. A pull request gets a preview only when someone asks for one.
- **Settings are fixed when a version is built.** Changing one in Vercel changes nothing until the next build, and going back to an older version brings its old settings back [V4].
- **Work after the answer.** HQ answers first and then hands jobs to QStash (`waitUntil`, `after`). If that part is lost, the work waits in the database for the next job.

## Limits, and what happens at each

| Limit | Amount | At the limit | What a person notices |
|---|---|---|---|
| New versions | 100 a day, across the whole account [V1]. Once `staging` exists, a landing uses two | Nothing more can be built until a day has passed | Nothing. A fix has to wait |
| Deploy hooks | 60 calls an hour, 5 hooks for each project [V11] | **Unknown.** The run fails, and the live site is behind `main` until it's run again | Nothing |
| Building | 45 minutes, one at a time [V1] | The build fails, or waits its turn | Nothing |
| One request | 300 seconds [V2] | 504 `FUNCTION_INVOCATION_TIMEOUT` [V3] | An error page. Jobs carry on in the next call |
| What someone sends | 4.5 MB [V2] | Refused | Nothing: files go straight to R2 or Drive |
| What HQ answers | 4.5 MB, unless it's streamed [V2] | 500 `FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE` [V2] | **Unknown** whether an answer sent in one piece counts as streamed. As a precaution, HQ sends whatever can be larger in small pieces (`server/in-pieces.ts`). *Find out:* open a picture over 4.5 MB in Shared files on the live site |
| Memory | 2 GB [V2] | 500 `FUNCTION_INVOCATION_FAILED` | An error page |
| Processor time | 4 hours a month [V5] | See Vercel's own page [V6]. There's no bill on Hobby | **Unknown** until members use HQ. *Find out:* the account's Usage page, after the first week |
| Requests | 1 million a month [V5] | The same | The same |
| Data sent | 100 GB a month [V5] | The same | The same |

- **Logs are kept for one hour** [V7]. After that, only errors sent to PostHog are left.


## Going back to an older version

The steps, when something has gone wrong: [Put the version before back](../runbooks/go-back-a-version.md).

Vercel can put the version before the current one back, usually within seconds [V4]. On Hobby it's only the one before, not any older one.
- The database doesn't go back with it, so the older code has to work with the newer database.
- **New versions stop going live by themselves** afterwards, until someone undoes the rollback or promotes a newer one [V4].
- Merges still build while rolled back, and each live build changes the live database (**HQ**: `vercel.json`). After the switch to `staging`, setting `DEV_SITE` to `hold` on GitHub and cancelling the runs of `dev site` stops that.

## How it fails

| What | What a person notices | What to do |
|---|---|---|
| A build fails | Nothing: the old version stays | Read the build's log |
| A page's code crashes | That page shows an error. The others work | It's in PostHog |
| Vercel itself is down | HQ doesn't open | Look at Vercel's status page. Nothing is lost: jobs wait in the database |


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
| V8 | [Build queues](https://vercel.com/docs/builds/build-queues) |
| V9 | [Deployment protection](https://vercel.com/docs/deployment-protection) and [getting past it](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation) |
| V10 | [Git, "Commits not triggering deployments"](https://vercel.com/docs/git) |
| V11 | [Deploy hooks](https://vercel.com/docs/deploy-hooks) |
