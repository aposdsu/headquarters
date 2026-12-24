# Review rules

The reviewer checks correctness against the ticket, the brief or spec, the decision records and `docs/engineering-principles.md`. It does not review style; linters do that.

## Fail the review (blocking)

- The change doesn't do what the ticket's acceptance criteria say, or does more than the ticket.
- An acceptance test in `tests/acceptance/` was changed or deleted by anyone other than the test author, or changed after it was first written with no reason in the PR.
- Code, tests, workflows or scripts that mention a ticket number, a docs path (`docs/...`, a decision record) or a `DESIGN.md` section. The repo has to make sense without the tracker or the docs folder: a comment states the reason itself, and an error or script message says what's wrong and how to fix it.
- A decision record is contradicted without a new decision record.
- Security: missing auth or permission check, unvalidated input reaching a query or the page, a secret in code, personal data in logs.
- Data integrity: a write that can leave things half-done, a missing constraint, a side effect (email, calendar, payment) that can be lost or sent twice.
- A UI that breaks a frontend default in `agency:system-design` with no decision record: a view or form missing its loading, empty or error state, a browser request with no timeout, a form that can double-submit or loses input on failure, content or forms that silently fail without JavaScript, or an accessibility scan failure.
- A test that hasn't been shown to work: a new or changed one with no failing line in the PR (before the fix, or with it taken out), or one that would still pass with the behaviour it names removed.
- A new stand-in for an outside service that already has a mock or a fake server, or a test that mocks the behavior it's about.
- `waitForTimeout`, `networkidle` or a hand-written sleep in a new test.
- Something only the client can approve, with neither their answer in **Decisions needed** nor the label `needs-client` on the PR: spending money, a new dependency, a change to what the product does, changing or deleting live people's data, or loosening a protection or the agents' own permissions.
- The PR description is wrong about what the PR does, or a new engineer couldn't follow it: a summary that doesn't open with what the PR does and why, files named without saying what changed in them, or a test plan that can't be repeated step by step.

## Comment, don't block

- Simpler ways to do the same thing.
- AI slop that `agency:deslop` should have caught: needless comments, defensive checks for things that can't happen, casts to silence types.
- Missing tests for edge cases the ticket implies.
- A PR description that only lags the latest commits. The engineer refreshes it before asking for review.

## Don't comment on

- Formatting, naming taste, or anything a linter enforces.
- Hypothetical problems with no realistic path to happening.

Report every blocking problem in the first round, and at most the 5 most important others, most severe first.

## When the review passes

QA runs against a local production build, so most PRs need no preview. Add the `preview` label (`gh pr edit <n> --add-label preview`) only when a check needs the deployed app: something that behaves differently on Vercel, such as environment variables, scheduled jobs, the proxy or real sign-in redirects. Each preview spends one of the account's 100 deploys a day (`docs/agents/platform.md`, "Branches and Vercel deployments").
