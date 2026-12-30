# GitHub Actions: checks, previews and backups

What HQ depends on from GitHub to check changes, land them and back up the database. For bug reports, see `github.md`.

- **Kept true by:** whoever changes what HQ relies on here, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below.
- **How to read it:** a fact ends with its source, such as [A1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `.github/workflows/`.

## What HQ relies on

| Workflow | When | If it doesn't run |
|---|---|---|
| `ci` | Every pull request, and again in the merge queue | Nothing can land |
| `preview` | When someone asks for a copy of a pull request | No copy |
| `backup` | Every night at 10:17 UTC, 2:17 AM in winter | **No backup that night** |
| `launch-check` | By hand | |
| `dev site` | Each landing on `staging`, and by hand. It moves `main` only after the switch, with `DEV_SITE` `on` | The live site and its database stay as they are |
| `staging` | Each landing on `main`, until the switch | The dev site lags behind the live site |
| `screenshots`, `pr-description` | Pull requests | A missing check |

- **It's free,** because the repository is public and the machines are the standard ones [A2].
- **The merge queue tests each group with everything ahead of it** [A4]. When a check fails, or takes longer than the queue waits, the pull request is taken out, with the reason on its page.
- **Anything a workflow uploads can be downloaded by others,** so backups go to private storage and never here.

## Limits, and what happens at each

| Limit | Amount | At the limit |
|---|---|---|
| Jobs at the same time | 20 for the whole organization [A1] | The others wait |
| One job | 6 hours [A1]. HQ sets 2 to 30 minutes for each | It's stopped, and fails |
| Files kept from runs | 500 MB on the free plan [A1] | **Unknown** for a public repository. *Find out:* the billing page |
| Saved packages (cache) | 10 GB, dropped after 7 days unused [A5] | The oldest go. Runs are slower, nothing breaks |
| GitHub's own token | 1,000 requests an hour [A1] | Those steps fail |

## The nightly backup

- **It can start late or not at all.** GitHub says scheduled runs are delayed when it's busy, the start of every hour most of all, and that some can be dropped [A3]. That's why it runs at 17 minutes past.
- **GitHub turns the schedule off after 60 days without activity in the repository** [A3]. Someone has to turn it on again. This could happen over a summer.
- **GitHub tells one person when it fails:** whoever last changed the schedule's line [A3].
- HQ checks the age of the newest backup itself, and emails the system admin when it's too old.

## How it fails

| What | What to do |
|---|---|
| GitHub is down | Wait. Nothing can land and no preview is made. **The live site isn't affected,** unless it's down on a backup night |
| A run fails on one machine only | Run that job again |
| A secret is missing | The backup names it and stops. The others fail at that step |

**What a member notices:** nothing, in every case.

## Sources

Read on 2026-12-23.

| | Page |
|---|---|
| A1 | [Limits](https://docs.github.com/en/actions/reference/limits) |
| A2 | [Billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) |
| A3 | [Events that start a workflow](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) |
| A4 | [Merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) |
| A5 | [Caching](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching) |
