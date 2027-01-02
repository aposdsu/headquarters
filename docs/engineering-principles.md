# Engineering principles

Stack-neutral rules every role follows. Stack packs add language and framework rules on top. When a principle and a ticket disagree, stop and ask the tech lead.

## Done means verified

- Run the project's checks (`agency.json` commands) and show the output before saying anything works.
- A bug fix starts with a test that fails, then passes.

## Scope

- Do what the ticket says. Anything else you notice goes in a comment or a new issue, not into this PR.
- Effort matches the problem. Weigh a fix for a rare failure against what it costs, and prefer the smallest change that works.
- One ticket, one branch, one PR.

## Code

- Names come from `GLOSSARY.md`. One word per concept across code, UI and docs.
- Errors: never swallow them. Catch only where you can handle or add context, then rethrow or report.
- No defensive checks for states the types or database already rule out.
- Comments explain why, never what. Delete comments that restate the code.
- Code stands on its own, because tickets and the docs folder may not stay with it. Code, tests, workflows and scripts never mention a ticket number, a docs path (`docs/...`, a decision record) or a `DESIGN.md` section. A comment states the reason itself. An error or script message says what's wrong and how to fix it, instead of pointing to a page. The ticket is linked only from commit messages and the PR.
- Prefer deleting code to adding abstractions. Add an abstraction on the third use, not the first.

## Data

- Database constraints over app-level checks: unique, foreign key, not null.
- A change that touches several records happens in one transaction.
- Side effects outside the system (email, calendar, payments, webhooks) are queued in the same transaction as the write, sent with retries and backoff, and protected against double sending.
- Store times in UTC, show them in the user's time zone.
- A member's name, on a screen or in an email, comes from `server/members/name.ts` (`memberName`, `loadMemberNames`, `memberNameSql` for sorting and searching), never from the `members` columns: it puts the preferred first name in place of the first name, and keeps the full first name, which only the member and officers who manage the roster see, out of everything else.
- No data is kept unless something uses it on purpose: a record, a draft, an upload or a copy that nothing needs is deleted with whatever it belonged to, and what the app never gets the chance to delete, the daily clean-up does. A draft is kept on purpose; so is a file attached to one.
- Migrations are expand-then-contract: the old code must still run against the new schema.

## External services

- Every call has a timeout and a plan for when the service is slow, down or rate-limited.
- Ask for the narrowest permission or scope that works. A new scope is a decision record and a client decision.
- "HQ" is a working name, not the product's final name. Names that outlive a rename stay generic: services, projects, buckets, databases, workers, accounts, environment variables, cookies, packages and code identifiers use `app` (for example `aposdsu-app`, `app-messages`, `APP_`), never `hq`. Words people read on screen come from the app's name setting.

## Security

- Every endpoint and server action checks who is asking and whether they may.
- Validate input at the boundary. Encode output.
- Secrets live in the environment, never in code, logs, tests or PRs.
- No personal data in logs.

## Tests

- Unit tests for logic, integration tests for anything touching the database or a service, end-to-end tests for each acceptance criterion.
- Each kind of test lives where it's easiest to keep right: unit tests, component behaviour tests included, next to the code they test (`month-view.tsx` and `month-view.test.tsx`), so they move, split and are deleted with it; integration tests in `tests/integration/`, browser tests in `tests/acceptance/` and component screenshot tests in `tests/screenshots/`, each in subfolders by area. Snapshot tests (`toMatchSnapshot`) aren't used. `tests/README.md` has the details.
- Don't mock what you own. Mock only the edges you don't control.
- A test that passes by luck (timing, order, shared state) is a broken test.
- A test that changes state other tests read (a chapter-wide setting, a feature switch) uses data no other test file reads, or runs apart, one at a time, after the rest: a lock only protects the tests that remember to take it.
- CI pulls service images from `mirror.gcr.io`, not Docker Hub, which rate-limits and refuses anonymous pulls.

## Dependencies

- Prefer the platform and what's already installed. A new dependency needs a reason, a license check, and the client's approval.

## Docs

- A behavior change updates the docs in the same PR.
- A decision with a lasting consequence gets a decision record in `docs/adr/`.

## Failure in the UI

How these look is in `DESIGN.md` (Components › Loading, Error states). How they're built:
- **Every request a person waits on stops after 15 seconds** and shows the failed state with "Try again". Page data and form actions both.
- **Repeatable actions carry an idempotency key**: signing up, accepting a spot, paying, recording a payment, posting, creating anything. A retry after a timeout or a double submit with the same key returns the first result instead of acting twice. When something was changed before the retry, the result says the first is what was kept, so nobody is told a lost change was saved. The submit button is disabled while sending, and so is Enter.
- **Errors are caught where the UI can carry on**: an error boundary around each home block and box that loads its own data, one per route segment (`error.tsx`), and one for the whole app (`global-error.tsx`). Each shows `DESIGN.md`'s "Something went wrong" state, reports to error tracking (`docs/adr/0015-recording-how-members-use-hq.md`), and never shows the error's message or stack.
- **A form never loses its input to a sign-out.** When a save fails because the session ended, the form's values (never passwords) go into `sessionStorage` for that tab, keyed by the page, and are restored after signing in, then cleared once saved or discarded.
- **Motion animates `transform` and `opacity` only**, plus `height` for something on the page opening or closing, and turns off under `prefers-reduced-motion` (`DESIGN.md` › Components › Motion).

## Operations

- Structured logs for anything you'd need to debug in production.
- An error that a user can hit should reach error tracking.
- Every release has a written way to undo it.
