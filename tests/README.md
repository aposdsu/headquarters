# Tests

- `unit/`, `integration/`: Vitest (`pnpm test`). Integration tests use PGlite (`support/db.ts`).
- `acceptance/`: written by the test author before the code they test. `*.test.ts` run with Vitest, `*.spec.ts` with Playwright (`pnpm e2e`) at phone and desktop width; `*.alone.spec.ts` run one at a time after the rest.
- `screenshots/`: component screenshot tests, below.

## Run one feature's e2e tests locally

```
pnpm e2e:local tests/acceptance/calendar-connection.spec.ts
```

It starts a throwaway Postgres in Docker on a free port, migrates and seeds it, builds the app, runs only the specs you name (Playwright options such as `--project=desktop` or `-g "title"` work too) and removes the container, even on Ctrl+C. It never touches the development database in `.env.local`. Docker must be running; if it isn't, the script says so and stops.

Sessions in different worktrees can run it at the same time: the test servers move to eight free ports through `E2E_PORT` (`support/ports.ts`; unset, they are 3100 to 3107, as in CI). One run per worktree at a time, since each run builds into the worktree's `.next`. Specs that need a server's address import it from `support/ports.ts` instead of writing a port.

Nothing from the worktree is mounted into Docker. Keep it that way: Docker Desktop's file sharing list must never get a worktree's folder, because once that worktree is deleted Docker won't start.

## CI

`.github/workflows/ci.yml` runs side by side: `quick` (lint, typecheck, Vitest and the migration check), `e2e` split across six runners (two desktop, two phone, and one each for `desktop-alone` and `phone-alone`), and `screenshots`. Each has its own throwaway Postgres. The required check, `ci`, passes only when all of them pass; a change to docs and design files alone skips them. A failed run keeps its traces in the `playwright-traces-*` artifacts.

`pnpm db:check` fails when a branch's migrations clash with main's: two with one number, a number main already uses, or a new one dated before main's newest. It compares with main only: two open pull requests that each add the same number both pass until one merges, so the second pull request has to be stacked on the first. CI runs it, and Vercel's preview build runs it before migrating the shared development database. To fix a clash, update the branch from main, delete the branch's own new migration (its `.sql` file, snapshot and journal entry) and run `pnpm db:generate` again.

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

## Naming and references

The test author reads this file before writing any test and adds a line when a ticket sets a rule that later tests must keep. Keep each rule to one line, with its reason.

- Acceptance tests are named by feature or capability (`roster.spec.ts`, `free-time.test.ts`), never by ticket number. A later ticket adds to the feature's existing file. Several files for one feature share a name and differ by suffix: `.test.ts` (Vitest), `.spec.ts` (Playwright) and `.switches-off.spec.ts` (Playwright against the second server with every feature switch off), with `.alone` before `.spec.ts` or `.switches-off.spec.ts` for the ones that run apart.
- Test titles describe behavior, with no ticket numbers and no "criterion N"; the PR's test plan maps criteria to tests.
- Tests, comments and messages never reference tickets, docs paths or design-doc sections. State the reason in the comment itself, so the test makes sense with only the code in front of you.

## Rules for specific areas

- Chapter-wide settings: a test that changes one (two-step sign-in, chapter or system settings, feature switch rows, setup state, HQ's Google connection) goes in `<feature>.alone.spec.ts` (`.alone.switches-off.spec.ts`) and puts it back, unless no other spec file reads what it changes; a lock alone isn't enough, because a new test that reads the setting won't know to take it.
- No fixed waits: wait for the condition, and to prove something never happens move the page's clock (`page.clock`) or wait for a later signal, then assert; a sleep only slows the suite.
- Don't run another CI job's command (lint, typecheck, the screenshot suite) inside the e2e suite: check that CI runs it instead.
- Advisor email: one `chapter_settings` row for the whole e2e database, so a test that changes it does so inside `asSystemAdmin` and puts it back (`withoutAdvisor` in `acceptance/system-settings.alone.spec.ts`).
- System admin: only a test about signing in goes through `/system/sign-in`; the rest use `asSystemAdmin` (`acceptance/system-page-helpers.ts`), which signs in with a session so its lock is held for less time.
- Who can change permissions: the admin role tests expect the seeded admin to be the only one, so a test that gives anyone else "Change permissions" holds advisory lock `40000078` (the admin role tests' lock) until it has removed it.
- Onboarding: a profile field asked during onboarding adds a step for every new member. A test that turns one on uses `changingFieldsTest` from `acceptance/onboarding-helpers.ts` in an `.alone.spec.ts` file, and a test that walks onboarding uses its `test`, so the two never run at the same time.
- PostHog: it loads only when `VERCEL_ENV=production` and a member is signed in (never decided by page address). Every page carries the content security policy from `server/csp.ts`; a new outside address has to change that test's allowed list. The public surface is in the header of `acceptance/posthog.test.ts`.
- Signed-in shell: the tests use the menu names "Requirements" (route `/tasks`), "Manage requirements" and "Membership", and there is no More tab on phones (the app bar's "Open menu" opens the drawer). Shared helpers are in `acceptance/shell-helpers.ts`.
- Backups: the backup tests (`acceptance/backup-*.test.ts`) need bash, gpg, pg_dump, pg_restore, psql and a Postgres server; they skip locally without them and fail when `CI` is set. **Manual check (can't be automated):** in Cloudflare, open the backup bucket's Settings, then Object lifecycle rules, and confirm a rule deletes objects 30 days after upload. Write what you saw in the pull request.
- Installable app: the tests (`acceptance/installable-app.spec.ts`) find icons through the manifest and the page's `<link>` tags, never by file name. The service worker must be a plain script with no `setInterval`, `setTimeout` or periodic sync, because a browser calling HQ on a timer keeps the database awake, so don't generate it with a library that adds timers. The signed-in manifest test skips without `DATABASE_URL`.
- Google Calendar: the end-to-end tests use the fake Google in `acceptance/fake-google-server.ts` (port 3103, started by playwright.config.ts; the app reaches it through GOOGLE_TEST_URL). Each test makes its own member and its own example.com Google address, using `acceptance/calendar-helpers.ts`, so parallel tests never share state. Vitest tests use `acceptance/fake-google-calendar.ts`.
- Notifications: tests seed through `sendNotification(getDb(), ...)` (`acceptance/notifications-helpers.ts`, `note()`), each test with its own member, and read what the app kept with `readStates()`. A background tab is simulated with `startInBackground(page)` (hidden, no focus) and `showPage(page)`. The page shows no "Banner" or "Pop-up" label, and rows scrolled past stay on it (no row cap).
- Notification emails: one is queued only when the member's choice for that kind has email on, so a test that sends one with `email` uses a kind that starts on (`event-moved`, `event-cancelled`, `task-due`, `dues`), never `spot-opened`, `sign-up-confirmed` or `task-added` (off to start). `unsubscribeToken` is signed with BETTER_AUTH_SECRET, so a Vitest test that makes one sets it. Rows for kinds only some members receive are tested with a member given a role and grant (`grant` in `acceptance/notifications-settings.spec.ts`), never a seeded officer.
- Roster: the member screens' tests (`acceptance/roster*`, `member-names-and-actions.test.ts`) make their own members, account type and officers per test (`roster-helpers.ts`) and never change seeded data. Give "Manage the roster" through a role and grant, as the helpers do. The word "stage" is on no member screen.
- Free time: the tests use `acceptance/free-time-helpers.ts` (a made-up account type or group of new members per test, on top of the calendar helpers). The Free time page is `/free-time`; the audience is `?accountTypes=<ids>&groups=<ids>&positions=<ids>` and the week `?week=<Sunday, yyyy-mm-dd>`. Each heat map cell's accessible name is its text ("Wednesday, February 10, 10:00 AM: 1 of 2 free"); find cells by it, never by position.
- Bounce read-back: the tests (`acceptance/bounce-readback.test.ts`) fake Gmail's mailbox inside the test. The code reads it with `after:<epoch seconds>` in `q` plus `includeSpamTrash=true`, GET only. The public surface to build is listed in the test's header: `server/email/bounces.ts`, `server/actions/members.ts` (`changeMemberEmail`), and `sendEmails` skipping bouncing addresses and scheduling the 30-minute check.
- Google connection: HQ has one pair of Google accounts, so the connection tests (`acceptance/google-connection.alone.spec.ts`) share state: they take a database lock through `acceptance/google-connection-helpers.ts`, one at a time, and leave nothing connected. While one has an account broken, every admin page shows the warning banner, so a test that connects or breaks an account goes in an `.alone.spec.ts` file. The fake Google (`fake-google-server.ts`) also answers HQ's internal OAuth client (`e2e-internal-client`, passed to the app as `GOOGLE_INTERNAL_CLIENT_ID` and `GOOGLE_INTERNAL_CLIENT_SECRET` by `playwright.config.ts`).
- Google sign-in: the tests (`acceptance/google-sign-in*.ts`) use the same fake Google. A connected Google account must use the member's HQ sign-in email, so each test makes its own member with `acceptance/google-sign-in-helpers.ts` and types that email as the Google account on the fake's screen; a Google address with no HQ account must be refused and leave no account or member behind. Google sign-in (Better Auth provider "google") and Google Calendar (provider "google-calendar") are separate connections.
- Upload settings: one set for the whole e2e database. A spec that expects the starting values imports `test` from `acceptance/upload-settings-helpers.ts`, and a test that changes them holds `holdUploadSettings`, puts them back and goes in an `.alone.spec.ts` file.
- System page: the end-to-end tests (`acceptance/system-page*.spec.ts`) use the fake Neon in `acceptance/fake-neon-server.ts` (the port after R2's; the app reaches it through NEON_API_URL, with NEON_API_KEY=e2e-neon-key and NEON_PROJECT_ID=e2e-neon-project). Nothing ever calls Neon for real. The fake's state and the backups table are shared by the whole run, so a test that changes either takes the lock in `acceptance/system-page-helpers.ts` (`shared`), which puts both back at the end. The page reports the Google connection, so these tests also hold the Google connection lock. The system admin test takes the system admin login's lock too. "See the System page" is a row in `system_grants`, never a permission on the Permissions page.
- Spreadsheet import: the tests (`acceptance/people-import*`) use only the file's name and email columns on the server (the browser reads the file and sends nothing else), and prove HQ keeps nothing from the file by searching every table for a spare column's value (`tablesHolding` in `acceptance/people-import-helpers.ts`). Invitations for imported people go out in outbox rows of kind `invite-email-batch`, at most 25 each; a person imported without an email has no outbox row until an email is added.
- Feature switches: both end-to-end servers force every switch (`APP_SWITCHES`), so a real "some people" switch is only tested with Vitest and PGlite (`acceptance/feature-switch-command.test.ts`, `acceptance/testers-group.test.ts`). The "Testing" label and the "waits for a switch" text are checked on the examples page (`/test/components`, `page-title-testing`, `page-title-plain`, `waits-for-switch`) and need a saved screenshot example each. The Feature switches page (`acceptance/feature-switches-page.alone.spec.ts`) shows the stored rows, which are one set for the whole database, so a test that reads or changes them there uses `test` from `acceptance/feature-switches-page-helpers.ts` (it takes a lock and puts the rows back).
- Two-step sign-in: the system admin's two-step settings are one set for the whole database, so the tests that save them (`acceptance/two-step-sign-in.alone.spec.ts`) each take the system admin login's lock (`asSystemAdmin`) and put both settings back to Off, and the kinds as they were, before it ends (`configure` in `acceptance/two-step-sign-in-helpers.ts` returns the way back). The member signs in from a second browser so the system admin stays signed in. A second sign-in in one test uses a backup code, because Better Auth refuses the same authenticator code twice in a 30-second window. Emailed codes are read from the outbox as six digits standing alone in the email's text.
- Chapter settings: the chapter has one Google Workspace domain, name and color, and every spec shares them. A test that needs them to stay put holds `holdChapterSettings(testInfo, "shared")` from `acceptance/chapter-settings-helpers.ts`; one that changes or clears the domain, or saves Settings › Chapter › General, holds it `"exclusive"`, puts them back (`keepGeneralSettings`) and goes in an `.alone.spec.ts` file.
- Setup checklist: the seeded chapter counts as set up (`chapter_settings` rows `setupFinishedAt` and `treasurerPositionId`), so admins have no setup box and Setup checklist is last in the Admin group. A test that unfinishes setup, or that depends on it being finished (menu order, what the seeded executive board lacks), holds `holdSetupState` from `acceptance/setup-checklist-helpers.ts`, because every spec shares that state. One that unfinishes it also goes in an `.alone.spec.ts` file.
- Graduation order: the chapter has one, shared by the whole run, so an end-to-end test that reads or sets it holds the `graduation-order` database lock and puts back what it found (`holdOrder` in `acceptance/graduation.spec.ts`; move it to a helper file if a second spec needs it).
- Event audiences: a test that hides an event makes its own account type and members (`makeAccountType`, `makeMember`) and gives the event a title with a word only it uses (`events-helpers.ts`), so search tests in parallel never see each other's events and nothing seeded changes.
- Dues: the tests (`acceptance/dues*`) make their own account type, members and Treasurer per test (`dues-helpers.ts`) and arrange dues through `setDues`, never the form, except the one test about the form. Amounts are typed as text ("85.00") and kept as whole cents. The term's due date is one value shared by the whole database, so no test asserts a due date it didn't set in the same test.
- Link reading: the tests (`acceptance/link-reading.test.ts`, `link-previews.test.ts`, `link-previews.spec.ts`) read example pages from `acceptance/link-test-pages.ts` (Vitest starts it; `fake-link-server.ts` serves it to the e2e app servers on `LINK_PORT`, reached through `LINK_TEST_ADDRESS`). Any host ending in `.test` goes to it when `APP_TEST_PAGES=1`; every other name is still resolved and checked, and Vitest fakes DNS by mocking `node:dns/promises`. Nothing ever fetches a real site. HQ limits fetches per member (20 in 10 minutes) and caches by address, so each e2e test uses its own member and a `?t=` tag on the address.
- Pasting into the Rich-text editor: a test dispatches a `paste` event with only `text/plain` (holding Shift for a plain-text paste) and, to prove no card appears, pastes a good link afterwards and waits for its card instead of sleeping.
- Member progress: the end-to-end tests (`acceptance/member-progress.spec.ts`) can't pin the clock, so they use amounts that read the same on any day of the term (1h of 100h is always behind, enough credit is always met) and never assert "needed by now". The exact pace rules, with a pinned clock halfway through a term, are in `acceptance/member-progress.test.ts`.
- Member progress, year and all time: the seeded Spring 2026 shares Fall 2026's calendar year, so credit there counts as "this year"; credit for "all time" only goes in a one-day term the test adds in an earlier year and removes afterwards (`withEarlierYearTerm` in `acceptance/member-progress.spec.ts`), because other specs share the seeded terms.
- Shared files: the tests (`acceptance/shared-files*`) use the fake Google for Drive and the file picker (`fake-google-server.ts`, header lists the routes): Drive files are made per test with `driveFile` (`shared-files-helpers.ts`), and the picker's browser scripts are loaded from `GOOGLE_TEST_URL` (`/js/api.js`, `/gsi/client`, mapped by `googleUrl`), taking their settings from the page's localStorage key `fake-google` (`setPicker`). The app reads `drive.google.com` and `docs.google.com` links from the fake Google as it reads `.test` hosts from the fake web. Other sites are fake web pages. Nothing ever reaches Google. Add file lives on Manage shared files (`/files/manage`). A test that needs the chapter's Workspace domain (`example.org`) holds `holdChapterDomain`, because every spec shares it.
- Ledger: the tests (`acceptance/ledger*`) make their own Treasurer (`ledger-helpers.ts`), category and entries per test, dated in 2099 and filtered by those dates, and arrange entries through `addEntry`, never the form, except the one test about the form. Amounts are typed as text and kept as whole cents. The CSV needs "Download CSVs" on top of "Manage the ledger".
- Event files: the tests (`acceptance/event-files.*`) add links by reading the fake web (`link-test-pages.ts`, as link reading does) and uploads by the browser sending to the fake R2, each test with its own organiser and event; a test that needs a link to fail uses `/status/401`, `/status/404`, `/status/500` or `/to-google` on `news.test`, never a real site, and never seeds an upload without confirming it, so the fake R2 and `stored_files` agree.
- Stored files: the stored files, the daily check's files with no record and the backups table are shared by the whole run, so a test seeds files whose key and name hold a tag of its own, finds its rows by searching for the tag, takes them away at the end (`stored-files-helpers.ts`), and takes the System page lock (`shared`) when it counts or clears the shared lists. The current logo is chapter-wide, so its test is `stored-files.alone.spec.ts`.
