# Every version runs on a dev site before it goes live

- **Status:** Proposed
- **Decided by:** tech lead, for #822 (A dev site: every version runs there before it goes live). Branch names and timing decided by Kingsley on 2026-12-29
- **Date:** 2026-12-23, changed 2026-12-29

## In plain English

A change lands on a branch called `staging`, which updates a dev site first: the same hosting and build as the live site, with made-up people. A check signs in there as each kind of person and opens their pages. Only when it passes does `main` move to the same version, by itself, and only then does the live site and its database change. When it fails, members keep the version they have, and an issue on GitHub says so. A landing reaches members in about 12 minutes instead of 4.

`main` stays production, always: it's the version members have, and Vercel's production branch never changes. Nothing changes until the switch, on a quiet day after the January 1 launch: [Turn on the dev site](../runbooks/turn-on-the-dev-site.md) has the steps before it, on the day, and back.

## What changed on 2026-12-29, and why

The first version of this record had `main` as the dev site and a new branch `live` as the live site, with Vercel's production branch moved to `live`. That was replaced, before the switch, with `staging` as the dev site and `main` as production:

- `main` as production is what the client and most teams expect. A branch called `live` isn't a name people know.
- It's what Vercel's own guide for a staging phase on Hobby describes: a branch called `staging`, merged into the production branch [1].
- Vercel's production branch, and the database and settings tied to it, never move.

The dev site, its database, its mocks and its check stay as they were built. Launch doesn't wait for the switch.

## Context

- **Today** Vercel builds `main` straight to the live site, and that build changes the live database before the new version exists. A build takes about 4 minutes (3:54 for the newest one).
- **Vercel Hobby** has one production branch and treats every other branch as a preview, with an address of its own [1]. It builds one version at a time, and skips waiting builds of a branch when a newer commit arrives [2]. 100 versions a day [3]. Promoting a preview builds it again with the live settings [4].
- **Closed to the public:** every address except the live domain already asks for Kingsley's Vercel login. Automated checks get past it with a secret header, on every plan [5].
- **The same commit twice:** Vercel says it can "reuse a deployment for the same commit SHA" [1], and someone reports that a second branch at the same commit got no build [6]. A deploy hook asks for a branch by name [7].
- **Neon Free** counts its 100 compute-hours for each project, and allows 10 branches in one [8]. The dev project is apart from the live one and already holds the shared development database and a database for each preview.
- **Previews already have** no Google, QStash, push or PostHog keys, so nothing they queue is sent.
- **A push made with a workflow's own token starts no workflow**, except one started on purpose [9].

## Decision

1. **Changes land on `staging`, the dev site, and `main` is the live site.** `staging` becomes the repository's default branch at the switch, with the merge queue and the rules `main` has today. `main` then takes only a commit that passed the check. Vercel's production branch stays `main`; `staging` is an ordinary preview, at `headquarters-git-staging-kingsley-ramos-projects.vercel.app`. No new domain, project or account.
2. **The dev site has a database of its own, `dev_site`, beside the previews'.** Its build makes it, fills it once, and keeps it, so each database change meets rows that are already there. A second database shares the project's compute and needs no setting. A Neon branch would need its address kept in Vercel, and a branch of the live database would hold members' details.
3. **The workflow `dev site` decides** (`.github/workflows/dev-site.yml`). It starts from a push to `staging`, or by hand on `staging`. It waits for the dev site to run that commit, then checks that every migration is applied and that seven kinds of made-up people, and a visitor, can open every page in their menu.
4. **Then it moves `main`,** only forward and only to a commit on `staging`: it never forces. One small job has the permission to write, and it holds no secret and installs no packages. Vercel builds that push to `main` by itself. The job after it waits for the live site to run the commit, and calls a deploy hook for `main` only when Vercel started no build, or the one it started never arrived. So a version is built once, and can't be missed even if Vercel reuses the dev site's build of the same commit. That build changes the live database, as today's does.
5. **The check comes before the move, and a move needs the switch.** The jobs that move `main` or ask for a build run only when `DEV_SITE` is `on` and the default branch is `staging`. Until then, nothing they do reaches members, whatever `DEV_SITE` says. The rule on `main` stops a pull request from being merged into it. It doesn't stop someone who sets out to push there: GitHub counts a skipped check as passed, and the check is skipped on `hold` and on a run by hand from another branch.
6. **Before the switch, `staging` is kept level with `main`** (`.github/workflows/staging.yml`): after each landing on `main`, it moves `staging` forward to it, and asks Vercel to build it if Vercel didn't. It does nothing while there's no branch `staging`, and stops at the switch. The check can be practised by running `dev site` by hand on `staging`, with nothing moved.
7. **Two landings close together** take turns. The live site gets each, or the newest that passed: about 20 minutes for two. A commit that a newer one overtakes is left to the newer one's run.
8. **No mock can be on in the live site.** Vercel itself says which site a build is, so no setting can turn one into the other. A live build now fails when a test-only setting is set, before it replaces anything. The stand-in code is left out of live builds, and the build looks for it, as before. The other way round, the dev site won't start with a key that reaches a real person.
9. **The messages service** is put online by its own workflow. Before the switch, a merge to `main` that changes it deploys the previews' copy and then the live one, as it has since 2026-12-24 (#616). After it, a merge to `staging` deploys only the previews' copy, which the dev site uses. The live copy is deployed from `main`: `dev site` starts `messages` there when it moves `main` over a change to the service. So the live copy never gets a version that hasn't passed the check.

**The mocks on the dev site** (#821). The tests' own can't run there: they're small servers with their memory on one computer, or live inside unit tests (`tests/acceptance/fake-*.ts`), and Vercel's functions share no memory. So mocks are part of the app (`server/mocks/`), left out of live builds the way the stand-in messages service is, and keep what they hold in the dev database, in tables no migration makes. HQ's own calls to them are answered in the same process, because a call to the site's own address would meet Vercel's login: every call HQ makes itself to them goes through one function (`server/mocks/outside.ts`). What a browser would send straight to a service, such as a file, goes to an address of HQ's own that answers only where mocks are on, so the content security policy is the same as the live site's. They're on by themselves there, with made-up keys of their own, so nothing has to be set. A service with no mock is refused, never called, and so is every call when a build left the mocks out. Gmail, QStash, Google sign-in with connecting accounts, members' own calendars, the chapter's own calendars, Drive with its file picker, R2 and push have one. CI builds once as the live site and looks for the mocks in it. The check of each version fails when the dev site answers without the secret, because anyone who could open it could use the mocks.

**What stays real on the dev site:**

- **Uploaded photos and files:** the previews' bucket in R2, `aposdsu-app-files-dev`, for as long as its key is set there. HQ reads and writes it, and browsers upload to it. Through the mock, Vercel would refuse a file over 4.5 MB. Without the key, the mock takes over.
- **Private messages:** the previews' copy of the messages service.
- **Link previews and link checks:** HQ opens the public page a link goes to.

**What else has no mock, and makes no call there:** GitHub (the dev site won't start with its key), and Neon's hours and Cloudflare's message counts (their keys are the live site's only, and they only read numbers). PostHog hears only from the live site.

On a computer with `APP_MOCKS=1` the same key stops the start, unless a test address takes its calls. The mocks' own keys take the place of the rest, R2's included.

## When something fails

| What | What happens |
|---|---|
| The dev build or the check fails | `main` doesn't move, the live database isn't touched, and an issue says so. The next version that passes goes live and closes it |
| The live build fails | The version before stays. The live database may have changed already, as it can today |
| The dev database runs out of the month's hours | The dev build fails, so nothing goes live until the month ends. If that's too long, undo the switch: changes land on `main` again. The live database has hours of its own |
| GitHub is down | Nothing lands and nothing moves. The live site doesn't need GitHub to run or to go back a version |
| Only GitHub's workflows are down, and a fix can't wait | In Vercel, **Promote to Production** on the newest dev version. It's built with the live settings, without the check |
| Something was merged straight into `main` after the switch | `main` can't move forward, and the run says so. Merge `main` into `staging` with a pull request |
| A made-up person was changed on the dev site | The check fails for them. Start the dev database again ([Neon](../environment-variables.md#database-neon)) |

## Consequences

- Each landing uses two of the 100 versions a day, one for `staging` and one for `main`, which leaves room for about 50 landings. The busiest day so far had 40 (December 22), and previews come on top. A live build asked for by the hook as well as by the push would make it three.
- Each landing keeps the dev database awake for about 15 minutes: about 24 of its project's 100 hours a month, if every day had 13 landings. The live project uses no more than today. Before the switch, a landing builds the dev site too (about 10 minutes awake, and one version).
- The dev site has every feature on, unless its switch says otherwise. Unfinished ones are tried there first.
- CI runs the same check on each change, so a change that breaks the check is stopped before it lands.
- CI tries a database change with the code members have (its job "live version on the changed database"). From the switch on, that's `main`, which can be several landings behind `staging`.
- The live copy of the messages service and the live app don't wait for each other, so either can be newer for a while. That's safe as long as every change follows the two rules in [0001](0001-private-messages-on-durable-objects.md#running-it). The previews' copy can briefly go back to `main`'s version when a deploy from `main` runs while `staging` holds a newer one; running `messages` on `staging` puts it forward again.
- `messages`, `messages-load-test`, `messages-link-check` and `messages-restore` keep working on `main`, which holds what members have. After the switch, **Run workflow** starts on `staging` unless `main` is chosen.
- The nightly run tests what's about to reach members (`staging`). The backup keeps using `main`'s scripts, against production's database.
- The system admin's own pages aren't in the check: that login is made by a command, not by the made-up chapter.

## Not proven yet

Each is settled by a step in the guide, before the switch where it can be.

- That GitHub lets a workflow's own token move a branch over commits that change workflow files. The `staging` workflow makes the same move before the switch. If it's refused, the move needs a fine-grained token with permission to change workflow files, kept as a secret, which is a change to make before the switch.
- That Vercel builds a push to `main` of a commit it has already built for `staging`. If it doesn't, the deploy hook builds it a few minutes later.
- That Vercel builds `staging` when it's moved to a commit it has just built for `main`. If not, its hook does, and the `staging` run says which happened.
- That the rule on `main` accepts the check from the same run.

## Alternatives considered

- **`main` as the dev site, and a new `live` branch as production.** Built first, and replaced (above).
- **Turn push builds of `main` off and always use the hook.** It would have been one setting in `vercel.json` to land on the day, and a `main` that stops building by itself if the switch is ever undone and the setting is forgotten. Rejected.
- **Build the live version first, check it, then promote it.** No second build, but it changes the live database before the check. Rejected.
- **A second Vercel project.** Twice the settings to keep the same, and another place for keys. Rejected.
- **Vercel's own "custom environments".** Not on Hobby [1].
- **Empty the dev database for every version.** Always the same start, but changes would never meet rows, and each landing would wipe what someone is trying. Rejected.
- **Approve each version by hand before it moves to `main`.** Easy to add later: a GitHub environment with required reviewers on the job that moves `main`.

## Sources

Read on 2026-12-23, and [1], [7] and [9] again on 2026-12-29.

1. [Git on Vercel](https://vercel.com/docs/git), "Multiple preview phases" for the staging branch
2. [Build queues](https://vercel.com/docs/builds/build-queues)
3. [Limits](https://vercel.com/docs/limits)
4. [Promoting](https://vercel.com/docs/deployments/promoting-a-deployment)
5. [Deployment protection](https://vercel.com/docs/deployment-protection) and [getting past it](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)
6. [A report in Vercel's community](https://community.vercel.com/t/same-commit-sha-pushed-to-multiple-branches-only-creates-deployment-for-the-first-branch/44782), with no answer from Vercel
7. [Deploy hooks](https://vercel.com/docs/deploy-hooks)
8. [Neon's plans](https://neon.com/docs/introduction/plans)
9. [GitHub's own token](https://docs.github.com/en/actions/concepts/security/github_token)
