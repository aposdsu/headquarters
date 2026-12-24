# Every version runs on a dev site before it goes live

- **Status:** Proposed
- **Decided by:** tech lead, for #822 (A dev site: every version runs there before it goes live)
- **Date:** 2026-12-23

## In plain English

A change that lands on `main` updates a dev site first: the same hosting and build as the live site, with made-up people. A check signs in there as each kind of person and opens their pages. Only when it passes does the live site get the same version, by itself, and only then does the live database change. When it fails, members keep the version they have, and an issue on GitHub says so. A landing reaches members in about 12 minutes instead of 4.

Nothing here works until the settings in [Turn on the dev site](../runbooks/turn-on-the-dev-site.md) are changed. The last of them is the switch, and setting it back undoes it.

## Context

- **Today** Vercel builds `main` straight to the live site, and that build changes the live database before the new version exists. A build takes about 4 minutes (3:54 for the newest one).
- **Vercel Hobby** has one production branch and treats every other branch as a preview, with an address of its own [1]. It builds one version at a time, and skips waiting builds of a branch when a newer commit arrives [2]. 100 versions a day [3]. Promoting a preview builds it again with the live settings [4].
- **Closed to the public:** every address except the live domain already asks for Kingsley's Vercel login. Automated checks get past it with a secret header, on every plan [5].
- **The same commit twice:** Vercel says it can "reuse a deployment for the same commit SHA" [1], and someone reports that a second branch at the same commit got no build [6]. A deploy hook asks for a branch by name [7].
- **Neon Free** counts its 100 compute-hours for each project, and allows 10 branches in one [8]. The dev project is apart from the live one and already holds the shared development database and a database for each preview.
- **Previews already have** no Google, QStash, push or PostHog keys, so nothing they queue is sent.

## Decision

1. **`main` is the dev site, and `live` is the live site.** Vercel's production branch becomes `live`. `main` is then an ordinary preview, at `headquarters-git-main-kingsley-ramos-projects.vercel.app`. No new domain, project or account.
2. **The dev site has a database of its own, `dev_site`, beside the previews'.** Its build makes it, fills it once, and keeps it, so each database change meets rows that are already there. A second database shares the project's compute and needs no setting. A Neon branch would need its address kept in Vercel, and a branch of the live database would hold members' details.
3. **The workflow `dev site` decides** (`.github/workflows/dev-site.yml`). It starts only from a push to `main`. It waits for the dev site to run that commit, then checks that every migration is applied and that seven kinds of made-up people, and a visitor, can open every page in their menu.
4. **Then it moves `live`,** only forward and only to a commit on `main`: it never forces. One small job has the permission to write, and it holds no secret and installs no packages. The job after it calls a deploy hook that can build only `live`, because a push alone might not (the same commit twice). So `vercel.json` turns push builds of `live` off. That build changes the live database, as today's does.
5. **Two landings close together** take turns. The live site gets each, or the newest that passed: about 20 minutes for two. A commit that a newer one overtakes is left to the newer one's run.
6. **No mock can be on in the live site.** Vercel itself says which site a build is, so no setting can turn one into the other. A live build now fails when a test-only setting is set, before it replaces anything. The stand-in code is left out of live builds, and the build looks for it, as before. The other way round, the dev site won't start with a key that reaches a real person.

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
| The dev build or the check fails | `live` doesn't move, the live database isn't touched, and an issue says so. The next version that passes goes live and closes it |
| The live build fails | The version before stays. The live database may have changed already, as it can today |
| The dev database runs out of the month's hours | The dev build fails, so nothing goes live until the month ends. If that's too long, undo the switch: `main` goes live by itself again. The live database has hours of its own |
| GitHub is down | Nothing lands and nothing moves. The live site doesn't need GitHub to run or to go back a version |
| Only GitHub's workflows are down, and a fix can't wait | In Vercel, **Promote to Production** on the newest dev version. It's built with the live settings, without the check |
| A made-up person was changed on the dev site | The check fails for them. Start the dev database again ([Neon](../environment-variables.md#database-neon)) |

## Consequences

- Each landing uses two of the 100 versions a day, which leaves room for about 50 landings. December 22 and 23 had 13 live builds in 22 hours, so a day like that takes 26, plus any previews.
- Each landing keeps the dev database awake for about 15 minutes: about 24 of its project's 100 hours a month, if every day had 13 landings. The live project uses no more than today.
- The dev site has every feature on, unless its switch says otherwise. Unfinished ones are tried there first.
- CI runs the same check on each change, so a change that breaks the check is stopped before it lands.
- CI tries a database change with the code members have (its job "live version on the changed database"). From the switch on, that's `live`, which can be several landings behind `main`.
- The messages service is put online by its own workflow, from `main`, when a merge changes it (since 2026-12-24, #616): the previews' copy first, and the live one if that works. It doesn't wait for the dev site's check, so the live copy can be ahead of the live app. That's safe as long as the service accepts what the live app sends, which is the rule in [0001](0001-private-messages-on-durable-objects.md#running-it): a change to what they say to each other is added first and removed in a later release. The live app can be ahead too, because its release doesn't wait for this workflow, and the same section says what new app code has to cope with. While `DEV_SITE` is `hold`, a merge changes only the previews' copy.
- The system admin's own pages aren't in the check: that login is made by a command, not by the made-up chapter.

## Not proven yet

Each is settled by a step in the guide, before the switch where it can be.

- That GitHub lets a workflow's own token move `live` over commits that change workflow files. If not, a deploy key takes its place.
- That a deploy hook still builds a branch whose push builds are off, and builds it for the live site.
- That the rule on `live` accepts the check from the same run.

## Alternatives considered

- **Build the live version first, check it, then promote it.** No second build, but it changes the live database before the check. Rejected.
- **A second Vercel project.** Twice the settings to keep the same, and another place for keys. Rejected.
- **Vercel's own "custom environments".** Not on Hobby [1].
- **Empty the dev database for every version.** Always the same start, but changes would never meet rows, and each landing would wipe what someone is trying. Rejected.

## Sources

Read on 2026-12-23.

1. [Git on Vercel](https://vercel.com/docs/git)
2. [Build queues](https://vercel.com/docs/builds/build-queues)
3. [Limits](https://vercel.com/docs/limits)
4. [Promoting](https://vercel.com/docs/deployments/promoting-a-deployment)
5. [Deployment protection](https://vercel.com/docs/deployment-protection) and [getting past it](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)
6. [A report in Vercel's community](https://community.vercel.com/t/same-commit-sha-pushed-to-multiple-branches-only-creates-deployment-for-the-first-branch/44782), with no answer from Vercel
7. [Deploy hooks](https://vercel.com/docs/deploy-hooks)
8. [Neon's plans](https://neon.com/docs/introduction/plans)
