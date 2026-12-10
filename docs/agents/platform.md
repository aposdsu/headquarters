This project runs on GitHub; see the `platform-github:platform` skill for how each agency action works.

## Branches and Vercel deployments

Vercel's free plan allows 100 deployments a day across the account, and every push to a branch makes one. Skipping a build with an Ignored Build Step still counts. `vercel.json` turns deployments off for branches that change no app code, so:

- Work that only changes docs, `DESIGN.md` or the design file goes on a branch starting with `design/`, `decisions/` or `docs/`. Those branches get no preview and no Vercel check.
- Anything that changes the app goes on any other prefix, so it gets a preview for QA. Never put app code on the prefixes above. CI fails a pull request from those branches if it changes anything outside docs, markdown, `design-file/`, `.github/` and `vercel.json`.
- Commit as often as you like, but push when a piece of work is ready, not after every commit.
- Stack pull requests only when one truly needs another. A fix to a stacked branch has to be pushed again to every branch above it.

## Merging

Pull requests merge with a merge commit, never squashed. The repository allows only **Create a merge commit**, so a branch's own commits, and the merges that fixed its conflicts, land in `main` as they are.

- Give the client `gh pr merge <n> --merge --delete-branch`. This replaces the platform skill's `--squash` command.
- Stacked pull requests: once the lower one merges, retarget the upper one with `gh pr edit <n> --base main`. Its branch already holds the lower one's commits, which are now in `main`, so it needs no rebase and no force push.
- A branch is merged once `git branch --merged origin/main` lists it. Pull requests merged before this change were squashed, so their branches still look unmerged to git: check those on GitHub.
