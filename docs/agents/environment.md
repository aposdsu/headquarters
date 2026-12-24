# Our environment

Which tools, accounts and machines the agency works with on this project, and what isn't available. Check this before choosing a tool, and don't assume one that isn't listed. Fill it in by checking, not from memory. When something changes (a new connector, a plan upgrade, a missing permission fixed), update this file on a PR.

## Machine

Two desktops, not laptops. Both run ticket sessions. Landing (the agency plugin's `land_ready.py`, which queues ready PRs) stays on the first.

- **First computer:** Intel i7-6700K (4 cores, 8 threads), 32 GB of RAM, Windows 10.
- **Second computer:** Intel i5-12600K (10 cores, 16 threads), 32 GB of RAM, Windows 11 Pro. Its Node 26 has no `corepack`, and the `corepack` on its PATH is a leftover from an old Node 16 install that fails: don't use or enable it. Run `pnpm` directly (`pnpm install --frozen-lockfile`).
- **Heavy checks** run one at a time on each computer, through `run_checks.py`.
- **Shells** are PowerShell 5.1 and Git Bash on both. `docs/agents/windows.md` has the quirks agents hit.
- **Long paths:** `git worktree remove --force` fails on long `node_modules` paths ("Filename too long"). It still unregisters the worktree. Delete the folder that's left with `Remove-Item -LiteralPath "\\?\C:\full\path" -Recurse -Force`.
- **Parallel work:** sessions run side by side in their own git worktrees, through the Claude desktop app. Auto-fix can watch a PR and wake its session on CI failures, conflicts and review comments.

## Code, tickets and checks

- **GitHub:** `aposdsu/headquarters` holds the code, tickets and checks. `docs/agents/platform.md` says how each action works.
- **Merge queue:** `main` has one, and the required check is `ci`. Queue a PR with `gh pr merge <n> --merge --auto`.
- **`gh` permissions:** the token has no `project` scope, so agents can't add tickets to the project board. The client can fix that with `gh auth refresh -s project`.

## Hosting and data

These are free plans, and their limits are in `CLAUDE.md` and `docs/services.md`.

- **Vercel Hobby:** hosts the app. Previews are built only by the GitHub Actions preview workflow.
- **Neon Free:**
  - The production database is separate.
  - Local development shares one development database. Each pull request's preview has its own beside it, and so does the dev site once it's on.
- **Vercel connector:** sessions can read deployments and logs through it.

## Design

- **No Figma or other design tool.** The design lives in the repo:
  - `PRODUCT.md` and `DESIGN.md` hold the rules and tokens.
  - `design-file/` is a self-contained HTML design file that shows the tokens and screens and opens in any browser.
- **The Designer Agent** works through Impeccable and keeps `design-file/` in step with `DESIGN.md`.

## Browsing and QA

- **Browsers:** the desktop app's built-in browser and Claude in Chrome are both available. QA runs against a local production build or a preview.
- **Screenshots:** `docs/agents/platform.md` says where they go. Pushing them must not start a Vercel build, so check `vercel.json`.

## Connectors

- **Available in sessions:** Google Drive, Docs and Sheets, plus Gmail and Calendar.
- **The client's accounts:** agents don't use these to send mail or change the client's calendar.

## Missing

A missing tool isn't a blocker, and it's a question for the client only if fixing it costs money.

- **Project board access:** the `gh` token has no `project` scope, so tickets are added to the board by the client (see "Code, tickets and checks").
- **Design tool:** none, so the design lives in the repo (see "Design").
