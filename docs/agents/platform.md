This project runs on GitHub; see the `platform-github:platform` skill for how each agency action works.

## Branches and Vercel deployments

Vercel's free plan allows 100 deployments a day across the account, and every push to a branch makes one. Skipping a build with an Ignored Build Step still counts. `vercel.json` turns deployments off for branches that change no app code, so:

- Work that only changes docs, `DESIGN.md` or the design file goes on a branch starting with `design/`, `decisions/` or `docs/`. Those branches get no preview and no Vercel check.
- Anything that changes the app goes on any other prefix, so it gets a preview for QA. Never put app code on the prefixes above. CI fails a pull request from those branches if it changes anything outside docs, markdown, `design-file/`, `.github/` and `vercel.json`.
- Commit as often as you like, but push when a piece of work is ready, not after every commit.
- Stack pull requests only when one truly needs another. A fix to a stacked branch has to be pushed again to every branch above it.
