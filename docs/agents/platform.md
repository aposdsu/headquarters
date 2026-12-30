This project runs on GitHub; see the `platform-github:platform` skill for how each agency action works.

## Branches and Vercel deployments

Vercel's free plan allows 100 deployments a day across the account, and every push to a branch it deploys makes one. Skipping a build with an Ignored Build Step still counts. So `vercel.json` turns push deployments off for work branches (`feat/`, `fix/`, `chore/`, `refactor/`, `test/`, and the older automatic `claude/` and `ticket/` names) and for branches that change no app code (`design/`, `decisions/`, `docs/`). `main` deploys to production on every push, before and after the switch to `staging` ("The dev site" below).

Agent branches get previews only on request, from the `preview` workflow (`.github/workflows/preview.yml`). QA runs against a local production build, so most pull requests need none:

- **When the `preview` label is added.** Anyone who needs the deployed app adds it, for example the Reviewer Agent when a check depends on Vercel (environment variables, scheduled jobs, the proxy, real sign-in redirects). The workflow takes the label off when it's done, so adding it again builds another. If the label is still on and no preview is building, take it off and add it again.
- **By hand**, from the Actions tab: **preview › Run workflow**, with the pull request's number.

Each one builds the pull request's newest commit and posts the address in one comment on the pull request, which it updates each time. A pull request that changes only tests, docs, `.github/`, `.claude/`, design files or top-level markdown gets no preview, and the comment says so. Each pull request's preview has a database of its own, wiped and filled with the made-up chapter by each build, so previews of different pull requests build side by side. Pushing a fix doesn't build a preview: add the label when you need one. Pull requests from forks get none.

The `screenshots` label takes new component pictures and commits them to the pull request's branch (`tests/README.md`, "Component screenshots").

- Work that only changes docs, `DESIGN.md` or the design file goes on a branch starting with `design/`, `decisions/` or `docs/`. Those branches get no preview and no Vercel check.
- Anything that changes the app goes on a `feat/`, `fix/`, `chore/`, `refactor/` or `test/` branch, named as `docs/agents/git-housekeeping.md` says, so it gets previews for QA. Never put app code on `design/`, `decisions/` or `docs/`. CI fails a pull request from those branches if it changes anything outside docs, markdown, `design-file/`, `.github/` and `vercel.json`.
- Commit as often as you like, but push when a piece of work is ready, not after every commit.
- Stack pull requests whenever new work changes the same files as an open pull request, or needs its changes. See "Stacks and merging" below.

## The dev site

A version runs on a dev site before members get it (`docs/adr/0022-a-dev-site-before-the-live-site.md`). **It isn't switched on yet:** `docs/runbooks/turn-on-the-dev-site.md` has the steps. Today changes land on `main`, which is the live site, and `staging`, once it exists, only follows `main` so the dev site can be tried. It's switched on when the repository's default branch is `staging`. From then on:

- **A merge to `staging` updates only the dev site.** The workflow `dev site` checks it there, moves `main` to the same commit, and Vercel builds the live site from that, in about 12 minutes. A merged change is live when that run is green, not when it's merged.
- **Never push to `main` or merge into it.** Only the workflow moves it.
- **Smoke tests and QA of what landed run on the dev site,** with its made-up people. Add your own people and events for anything you change. Don't change the seven people the check signs in as (`tests/dev-site/check.spec.ts`): their password, email, position or two-step sign-in. That would stop the next version from going live.
- **A failed check** opens the issue "A version didn't reach the live site". It comes before other work, because nothing goes live until it's fixed. If it was a passing problem, run the failed jobs again. When Vercel's build failed, redeploy it in Vercel first: until it's ready, Vercel still says it failed.
- **The messages service:** a merge to `staging` updates the previews' copy. The live copy follows when the version moves to `main`. To run `messages` by hand after the switch, choose **Use workflow from: main**, or pass `--ref main`.
- **A change that breaks the check fails CI first,** in the screenshots job.

## Stacks and merging

Conflicts are fixed while the work is being written, never right before it lands. Work that touches the same files as other open work is stacked on it, and the whole stack lands together.

- **Where work lands.** Changes land on the repository's default branch: `main` today, and `staging` from the switch ("The dev site" above). Below, "the default branch" means that one, and branches start from it and pull requests target it.
- **Before starting**, list the files the work will change and compare them with every open pull request (`gh pr list --state open`, then `gh pr diff <n> --name-only`). If one overlaps, or the work needs its changes, branch from the top of that pull request's stack now. Don't wait for it to merge. The new pull request's base stays the default branch, because the merge queue only takes pull requests based on it, and its body starts "Builds on #P (review against `origin/<P's branch>`)". Work that shares no files with any open pull request branches from the default branch.
- **Migrations don't overlap.** New files in `drizzle/` never count as shared files: each migration is named after the moment it was made, a database applies every migration it hasn't run yet, and `pnpm db:check` fails, in the merge queue too, when two of them change the same part of the schema (`docs/adr/0020-migrations-from-parallel-pull-requests.md`). Migration pull requests aren't stacked, ordered or renumbered, and land in the merge queue together. `server/db/schema.ts` counts like any other file only where two pull requests change the same table.
- **Keep the stack current.** Whenever a branch lower in the stack changes, merge it into the branch above (`git merge origin/<branch below>`), and so on up to the top, the same day. Fix each conflict in that merge, and run the checks again. Merge `main` in only when GitHub shows a conflict: the merge queue tests every pull request on top of `main` anyway. Never rebase or force-push. Merging keeps every branch's history, so nothing above it breaks.
- **One line, never a tree.** Stack on the top of a stack, never on a pull request in its middle, so no two open pull requests that change the same files build on the same pull request. Two of them would conflict with each other again at landing.
- **Overlap found mid-work:** merge the other pull request's branch (the top of its stack) into yours now, fix the conflicts there, and add the "Builds on #P" line to your pull request's body.
- **A fix to a lower pull request** is merged up through every branch above it the same way. The tech lead keeps every stack current, since the session that opened an upper pull request may have ended.
- **Dropping a lower pull request:** the branches above already contain its commits. On the branch directly above it, revert each merge that brought it in (`git revert -m 1 <merge commit>`), take the "Builds on" line out of that pull request's body, close the dropped one, and merge the revert up the rest of the stack. Never rewrite the branches.
- **Milestone 1 is always at the bottom.** Milestone 1 work is never stacked on later work.
- **Landing.** Finished work lands all at once, never one pull request at a time.
  - **A finished stack** lands through its top pull request (`gh pr merge <n> --merge --auto`). Its branch already holds every pull request below it, so the whole stack takes one round of tests and one turn in the merge queue, and GitHub marks the others merged. If only the lower part is ready, that part lands now, through its highest ready pull request.
  - **Finished pull requests that aren't stacked** land as a group when more are ready than the queue tests at once: merge them all onto one landing branch, open one pull request that lists them, and queue that. Any that conflict go on a second landing branch, settled at the same time.
  - **Put the `landing group` label on that pull request when you open it,** before CI picks its specs, also when it builds on another landing branch. CI then compares it with `main` and runs the specs it edits and then the ones closest to its changes, as many as four runners can finish. The rest wait for the merge queue, since every pull request in it has had its own specs run. When it holds nothing but the latest commits of open pull requests whose `ci` passed, merged with no conflict, its tests, screenshots and browser specs are all left to the merge queue (`tests/README.md`, "CI"). So open it once they're all green, and make fixes in their own pull requests, not on the landing branch. Never put it on any other pull request: with a "Builds on #P" line and no label, CI compares with #P and runs the specs of the pull request's own changes.
  - **Every pull request in a stack or group still needs its own passing review, CI and QA first.** Lines settled by hand while combining them get a review too.
  - **Only the top or the group goes in the queue.** The queue drops a pull request whose branch holds another queued pull request's commits, so take the lower ones out first.
  - **Afterwards,** check that GitHub marked each one merged and closed its ticket.
  - The agency plugin's `land_ready.py` lands stacks this way. The tech lead runs it whenever finished work is waiting.
- **Slow landing is a fault to fix, not a status to report.** When finished work is waiting on other finished work, or a pull request times out in the queue, the tech lead stops and loops: find what each one is waiting for, name the cause, fix it where it lives (the script, the agency plugin, these docs, the CI setup), check that landing got faster, and go round again until nothing ready is waiting. Never put the same thing back in the queue the same way twice.
- Pull requests merge with a merge commit, never squashed or rebased. The repository allows only **Create a merge commit**, so a branch's own commits, and the merges that fixed its conflicts, land in `main` as they are.
- A branch is merged once `git branch --merged origin/main` lists it. Pull requests merged before this change were squashed, so their branches still look unmerged to git: check those on GitHub.
