# Turn on the dev site

The switch: changes start landing on `staging`, the dev site, and move to `main`, the live site, only after its check. Why it works this way: [the decision](../adr/0022-a-dev-site-before-the-live-site.md).

It has three parts. **A** is preparation with the switch off: members notice nothing and changes keep landing on `main`. **B** is the switch day, in one sitting. **C** is how to go back.

Already done (December 2026): a secret for getting past Vercel's login (Vercel › **Settings › Deployment Protection › Protection Bypass for Automation**, saved in GitHub's environment `dev` as `VERCEL_BYPASS_SECRET`), the environment `dev` itself, and an old branch `live` with its deploy hook. The branch and hook are replaced below.

`DEV_SITE` stays `off` through all of part A.

## A. Preparation, with the switch off

Do these in order, on a day with no landing in a hurry. Each landing from step 4 on also builds the dev site, one more of Vercel's 100 versions a day. Until the switch, `staging` has no branch rule, so anyone who can push to the repository could run code on it that reads the three secrets in the environment `dev`.

| | Where | Change | Check | Undo |
|---|---|---|---|---|
| 1 | Vercel › **Settings › Environment Variables** | None of these may be set for **Preview**, or the dev site won't start: `GOOGLE_INTERNAL_CLIENT_SECRET`, `GOOGLE_MEMBERS_CLIENT_SECRET`, `GOOGLE_SENDING_ACCOUNT`, `GOOGLE_CALENDAR_ACCOUNT`, `GOOGLE_FILES_ACCOUNT`, `GOOGLE_API_KEY`, `GITHUB_APP_PRIVATE_KEY`, `QSTASH_TOKEN`, `VAPID_PRIVATE_KEY`. Take **Preview** off any that has it. For **Preview**, `MESSAGES_URL` is the address with `-dev` ([why](messages-service.md#which-copy-a-site-uses)) | The list has none of them for Preview | Tick **Preview** again on the same variable |
| 2 | GitHub › **Settings › Environments › dev › Deployment branches and tags** | **Add deployment branch or tag rule**, and enter `staging`. Keep `main` | Both `main` and `staging` are listed | Delete the `staging` rule |
| 3 | Vercel › **Settings › Git › Deploy Hooks**, then GitHub › **Settings › Environments › dev** | Name `main`, branch `main`, **Create Hook**. Change the secret `DEPLOY_HOOK_URL` to its address, then delete the old hook named `live` | The secret says it was updated just now, and the hook is listed with branch `main`. Don't call it: it would build the live site | Make a hook again and paste its address |
| 4 | A terminal, in the repository | Make `staging` from the commit before the last landing that changed a workflow, so step 6 proves GitHub lets a workflow move a branch over such a change. Run `git fetch origin`, then `git log origin/main --first-parent -1 --format=%H -- .github/workflows`, then `gh api repos/aposdsu/headquarters/git/refs -f ref=refs/heads/staging -f sha=$(git rev-parse <that commit>^1)` | GitHub lists the branch `staging` | GitHub › **Branches** › the bin next to `staging` |
| 5 | Vercel › **Settings › Git › Deploy Hooks** | Name `staging`, branch `staging`, **Create Hook**. In GitHub's environment `dev`, **Add secret** `STAGING_HOOK_URL` with its address | Run `curl -X POST` with the address. Vercel's **Deployments** shows a new **Preview** from `staging` | Delete the hook and the secret |
| 6 | Wait for the next landing on `main` | Nothing to do | **Actions › staging** is green, and GitHub's **Compare** page for `main...staging` shows nothing different. The summary of its job `show` says whether Vercel built `staging` by itself or its hook did | Delete the branch |

**If step 6 is red with a message about `workflows` permission, stop.** GitHub won't let the workflow's token make this move, so the same would happen to `main`. A change to the two jobs that move a branch is needed, using a fine-grained token with **Contents** and **Workflows** write on this repository only. Don't switch before it has landed and step 6 is green.

**Practise the check** (nothing is moved, and no version reaches members):

1. GitHub › **Actions › dev site › Run workflow**, choose **Use workflow from: staging**, **Run workflow**. The job `dev-site-check` is green and the other jobs are skipped.
2. **A bad version is stopped.** On the dev site, `https://headquarters-git-staging-kingsley-ramos-projects.vercel.app`, sign in as one of the made-up people the check uses (`tests/dev-site/check.spec.ts` names them; the password is `SEED_PASSWORD` in `server/db/seed.ts`) and change their password. Run the workflow again: it's red at the check.
3. Change the password back, and choose **Re-run failed jobs** on that run: it's green.

## B. The switch, in one sitting

Before you start: it's a quiet day, the merge queue is empty, **no pull request is set to merge when ready, no landing script is running**, **Actions › staging** is green, `main...staging` shows nothing different, and the practice above has passed.

| | Where | Change | Check | Undo |
|---|---|---|---|---|
| 1 | GitHub › **Settings › Rules › Rulesets › New branch ruleset** | Do this first, so `main` is never without a rule. Name `main only takes checked versions`, **Active**, **Add target › Include by pattern** `main`. Turn on **Restrict deletions**, **Block force pushes**, and **Require status checks to pass** with `dev-site-check` from GitHub Actions. Leave **Require a pull request** and **Restrict updates** off: the workflow moves `main` itself. No bypass list | The ruleset lists `main` and that one check | Set it to **Disabled** |
| 2 | GitHub › **Settings › General › Default branch** | Press the switch-branches button (two arrows), pick `staging`, **Update**, and confirm | The repository's front page opens on `staging`. **Actions › staging** no longer starts on landings | Pick `main` again |
| 3 | GitHub › **Settings › Rules › Rulesets** | Open the ruleset that has protected `main` until now (the one with the merge queue and the required check `ci`). Under **Target branches**: if it lists **Default**, it now follows `staging` by itself, so also remove any `main` it names; otherwise remove `main` and **Add target › Include by pattern** `staging`. **Save**. If `main` is protected under **Settings › Branches** instead, move that rule the same way | The ruleset lists `staging` only, with **Require merge queue** and `ci` | Add `main` back and remove `staging` |
| 4 | GitHub › **Settings › Environments › messages-live › Deployment branches and tags** | Add `staging`, keeping `main`. Leave `messages-restore` as it is: it runs on `main` | Both are listed | Delete the `staging` rule |
| 5 | GitHub › **Settings › Secrets and variables › Actions › Variables** | `DEV_SITE` to `on` | The variable reads `on` | Change it to `off` |
| 6 | Each open pull request | **Edit** (next to its title), and change the base from `main` to `staging`. Or in a terminal, `gh pr edit <number> --base staging`, one at a time | `gh pr list --base main --state open` prints nothing | Change the base back |
| 7 | A pull request that changes something harmless | Land it: **Merge when ready** | **Actions › dev site** is green in all jobs, Vercel's **Deployments** shows a **Preview** from `staging` and then a **Production** build from `main`, and `https://app.aposdsu.org/api/version` names the commit | Part C |
| 8 | The dev site | Hold a bad version back: change a made-up person's password, land something harmless. The run fails, an issue opens, and the live site keeps its version | `main` hasn't moved | Change the password back and choose **Re-run failed jobs**: the version goes live and the issue closes |
| 9 | GitHub › **Branches** | Note the last commit of the branch `live`, then delete it | It's gone | `gh api repos/aposdsu/headquarters/git/refs -f ref=refs/heads/live -f sha=<that commit>` |

Then, by the agents: put the dev site's address in `agency.json` as `staging_url`, and run `git remote set-head origin -a` in each computer's main checkout, so `origin/HEAD` points at `staging`.

## C. Go back

To hold the live site where it is without undoing the switch, see below. To undo the switch, in this order:

| | Where | Change | Check |
|---|---|---|---|
| 1 | GitHub › **Actions** | Set the variable `DEV_SITE` to `off`, then cancel every run of **dev site** that's waiting or running | No run is going. One that already asked Vercel can't be taken back |
| 2 | GitHub › **Settings › Rules › Rulesets** | On the ruleset with the merge queue and `ci`, add `main` to **Target branches** again. Keep `staging` for now | It lists `main` |
| 3 | GitHub › **Settings › Environments › messages-live** | Delete the `staging` branch rule | Only `main` is listed |
| 4 | GitHub › **Settings › General › Default branch** | Back to `main` | The front page opens on `main` |
| 5 | GitHub › **Settings › Rules › Rulesets** | Set `main only takes checked versions` to **Disabled** | A pull request into `main` shows **Merge when ready** |
| 6 | GitHub › **Pull requests** | If `staging` holds a change members must not get, land its **Revert** into `staging` first. A pull request branched from `staging` carries what was there, so read its **Files changed** after the next step, and close it if the change is in it | `main...staging` shows only what members should get |
| 7 | Each open pull request | Base back to `main` | `gh pr list --base staging --state open` prints nothing |
| 8 | A terminal | If `staging` has something `main` doesn't and members should have it, save the text below as `staging.md`, run `gh pr create --base main --head staging --title "Bring staging to main" --body-file staging.md`, and land it. It skips the dev site's check | `main...staging` shows nothing different |
| 9 | GitHub › **Settings › Rules › Rulesets** | On the ruleset with the merge queue and `ci`, remove `staging` from **Target branches** if it's listed by name. It would stop `staging` from being deleted or moved | It lists `main`, and not `staging` |
| 10 | GitHub › **Branches** | Delete `staging`. To practise again, make it from `main` (A4) | **Actions › staging** goes green at the next landing |

The text for step 8:

```
## Summary
Brings what is on `staging` to `main`. Part of #822.

## Changes
- What was merged to `staging` and isn't on `main` (modified): members get it.

## Test plan
**Automated**
- The checks on this pull request.
```

## Holding the live site where it is

1. Set `DEV_SITE` to `hold`.
2. In **Actions › dev site**, cancel every run that's waiting or running. One that has already moved `main` can't be taken back: if Vercel is building `main`, cancel that build under **Deployments**. Its database change may already be made.

Merges go on updating the dev site, and `main`, the live site, its database and the live copy of the messages service stay as they are. **Set it back to `on`** and the next landing goes live with everything before it, or run **dev site** by hand on `staging` to publish what's there now.
