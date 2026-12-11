# Tests

- `unit/`, `integration/`: Vitest (`pnpm test`). Integration tests use PGlite (`support/db.ts`).
- `acceptance/`: written by the test author before each ticket's code. `*.test.ts` run with Vitest, `*.spec.ts` with Playwright (`pnpm e2e`) at phone and desktop width.
- `screenshots/`: component screenshot tests, below.

## Component screenshots

Each component example on the test-only page `/test/components` (`app/test/components/page.tsx`) has a saved picture at phone width (390px) in light and in dark mode. CI compares every example with its pictures and fails when one looks different, with the difference in the `playwright-traces` artifact (`*-diff.png`).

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

On Linux `pnpm screenshots:update` runs Playwright with `--update-snapshots`. On Windows and macOS `scripts/on-linux.ts` runs the same command inside Playwright's Linux image, so Docker must be running. It rewrites only the pictures that changed.

## Rules from later tickets

- #35: PostHog loads only when `VERCEL_ENV=production` and a member is signed in (never decided by page address). Every page carries the content security policy from `server/csp.ts`; a new outside address needs its ticket to change that test's allowed list. The public surface is in the header of `acceptance/35-posthog.test.ts`.
- #37: The signed-in shell's tests use the 2026-12-09 names (docs/brief.md change log): "Requirements" (route `/tasks`), "Manage requirements", "Membership", and no More tab on phones (the app bar's "Open menu" opens the drawer). Shared helpers are in `acceptance/37-shell-helpers.ts`.
- #58: backup tests (`acceptance/58-*.test.ts`) need bash, gpg, pg_dump, pg_restore, psql and a Postgres server; they skip locally without them and fail when `CI` is set. **Manual check, criterion 2 (can't be automated):** in Cloudflare, open the backup bucket's Settings, then Object lifecycle rules, and confirm a rule deletes objects 30 days after upload. Write what you saw on the ticket.
- #52: the installable-app tests (`acceptance/52-installable-app.spec.ts`) find icons through the manifest and the page's `<link>` tags, never by file name. The service worker must be a plain script with no `setInterval`, `setTimeout` or periodic sync (ADR 0004), so don't generate it with a library that adds timers. The signed-in manifest test skips without `DATABASE_URL`.
- #113: Google calendar end-to-end tests use the fake Google in `acceptance/113-fake-google-server.ts` (port 3103, started by playwright.config.ts; the app reaches it through GOOGLE_TEST_URL). Each test makes its own member and its own example.com Google address, using `acceptance/113-helpers.ts`, so parallel tests never share state. Vitest tests use `acceptance/113-fake-google-calendar.ts`.
