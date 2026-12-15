# Tests

- `unit/`, `integration/`: Vitest (`pnpm test`). Integration tests use PGlite (`support/db.ts`).
- `acceptance/`: written by the test author before each ticket's code. `*.test.ts` run with Vitest, `*.spec.ts` with Playwright (`pnpm e2e`) at phone and desktop width.
- `screenshots/`: component screenshot tests, below.

## Run one ticket's e2e tests locally

```
pnpm e2e:local tests/acceptance/113-google-calendar.spec.ts
```

It starts a throwaway Postgres in Docker on a free port, migrates and seeds it, builds the app, runs only the specs you name (Playwright options such as `--project=desktop` or `-g "title"` work too) and removes the container, even on Ctrl+C. It never touches the development database in `.env.local`. Docker must be running; if it isn't, the script says so and stops.

Sessions in different worktrees can run it at the same time: the app servers move to four free ports through `E2E_PORT` (`support/ports.ts`; unset, they're 3100 to 3103, as in CI). One run per worktree at a time, since each run builds into the worktree's `.next`. Specs that need a server's address import it from `support/ports.ts` instead of writing a port.

Nothing from the worktree is mounted into Docker. Keep it that way: Docker Desktop's file sharing list must never get a worktree's folder, because once that worktree is deleted Docker won't start.

## CI

`.github/workflows/ci.yml` runs side by side: `quick` (lint, typecheck, Vitest and the migration check), `e2e` split across three runners, and `screenshots`. Each has its own throwaway Postgres. The required check, `ci`, passes only when all of them pass. A failed run keeps its traces in the `playwright-traces-*` artifacts.

`pnpm db:check` fails when a branch's migrations clash with main's: two with one number, a number main already uses, or a new one dated before main's newest. It compares with main only: two open pull requests that each add the same number both pass until one merges, so stack them (docs/agents/platform.md). CI runs it, and Vercel's preview build runs it before migrating the shared development database. To fix a clash, update the branch from main, delete the branch's own new migration (its `.sql` file, snapshot and journal entry) and run `pnpm db:generate` again.

## Component screenshots

Each component example on the test-only page `/test/components` (`app/test/components/page.tsx`) has a saved picture at phone width (390px) in light and in dark mode. CI compares every example with its pictures and fails when one looks different, with the difference in the `playwright-traces-screenshots` artifact (`*-diff.png`).

Pictures depend on the operating system's fonts, so they're only taken on Linux. On Windows and macOS `pnpm screenshots` skips every test with "Screenshots only run in CI on Linux".

### Add an example

1. Add the component to `app/test/components/page.tsx`, once per state, each in an element with its own `data-testid`.
2. Add a test to a spec in `tests/screenshots/` that imports `test` and `expect` from `./test`:

   ```ts
   test("primary button", async ({ page }) => {
     await page.goto("/test/components");
     await expect(page.getByTestId("button-primary")).toHaveScreenshot(
       "button-primary.png",
     );
   });
   ```

3. Run `pnpm screenshots:update` to save its pictures.
4. Commit the new `.png` files in `tests/screenshots/*-snapshots/` with the change.

### Change a picture on purpose

1. Make the change.
2. Run `pnpm screenshots:update`.
3. Check the changed `.png` files in the pull request's diff, and commit them.

On Linux `pnpm screenshots:update` runs Playwright with `--update-snapshots`. On Windows and macOS `scripts/on-linux.ts` runs the same command inside Playwright's Linux image, so Docker must be running. It copies the worktree's files into the container instead of mounting the folder (see the file sharing rule above) and copies `tests/screenshots/` back, so only the pictures that changed are rewritten.

## Rules from later tickets

- #35: PostHog loads only when `VERCEL_ENV=production` and a member is signed in (never decided by page address). Every page carries the content security policy from `server/csp.ts`; a new outside address needs its ticket to change that test's allowed list. The public surface is in the header of `acceptance/35-posthog.test.ts`.
- #37: The signed-in shell's tests use the 2026-12-09 names (docs/brief.md change log): "Requirements" (route `/tasks`), "Manage requirements", "Membership", and no More tab on phones (the app bar's "Open menu" opens the drawer). Shared helpers are in `acceptance/37-shell-helpers.ts`.
- #58: backup tests (`acceptance/58-*.test.ts`) need bash, gpg, pg_dump, pg_restore, psql and a Postgres server; they skip locally without them and fail when `CI` is set. **Manual check, criterion 2 (can't be automated):** in Cloudflare, open the backup bucket's Settings, then Object lifecycle rules, and confirm a rule deletes objects 30 days after upload. Write what you saw on the ticket.
- #52: the installable-app tests (`acceptance/52-installable-app.spec.ts`) find icons through the manifest and the page's `<link>` tags, never by file name. The service worker must be a plain script with no `setInterval`, `setTimeout` or periodic sync (ADR 0004), so don't generate it with a library that adds timers. The signed-in manifest test skips without `DATABASE_URL`.
- #113: Google calendar end-to-end tests use the fake Google in `acceptance/113-fake-google-server.ts` (port 3103, started by playwright.config.ts; the app reaches it through GOOGLE_TEST_URL). Each test makes its own member and its own example.com Google address, using `acceptance/113-helpers.ts`, so parallel tests never share state. Vitest tests use `acceptance/113-fake-google-calendar.ts`.
- #130: notification tests seed through `sendNotification(getDb(), ...)` (`acceptance/130-helpers.ts`, `note()`), each test with its own member, and read what the app kept with `readStates()`. A background tab is simulated with `startInBackground(page)` (hidden, no focus) and `showPage(page)`. Where DESIGN.md (2026-12-09) and the ticket differ, the tests follow DESIGN.md: no "Banner" or "Pop-up" label on the page, and rows scrolled past stay on it (no 150-row cap).
- #50: the member screens' tests (`acceptance/50-*`) make their own members, account type and officers per test (`50-roster-helpers.ts`) and never change seeded data. Give "Manage the roster" through a role and grant, as the helpers do. The word "stage" is on no member screen.
- #114: free-time tests use `acceptance/114-helpers.ts` (a made-up account type or group of new members per test, on top of the 113 helpers). The Free time page is `/free-time`; the audience is `?accountTypes=<ids>&groups=<ids>&positions=<ids>` and the week `?week=<Sunday, yyyy-mm-dd>`. Each heat map cell's accessible name is the design's text ("Wednesday, February 10, 10:00 AM: 1 of 2 free"); find cells by it, never by position.

- #32: bounce read-back tests (`acceptance/32-bounce-readback.test.ts`) fake Gmail's mailbox inside the test. The code reads it with `after:<epoch seconds>` in `q` plus `includeSpamTrash=true`, GET only. The public surface to build is listed in the test's header: `server/email/bounces.ts`, `server/actions/members.ts` (`changeMemberEmail`), and `sendEmails` skipping bouncing addresses and scheduling the 30-minute check.
- #40: HQ has one pair of Google accounts, so the Google connection tests (`acceptance/40-google-connection.spec.ts`) share state: they take a database lock through `acceptance/40-helpers.ts`, one at a time, and leave nothing connected. While one has an account broken, every admin page shows the warning banner, so other specs must look for their own content and never assert a page has nothing else on it. The fake Google (`113-fake-google-server.ts`) also answers HQ's internal OAuth client (`e2e-internal-client`, passed to the app as `GOOGLE_INTERNAL_CLIENT_ID` and `GOOGLE_INTERNAL_CLIENT_SECRET` by `playwright.config.ts`).
