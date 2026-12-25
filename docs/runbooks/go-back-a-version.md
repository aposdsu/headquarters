# Put the version before back on the live site

Going back takes **seconds** once you confirm: Vercel says the switch usually finishes within seconds ([source](https://vercel.com/docs/instant-rollback#rollbacks-and-promotions-run-one-at-a-time)). Not measured here yet. Nothing is rebuilt, and only the version **right before** the current one can be chosen (Hobby plan).

**Is the dev site on?** In Vercel, open the project's **Settings › Environments › Production** and look at **Branch Tracking**. `live` means yes, `main` means no. It changes steps 4 and 5 ([Turn on the dev site](turn-on-the-dev-site.md)).

## 1. Is it the new version?

1. If only one feature is broken and it has a feature switch, turn it off and stop here: sign in to HQ, open **Feature switches**, pick the feature, choose **Off**, press **Save changes**, then **Turn off**.
2. Open [vercel.com](https://vercel.com), then the project behind `app.aposdsu.org`, then **Deployments**. Note when the current production version went live.
3. Did the problem start right after that? Check the error's first time in PostHog's **Error tracking**, and in the project's **Logs** (kept for one hour, so look now).
4. If it started earlier, going back won't help. Check [Vercel's status page](https://www.vercel-status.com) and the other services.

## 2. Did the new version change the database?

Going back does **not** undo database changes: the older code runs on the newer database.

1. In **Deployments**, open the current production version, then **Build Logs**, and search for `Applied`. Do the same for any failed **Production** build since the version before: its database changes stay.
2. Only if every one of those logs says `No migrations to apply.` is it safe: go to step 3.
3. Otherwise, each `Applied <name>.` is a file `drizzle/<name>.sql` on GitHub. Read it:

| The file does this | Go back? |
|---|---|
| `CREATE TABLE`, if every `REFERENCES` in it says `ON DELETE cascade` or `ON DELETE set null` | Safe |
| A new index that isn't `UNIQUE` | Safe |
| `ADD COLUMN` that may be empty, or has a `DEFAULT` | Safe |
| A new column or table that hides, blocks or turns something off | **No**: the old code doesn't know about it, and would show or allow it again |
| `DROP TABLE`, `DROP COLUMN`, `RENAME`, a changed column type | **No**: the old code asks for what's gone |
| A new `NOT NULL` column with no `DEFAULT`, or `SET NOT NULL` | **No**: the old code's saves fail |
| A new `UNIQUE`, `CHECK`, `REFERENCES` or trigger on an existing table | **No**, unless the old code could never break it |
| `UPDATE` or `DELETE` of existing rows | **No**, unless the old code doesn't read them |

Every statement in every file has to be Safe. One that matches two rows goes by the **No**, and so does one that's in no row or that you can't judge. Even when it's safe, the old code may not understand rows or queued work the new version wrote.

**If it's No,** don't go back. Turn the feature off (step 1.1) if you can, and fix forward (step 5). If data was deleted or overwritten, reverting code won't bring it back: see "Restoring a backup" in the [README](../../README.md#restoring-a-backup).

## 3. Go back

1. In Vercel, open the project's **Overview**.
2. On the **Production Deployment** tile, click **Instant Rollback**.
3. Select the previous deployment and click **Continue**.
4. Check that `app.aposdsu.org` is among the domains listed, then click **Confirm Rollback**.
5. Reload HQ and repeat what was broken.

The old version also gets back the Vercel settings (environment variables) it was built with. The messages service at Cloudflare doesn't move.

**If Messages broke after a run of the messages workflow** (on GitHub, **Actions** › **messages** shows when), whatever step 2 says: **Run workflow**, choose `go-back`, and run it on `main`. Then undo the change on `main` before anything else that changes Messages is merged: [more](messages-service.md#go-back-to-the-version-before).

## 4. Until you undo it, nothing new goes live

Vercel stops putting new versions live after a rollback.

- **With the dev site on:** on GitHub, open **Settings › Secrets and variables › Actions › Variables** and set `DEV_SITE` to `hold`. Then open **Actions › dev site** and cancel every run that's waiting or running: one that's past its check could still change the live database. Merges then reach only the dev site, and the live database stays as it is.
- **Without it:** merges to `main` still build, and **still change the live database**, so merge only the fix.

## 5. Fix forward, then go live again

1. On GitHub, open the merged pull request that caused it and click **Revert**. A group of changes merged together is reverted together.
2. **If it added files in `drizzle/`,** don't merge the plain revert. It deletes them, and the database check refuses that. Ask an agent to revert the code but keep `drizzle/` and `server/db/schema.ts` as they are, and to undo any harm with a new migration. Do the same if GitHub can't revert it automatically.
3. Give the revert a description in this shape, or its description check fails:

   ```
   ## Summary
   Reverts #123, which broke signing in. Part of #456.

   ## Changes
   - `app/example.tsx` (modified): back to how it was before #123.

   ## Test plan
   **Automated**
   - The checks on this pull request.
   ```

4. With the dev site on, set `DEV_SITE` back to `on` first. If a run of **Actions › messages** said meanwhile that the live copy was on hold, run that by hand with `deploy` before you do, unless the fault is in Messages: then the fix deploys it. Everything merged since goes live with the fix. Then click **Merge when ready**. It goes through the merge queue, which takes a while.
5. In Vercel, under **Deployments**, wait until the **Production** build of that merge says **Ready**. With the dev site on, it starts only once the check there has passed. The run **dev site** on GitHub ends red after half an hour, saying the live site runs an earlier version. That's because of the rollback, and step 6 ends it.
6. Open **Overview**, click **Manage** on the **Production Deployment** tile, select that newest build, and click **Confirm**. Check it's the fixed one: an earlier build may still have the fault. New merges go live by themselves again.
7. Reload HQ and check. Then open the **System** page and look for work that failed.

Each merge and build counts against Vercel's 100 new versions a day.

## Practising it

Do this once, then fill in the table below. It changes the live site for a few minutes, so pick a quiet time, tell the other admins, and merge nothing until it's over: with the dev site off, a merge would change the live database while the older code is live, and it would become the "newest build" in step 6.

1. Before touching Vercel, do step 2.1 and 2.2. Practise only if every log says `No migrations to apply.` Note the newest Production build: that's the one to put back.
2. Note the time. Follow step 3 from 3.1 to **Confirm Rollback**, and note the time when `app.aposdsu.org` shows the older version (`/api/version` names the commit).
3. Skip step 1 and the rest of step 2: there is no fault to find. Then do step 5.6, choosing the build you noted, and note that time too. Skip steps 5.1 to 5.5: nothing was reverted.
4. Add a row below: the date, how long going back took, how long putting the newest version back took, and every button or step that didn't match this guide. Fix the guide for each.

## Practised

| Date | What was learned |
|---|---|
| Not yet | This guide hasn't been practised. Times and button names come from Vercel's documentation, read 2026-12-23. |

More on what HQ relies on in Vercel: [Vercel](../services/vercel.md#going-back-to-an-older-version). Vercel's own pages: [Instant Rollback](https://vercel.com/docs/instant-rollback).
