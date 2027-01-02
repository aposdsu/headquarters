# Tests

## Where each kind of test lives

- **Unit tests**, component behaviour tests included, sit next to the code they test, with the same name and `.test.ts` or `.test.tsx` (`lib/mid-sentence.ts` and `lib/mid-sentence.test.ts`), so they move, split and are deleted with it. Vitest (`pnpm test`) finds them anywhere in `app/`, `components/`, `lib/` and `server/`. The ones still in `unit/` move next to their code in the same quiet window as that area's code. Nothing imports a test, so none is bundled, and a `.test.tsx` under `app/` is never a page or route: only `page` and `route` files are. `pnpm lists` leaves them out of the lists it builds from a folder's files.
- **Integration tests** (the database or a service) stay in `integration/`, in subfolders by area. They use PGlite (`support/db.ts`).
- **Browser (acceptance) tests** stay in `acceptance/`, in subfolders by area (for example `acceptance/events/`). A move into a subfolder updates `.github/e2e-map.json` to match.
- **Component screenshot tests** stay in `screenshots/`, below.
- **Snapshot tests** (`toMatchSnapshot`) aren't used.

## Folders

- `unit/`, `integration/`: Vitest (`pnpm test`).
- `acceptance/`: written by the test author before the code they test. `*.test.ts` run with Vitest, `*.spec.ts` with Playwright (`pnpm e2e`), each test at the size it is for: phone width unless it is marked `@desktop` (desktop width only) or `@both` (both). A spec listed in `tests/support/unsorted-specs.ts` hasn't been read for size yet, so all its tests run at both; `*.alone.spec.ts` run one at a time after the rest.
- `screenshots/`: component screenshot tests, below.

## Run one feature's e2e tests locally

```
pnpm e2e:local tests/acceptance/calendar-connection.spec.ts
```

It starts a throwaway Postgres 18 in Docker (production's version, as in CI; the Vitest tests' PGlite has its own) on a free port, migrates and seeds it, builds the app, runs only the specs you name (Playwright options such as `--project=desktop` or `-g "title"` work too) and removes the container, even on Ctrl+C. It never touches the development database in `.env.local`. Docker must be running; if it isn't, the script says so and stops.

Sessions in different worktrees can run it at the same time: the test servers move to eight free ports through `E2E_PORT` (`support/ports.ts`; unset, they are 3100 to 3107, as in CI). One run per worktree at a time, since each run builds into the worktree's `.next`. Specs that need a server's address import it from `support/ports.ts` instead of writing a port.

Nothing from the worktree is mounted into Docker. Keep it that way: Docker Desktop's file sharing list must never get a worktree's folder, because once that worktree is deleted Docker won't start.

## CI

`.github/workflows/ci.yml` runs the browser specs that can notice a change, on a pull request and in the merge queue. The required check, `ci`, passes a skipped browser job only when the plan has no use for it, the change is docs only or the pull request only lands tested ones (below), so a plan that broke fails it. Each job has its own throwaway Postgres. A failed run keeps its traces in the `playwright-traces-*` artifacts.

**A change to docs only** skips the app's checks and the messages service's, in the merge queue too. A change to `agency.json` counts as docs only when both versions of the file can be read and their values differ only in settings that nothing in CI, the tests or the app reads: `size_limits`. Add a setting to that list only when that's true of it, since a change to it then runs no test.

**On a pull request,** `quick` (lint, typecheck and the migration check), `tests` (Vitest, split over four runners), `screenshots` and `e2e (changed specs)` run side by side, with `messages` after `quick` when the change calls for it (below). `e2e (pick specs)` runs `scripts/e2e-specs.ts` first. `scripts/change-reach.ts` follows each changed file through what imports it to the pages made of it, and picks, each to run at the sizes its tests are marked for, the specs the map (below) lists for those pages, the specs that open their addresses, and the specs that import, read or run the file. A page a spec reaches only by clicking isn't found from the code, so it needs a line in the map; the nightly run's `pages` job finds the ones that are missing. It picks none for a job or server file no page or spec uses, or for a script, another workflow or a test without a browser that neither a spec nor their set-up uses. It picks all of them for what every page shares (the database's tables, sign-in, the layout, a shared component), for what the app and its browser tests are built and set up with (packages, settings, `ci.yml`, the test support the specs share, the scripts their servers run) and for a file it can't place, which the run names. The run says why for each file.

"Changes" means compared with `main`. A pull request stacked on another has the line `Builds on #12` in its text, and is compared with that one instead (`scripts/stack-base.ts`), so it runs the specs of what it changes itself and not the whole stack's. A file both of them change counts as its own. It's compared with `main` when there's no such line, when the line or two of them name different numbers (`Builds on #12 and #13`), once that pull request has landed or closed, when that one already holds all its commits (as a landing group does), and with the `landing group` label. A line in a comment or in code isn't read.

The picked specs are split over one to four runners, up to 300 tests each. When four can't finish them, as many as fit run, in this order: first the specs the branch adds or changes, then the ones the map lists for the changed files, then the other picks, each closest to the change first. Among the map's, a spec is closer the more of the changed files pick it and the fewer features their entries name; the branch's own specs that no entry picks come after its mapped ones. Among the other picks, a file that picks few specs says more about each than one that picks many. Of a change that picks every spec, only those it edits, those the map lists for it and those its other files pick can run here; with none of those, they're all left to the merge queue. A spec too big for the room that's left is skipped for a smaller one after it. A notice on the run lists what was left, the branch's own specs first, because GitHub cuts a long notice short and the landing script reads it to see whether they ran, and the name of `e2e (changed specs)` says how many spec files that was. `ci` still passes when no browser spec ran, so a job's name says it on the pull request: `e2e (no browser specs ran: too many, left to the merge queue)`, where the change needs testing another way or splitting, or `e2e (no browser specs ran: this change picks none)`.

`browser_checks` in `agency.json` holds the patterns the agency's scripts read this from: the names of the jobs that ran specs, the notice, and what counts as a spec file. Change them together with the workflow and the script.

**A pull request that only lands others** runs `quick` alone and leaves the rest to the merge queue, which runs all of it as for any change. The label `landing group` only makes CI look (`scripts/landing-group.ts`). Every commit in it has to be in an open pull request into `main`, not from a fork, whose `ci` passed on its latest commit, or be a merge that git makes the same way by itself. A pull request in it that builds on another counts only when that one is in it too, or has merged into `main`. One commit made on the landing branch, one merge with a conflict settled by hand, an older commit of a pull request, a `ci` that failed or is still running, or an answer GitHub doesn't give, and everything runs. So push the landing branch once every pull request in it is green, and fix what's wrong in the pull request it came from. The job `landing (tests left to the merge queue: each pull request here passed its own)` shows that it was skipped, and `changes` says why it was or wasn't.

**The messages service** (`workers/messages/`) is a package of its own that the app's install, checks and build leave out, so the `messages` job runs its own lint, typecheck, tests (in Cloudflare's runtime, with no account) and a browser check in Chromium, Firefox and WebKit. A pull request runs it when it changes the service, `lib/messages/`, `scripts/lists.ts`, `agency.json`, `pnpm-lock.yaml` or the workflow, and the merge queue does for every change but a docs-only one. `ci` passes it skipped only when none of those changed. Its tests are in `workers/messages/tests/`, and `pnpm --dir workers/messages browsers` uses port 8797: set `MESSAGES_PORT` when another worktree has it.

**A browser spec that needs the messages service is named `messages-live*.spec.ts`:** Playwright leaves those out unless `E2E_MESSAGES=1` starts the service, and a spec under any other name fails without it.

**The live version on a changed database.** While a new version goes live, the old one keeps running on the database the new one has changed. So a pull request or queued change that touches `drizzle/` also runs `live-on-changed`: `main`'s code, built, on a database that `main` set up and seeded and the change's migrations were then applied to, with `main`'s own specs for the main journeys at phone width (sign in, Home, events and sign-ups, check-in, updating members). When they fail, split the change into two pull requests: first add, then remove once nothing live uses the old part. A column being removed also comes out of `server/db/schema.ts` in the first step, because Drizzle names every column there on each insert and full select: let it be empty in the database, and leave the drop out of that migration. A journey already broken on `main` fails the same way. The run stops after 10 failures. The specs, and which files count as a database change, are in `scripts/live-on-changed.ts`. For any other change the job is skipped, and `ci` passes it. It starts when `screenshots` ends, so the two never run at the same time.

**The map** (`.github/e2e-map.json`) goes from an app folder to the features whose specs cover it: `"events"` stands for `events.spec.ts` and its `.alone` and `.switches-off` files. The longest matching folder wins, and a folder ending in `/.` covers only the files directly in it. A new page folder needs a line there: until it has one, a change to it runs every spec, with a warning. The queue picks from the map too, so a feature missing from an entry can be missed until the night. A file can also be listed by its path, for specs that only it needs or that test it most directly. A new kind of file that pages don't import (content, a config) goes in the map by its path, or in `scripts/change-reach.ts` when it shapes every page or none.

**In the merge queue,** `quick`, `tests` (split over two runners, as in the nightly run and a run started by hand), `screenshots` and `messages` run again, with `live-on-changed` when the database changed, and the same picker compares the queued change with `main`. Its picks run on up to ten runners. When they need more, or are all of them, the full `e2e` runs instead, split across 14 runners (five desktop, five phone, and two each for `desktop-alone` and `phone-alone`), the same in `launch-check.yml`. Each should finish in under two thirds of its 30-minute limit, so 20 minutes. When one takes much longer than the rest of its width, balance them before adding another: a full queue run has 18 jobs side by side, and the account runs 20 at once, which leaves two for a pull request's checks. `messages` starts when `quick` ends, so the two never run at the same time. The queue retries a failed Playwright or Vitest test once; pull request runs have no retries.

**Every night,** `nightly.yml` runs all of it on `main`, every spec included, and retries a failed Playwright test once. When a spec fails, its `cause` job runs it on the landings since the last good night (`scripts/nightly-cause.ts`) and says which one broke it, and whether that landing's own run had left the spec out. If it had, widen the rules or the map. The `pages` job runs whether or not a spec failed: each spec writes down the pages it opened, clicks included (`tests/support/opened-pages.ts`), and the job (`scripts/opened-pages.ts`) fails when a change to one of them wouldn't run that spec, naming the page and what to add to the map. Home is left out, because every signed-in test passes through it. A run takes 18 of the account's 20 jobs.

**Flaky tests.** A test that failed and then passed on the retry is listed in the job's summary as flaky. Fix it, or if that takes longer, file a ticket named after the test, with the `bug` label, and tag the test `test("Confirm ...", { tag: "@quarantine" }, ...)`. A quarantined test (Playwright only) still runs and is listed in the summary when it fails, but doesn't fail the run. Take the tag off with the fix.

## Database migrations

Migrations are named `YYYYMMDDHHMMSS_name.sql` (the UTC moment `pnpm db:generate` ran), with a snapshot `meta/YYYYMMDDHHMMSS_snapshot.json`; the numbered migrations (`0000_…`) keep their numbers and are the only ones in `drizzle/meta/_journal.json`, which never changes. `pnpm db:migrate` and every test database apply each migration that's not yet run, in file order, whatever its date. Pull requests that each add a migration need no stacking and no edits to each other's files. `pnpm db:check` fails a changed journal, a migration already on `main` that was edited, renamed or deleted, a `.sql` file that's neither in the journal nor timestamped, a timestamped one without its snapshot, two with one timestamp, and two migrations from parallel pull requests that don't fit together (both change the same column or index, or both create one table, or one drops what the other changes or relies on, such as a column the other indexes or a table it references), naming both files. CI runs it on the merged result in the merge queue, and Vercel's preview build runs it before migrating the shared development database. To fix a failure over a migration already on `main`, restore it from `main` and put the change in a new migration. For any other, delete the branch's own new migration (its `.sql` file and snapshot) and run `pnpm db:generate` again, copying any SQL written by hand into the new file; never run `drizzle-kit generate` directly.

A test of what a migration does to existing rows finds it by what its SQL does, never by its number or name, since a branch can regenerate it. It gets databases from `createTestDb()` or `applyMigrations` (`scripts/migrations.ts`): drizzle-orm's own migrator runs only the numbered migrations and skips every timestamped one, so use it only to build a database as it was before those.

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

3. Push, and add the `screenshots` label to the pull request. CI takes the pictures and commits them to the branch (below).

### Change a picture on purpose

1. Make the change.
2. Push, and add the `screenshots` label to the pull request.
3. Check the changed `.png` files in the pull request's diff.

### The `screenshots` label

Adding it runs `.github/workflows/screenshots.yml`: it takes every picture on the branch, commits the ones that changed to the branch, starts `ci` on that commit, and takes the label off. GitHub also holds a second `ci` run for approval on that commit: leave it, because approving it cancels the one already running. Pull the commit before you push again. If the branch got a newer commit meanwhile, it commits nothing and says so: add the label again. It works only for branches in this repository.

### Take the pictures on your computer

`pnpm screenshots:update` does the same without a push, and leaves the changed `.png` files for you to commit.

On Linux `pnpm screenshots:update` runs Playwright with `--update-snapshots`. On Windows and macOS `scripts/on-linux.ts` runs the same command inside Playwright's Linux image, so Docker must be running. It copies the worktree's files into the container instead of mounting the folder (see the file sharing rule above) and copies `tests/screenshots/` back, so only the pictures that changed are rewritten. It also starts a throwaway Postgres beside the container (the same image as `pnpm e2e:local`), migrates and seeds it, and gives the container made-up values for the variables CI sets (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `CHAPTER_NAME`, `CHAPTER_CONTACT_EMAIL`); nothing from your environment or `.env` files reaches it. The database is removed when the run ends, failed or not, and a crashed run's leftovers are removed at the next start. If Docker isn't running it says so and stops before packing anything.

## Naming and references

The test author reads this file before writing any test and adds a line to the feature's file in [tests/rules/](rules/) when a ticket sets a rule that later tests must keep. Keep each rule to one line, with its reason.

- Acceptance tests are named by feature or capability (`roster.spec.ts`, `free-time.test.ts`), never by ticket number. A later ticket adds to the feature's existing file. Several files for one feature share a name and differ by suffix: `.test.ts` (Vitest), `.spec.ts` (Playwright) and `.switches-off.spec.ts` (Playwright against the second server with every feature switch off), with `.alone` before `.spec.ts` or `.switches-off.spec.ts` for the ones that run apart.
- Test titles describe behavior, with no ticket numbers and no "criterion N"; the PR's test plan maps criteria to tests.
- Tests, comments and messages never reference tickets, docs paths or design-doc sections. State the reason in the comment itself, so the test makes sense with only the code in front of you.

## Writing a test

- Look first: find a test that already has the set-up and add the check there; a new test pays for its set-up again on every run.
- Name the fault: if you can't finish "this fails when someone ...", don't write it.
- Lowest level that can fail for the fault: the server (Vitest), then a rendered component, then the browser. Sign-in, sign-up, check-in, form and upload journeys, Back and Forward, focus, offline and push stay in the browser.
- One width unless the test is about width, touch or the keyboard: phone for members' screens (no mark), desktop for officers' tables (`@desktop`), both for what is laid out or operated differently by size and for the main path of a journey that must never break (`@both`, with a comment saying what differs by size). Put the mark in the test's options, `{ tag: "@desktop" }`, on a test or a `test.describe`, never `test.skip` for a size. A test has one mark at most. When unsure, `@both`. There is no `@phone` mark: a test with no mark runs at phone. A spec that is not on `tests/support/unsorted-specs.ts` must not skip itself for a size with `test.skip` or similar; use `{ tag: "@desktop" }` or `{ tag: "@both" }` on the test or describe instead, or `tests/unit/size-marks.test.ts` fails.
- Expected values come from the ticket, the design or a worked example, never from running the code or repeating its sum.
- Seen failing: a new or changed test has failed for the reason it exists, before the fix or with the fix taken out, and the pull request shows that failing line; a test nobody has seen fail may not be able to.

## Rules every test follows

- Local database only: tests change and delete what they need, so they only ever run against a database on the same computer (`pnpm e2e:local` starts a throwaway one); the configs refuse any other, so never get round that check, and connect only through `DATABASE_URL`, which it reads.
- Chapter-wide settings: a test that changes one (two-step sign-in, chapter or system settings, feature switch rows, setup state, what Google has said about HQ's accounts) goes in `<feature>.alone.spec.ts` (`.alone.switches-off.spec.ts`) and puts it back, unless no other spec file reads what it changes; a lock alone isn't enough, because a new test that reads the setting won't know to take it.
- Tests that run alone: each test in an `.alone` spec sets up everything it needs and puts it back, even when it fails, and never counts on another test before it, in the same file included. CI splits these tests over runners with a database each, so one can start on a fresh database or after any other.
- Made-up names: an account type, position or group a test makes never starts with a seeded one's name (`server/db/seed.ts`: Active, Treasurer, President), because the record stays in the database the whole run shares, where other specs pick the seeded one by the start of its name.
- Current term: a test that needs a term today falls inside uses `currentTestTerm()` (`acceptance/current-term-helpers.ts`), never written-out term dates, because grants, holdings and permissions count only inside a term and fixed dates start failing once the real term ends.
- Any hour: a test must pass when the run crosses midnight in the chapter's time zone. Read seeded dates from the database (the seed worked them out on the day it ran), take "today" from the chapter's zone rather than the runner's, and keep anything seeded as earlier today from landing on yesterday (`earlierToday`, `acceptance/notifications-helpers.ts`).
- Intercepted saves: a test that holds back, fails or counts saves with `page.route` or `context.route` blocks the service worker (`test.use({ serviceWorkers: "block" })`), because while the worker has the page a save can reach HQ without Playwright seeing it.
- No fixed waits (`waitForTimeout`, `networkidle`, a hand-written sleep): wait for the condition, and to prove something never happens move the page's clock (`page.clock`) or wait for a later signal, then assert; a sleep only slows the suite.
- Role queries skip what a modal dialog hides: while one is open the rest of the page has `aria-hidden`, so a row looks gone at once. Assert that something is gone, and read the database, only after the dialog has closed.
- Don't run another CI job's command (lint, typecheck, the screenshot suite) inside the e2e suite: check that CI runs it instead.
- Its own records: look for them by their tag, never by first, last, a count or "today's events", unless the test made everything on that screen; other tests write to the same database.
- Sizes: compare with a number from the design, never with the row or box beside it, and allow a pixel of difference.
- Two people at once: use real Postgres (`createPostgresDb`); the in-process database runs one request at a time, so nothing overlaps.
- Limits, path patterns and permissions: send what a real member sends, and one that must be refused.

## Rules for specific areas

Each feature's rules live in their own file in [tests/rules/](rules/). A ticket that sets a rule for a feature adds the line to that feature's file (or a new file for a new feature), never to this README and never to a shared list, so two pull requests for different features don't edit the same lines.
