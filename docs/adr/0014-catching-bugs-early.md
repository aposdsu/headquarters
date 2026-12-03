# Catching bugs early

- **Status:** Proposed
- **Decided by:** tech lead, after the client's answer to question 7 in the Decisions needed issue
- **Date:** 2026-12-03

## In plain English

Everything is due January 1 and there is no test phase at the end, so bugs are caught on every change instead. Every pull request runs every test written so far, not only its own, so a change that breaks something already built can't merge. Screens are checked at phone size, in light and dark mode, for accessibility and against the design. Each feature is tried by officers, with its switch on just for them, before anyone else sees it. A bug in a feature that's switched on is fixed before new work starts.

## Context

- The client chose one date for all of Launch (question 7) and asked for as many bugs, UI problems and UX problems as possible to be found early: while building, in code review, in QA and through regression tests.
- Launch is about four weeks of work for a Large app. With one date, the features built last get the least time with testers.
- The agency already has the test author write acceptance tests before the code, an independent reviewer and a QA run on every pull request.
- CI today runs install, lint, type check, unit tests and build. The `test` and `e2e` commands in `agency.json` are still empty, and the end-to-end tests aren't in CI yet. Both are filled in when the project is set up, right after the plan review merges.
- CI tests use a throwaway Postgres in the GitHub runner (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`), so running every test on every pull request costs no database hours. GitHub Actions is free on a public repo.

## Decision

### Automatic checks on every pull request

These run in CI and a pull request can't merge until they pass.

1. Lint, type check, unit and integration tests (Vitest, with PGlite for the database), and the build.
2. **The whole end-to-end suite**, every acceptance test written so far. This is the regression suite: it grows with each ticket, and each pull request reruns all of it. It runs at phone width and at desktop width.
3. **Accessibility checks** with axe on every page the tests visit, to WCAG 2.2 AA.
4. **Switches on and off.** The suite runs with every feature switch on, so features still being built are tested too. A short set runs with switches off and checks that a switched-off feature really is hidden: no link to it, and its pages answer "not found".
5. **Screenshot comparisons** of the main screens at phone width, in light and dark mode, using Playwright's built-in comparison. They catch layouts that break without any test failing. They run only in CI, on Linux, so fonts match between runs. A screenshot is updated only on purpose, and the reviewer looks at every changed one.

The suite is split across parallel CI jobs once it takes more than about 10 minutes.

### Checks by people on every pull request

- **Independent review** against the ticket, the brief, the decision records and `REVIEW.md`.
- **QA** runs the acceptance tests against the pull request's preview deployment, takes before and after screenshots, and writes "Confirm ..." steps anyone can follow.
- **Design check** for any pull request that adds or changes a screen: the designer checks it against `DESIGN.md`, including the phone layout, the loading, empty and error states, and the wording.
- **Every bug fix starts with a test that fails**, then passes (`docs/engineering-principles.md`). That test joins the regression suite, so the same bug can't come back unnoticed.

### Testers try each feature first

1. A merged feature reaches the live site switched off for everyone.
2. It's switched on for the officers testing it, and they try it on their own phones with real data, using the pull request's "Confirm ..." steps as their list.
3. They report problems with the "Report a bug" button, which files a GitHub issue.
4. When they find nothing more and the client agrees, it's switched on for everyone (`docs/adr/0013-feature-switches.md`).

### Bugs come before new work

- Every bug report is labelled `bug`. The tech lead adds the feature it belongs to and how bad it is.
- A bug in a feature that's switched on for anyone is fixed before new feature work. A bug that stops testers using a feature is fixed the same day if possible.
- In the last days of December, before members are invited, the full suite runs with every switch set the way it will be on January 1, and the officers spend one session trying to break HQ on their own phones.

### After launch

- Errors from the browser and the server reach PostHog, each linked to the recording of that visit, and the tech lead is alerted to new and returning ones (`docs/adr/0015-recording-how-members-use-hq.md`).
- The "Report a bug" button stays on every page.
- PostHog shows how members actually use HQ: clicks, heat maps and recordings of visits with details hidden (`docs/adr/0015-recording-how-members-use-hq.md`). The tech lead watches recordings tied to bug reports, to newly switched-on features and to visits with errors.

## Consequences

- Each ticket takes a little longer, because its tests, screenshots and checks are part of the ticket. That is the cost of finding bugs before members do.
- CI gets slower as the suite grows. Splitting it across parallel jobs keeps it to about 10 minutes, at no cost on a public repo.
- No new packages. Playwright's screenshot comparison and axe are already approved in `docs/adr/0002-stack.md`.
- During the project setup, the `test` and `e2e` commands in `agency.json` are filled in and CI is extended to run the end-to-end suite.
- When the design changes on purpose, the affected screenshots are updated in the same pull request.
- Officers spend some time testing in December. The client decides who the testers are.

## Sources

- [Playwright screenshot comparisons](https://playwright.dev/docs/test-snapshots)
- [Playwright accessibility testing with axe](https://playwright.dev/docs/accessibility-testing)
- [Playwright sharding](https://playwright.dev/docs/test-sharding)
