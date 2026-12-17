# Build order before launch

- **Status:** Proposed
- **Decided by:** tech lead, with the client's decision of 2026-12-17 to design the backend first
- **Date:** 2026-12-17

## In plain English

The rest of HQ is designed on paper first: every table, server function, read query and page for every ticket left, in `docs/data-model.md`. Then the database is built in one go, in a few pull requests, with nothing that uses it yet. Then each ticket is built from top to bottom on that database: its server functions, its pages and its tests in one pull request, with no database change of its own. Just before launch, the pile of database changes collapses into one starting point, so production starts clean.

The design is detailed but not frozen. A ticket that finds the design wrong fixes the doc and makes a small database change in its own pull request.

## Context

- Tickets were built one at a time, each designing its own tables as it went. The same idea (who something is for, a member's display choices, credit from an event) got built several ways: three ways of storing an audience and five ways of working one out, and a new table for each member preference.
- Every pull request with a database change had to wait for the ones ahead of it, take the next migration number and run CI again. With several open at once, that was the slowest part of landing work (#409).
- About 70 feature tickets are left across milestones 1 to 4. Many share tables: closing an event feeds credit, linked events, carpools, notifications and the closing queue.
- HQ isn't live yet. There's no member data to protect, so the database's history can still be rewritten once.

## Decision

1. **Design everything up front, just enough.** `docs/data-model.md` holds every remaining ticket's tables and columns, server functions (input, permission, what each writes), read queries and routes. It names each shared piece once. It stops at what a builder needs and leaves the code to the ticket. A pull request that changes a table follows the doc or updates it in the same pull request.
2. **Build the schema first.** Every remaining table, column, constraint and index goes in before any slice, in four pull requests split by area, each with one migration, a migration test and integrity tests for its constraints. They hold no server functions and no pages.
3. **Then build each ticket as a vertical slice.** One pull request per ticket: its server functions, reads, pages and tests, built to the doc, behind its feature switch. It adds no migration. A slice that finds a missing column updates the doc and adds a small migration.
4. **Squash once before launch.** A launch-check step collapses every migration into one baseline generated from the schema, adds back the SQL the generator doesn't write (functions and triggers), proves the baseline builds the same schema as the old chain, and marks it applied on production and the development database without running it. After launch, migrations are small and never squashed again.

## Consequences

- Slices in different areas can run side by side: none adds a migration, so none waits for another's migration number.
- Shared pieces get built once, because the design names their single home before anyone builds them.
- A reviewer checks a slice against its section of the doc, which makes "does this match the plan" a quick check.
- The design can be wrong. The cost of a wrong guess is a small migration in the slice that finds it, plus a doc change, under the same rule.
- Tables exist for a while before anything uses them. They're empty and behind feature switches, so members see nothing.
- The squash has to be done carefully: the generated baseline loses hand-written SQL unless it's added back, which is why the step compares schema dumps before marking anything applied.
- The doc lists product questions for the client. The schema builds the recommended answers; a different answer costs at most one small migration.

## Alternatives considered

- **Build every server function first, then all the pages.** Rejected. Splitting the work by layer means nothing works end to end until the last layer lands, and the layers only meet at the end, where the surprises are. Shape Up warns against exactly this: build one integrated piece first, and organise work into scopes that each run from top to bottom ([Get One Piece Done](https://basecamp.com/shapeup/3.2-chapter-11), [Map the Scopes](https://basecamp.com/shapeup/3.3-chapter-12)).
- **Keep building one full-stack ticket at a time, each designing its own tables.** Rejected. That's how the churn above happened: each ticket saw only itself, so shared pieces were built several times and migrations queued behind each other.
- **Design everything and freeze it.** Rejected. Fowler's [Is Design Dead?](https://martinfowler.com/articles/designDead.html) argues for enough design up front to set the broad shape, then letting the design change as the code teaches you. The doc is that broad shape, and the rule keeps it current.
- **Never squash; keep every migration.** Rejected for before launch, kept for after. Sadalage and Fowler's [Evolutionary Database Design](https://martinfowler.com/articles/evodb.html) has every change as a small migration that runs the same way in CI, test and production, which is what HQ does after launch. Before launch, the dozens of migrations from building describe no real data. Prisma's [Squashing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/squashing-migrations) describes collapsing them into one baseline from an empty schema and marking it applied where it already ran, and warns that hand-written SQL has to be added back. The squash step follows it.
