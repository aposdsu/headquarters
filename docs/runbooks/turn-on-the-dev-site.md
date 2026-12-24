# Turn on the dev site

Until step 7, members notice nothing and `main` goes live by itself as before. Step 7 is the switch. Why it works this way: [the decision](../adr/0022-a-dev-site-before-the-live-site.md).

Before you start, the change that added this guide has landed, and `https://app.aposdsu.org/api/version` answers with `"site":"live"`.

| | Where | Change | Check | Undo |
|---|---|---|---|---|
| 1 | A terminal | Make the branch: `gh api repos/aposdsu/headquarters/git/refs -f ref=refs/heads/live -f sha=$(gh api repos/aposdsu/headquarters/commits/main --jq .sha)` | GitHub lists the branch `live`. Vercel's **Deployments** shows nothing new | Delete the branch |
| 2 | Vercel › the project › **Settings › Deployment Protection › Protection Bypass for Automation** | Add a secret, with the note `dev site`. Copy it | Above it, **Vercel Authentication** is on, with **Standard Protection** (it was on December 23) | Delete the secret |
| 3 | Vercel › **Settings › Git › Deploy Hooks** | Name `live`, branch `live`, **Create Hook**. Copy its address, which works like a password | Open a terminal and run `curl -X POST` with the address. **Deployments** shows a new **Preview** from `live`. If nothing appears, stop here | Delete the hook |
| 4 | GitHub › **Settings › Environments › New environment** | Name `dev-site`. Under **Deployment branches**, choose **Selected branches** and add `main`. Add two environment secrets: `VERCEL_BYPASS_SECRET` (step 2) and `DEPLOY_HOOK_URL` (step 3) | Both names are listed | Delete the environment |
| 5 | GitHub › **Settings › Secrets and variables › Actions › Variables** | New repository variable `DEV_SITE`, value `on` | After the next landing, **Actions › dev site** is green, and `live` is at the same commit as `main`. The live site still updated from `main` | Change it to `off` |
| 6 | GitHub › **Settings › Rules › Rulesets › New branch ruleset** | Name `live`, **Active**, target the branch `live`. Turn on **Restrict deletions**, **Block force pushes**, and **Require status checks to pass** with `dev-site-check` from GitHub Actions | The next landing still moves `live` | Set it to **Disabled** |
| 7 | Vercel › **Settings › Environments › Production › Branch Tracking** | **The switch.** Change `main` to `live`, and **Save** | At once: the live site is as it was. Then see "After the switch" | Change it back to `main`. The next landing goes live by itself, as before |

**Before step 7,** wait until a landing that changed a file in `.github/workflows/` has moved `live` too. GitHub may refuse that move, and the run then says `workflows` in its error. If it does, don't switch: the workflow needs another key first.

Also before step 7, under **Settings › Environment Variables**, check that none of these is set for **Preview**. The dev site won't start with one: `GOOGLE_INTERNAL_CLIENT_SECRET`, `GOOGLE_MEMBERS_CLIENT_SECRET`, `GOOGLE_API_KEY`, `GITHUB_APP_PRIVATE_KEY`, `QSTASH_TOKEN`, `VAPID_PRIVATE_KEY`.

**Private messages:** the dev site uses the previews' copy of the messages service, because it reads Vercel's **Preview** values. For Preview, `MESSAGES_URL` has to be the address with `-dev`. HQ ignores the live one there, and Messages then shows only made-up chats. [Which copy a site uses](messages-service.md#which-copy-a-site-uses).

## After the switch

1. **It works.** Land something harmless. **Deployments** shows a Preview from `main`, then a Production build from `live`. **Actions › dev site** is green, and `https://app.aposdsu.org/api/version` names the commit.
2. **It holds back.** On the dev site, `https://headquarters-git-main-kingsley-ramos-projects.vercel.app`, sign in as a made-up person and change their password. Land something harmless. The run fails, an issue opens, and the live site keeps its version.
3. Change the password back, and choose **Re-run failed jobs** on that run. The version goes live, and the issue closes.
4. Put the dev site's address in `agency.json`, as `staging_url`.

## Holding the live site where it is

1. Set `DEV_SITE` to `hold`.
2. In **Actions › dev site**, cancel every run that's waiting or running. One that has already called Vercel can't be taken back: if Vercel is building `live`, cancel that build under **Deployments**. Its database change may already be made.

`main` goes on updating the dev site, and the live site, its database and the live copy of the messages service stay as they are. **Before you set it back to `on`,** if a run of **Actions › messages** said the live copy was on hold, run that workflow by hand with **deploy** and wait for the green check: the site may need the newer service. Then set it to `on`, and the next landing goes live with everything before it.

Use `hold`, not `off`: with `hold`, CI still tries each database change with the version members have.
