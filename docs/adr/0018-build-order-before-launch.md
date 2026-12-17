# How HQ is built from here

- **Status:** Proposed
- **Decided by:** tech lead, with the client's approval of the planning change on 2026-12-17
- **Date:** 2026-12-17

## In plain English

HQ's data is now designed before its features are built. `docs/data-model.md` holds every table, server function, query and page for every ticket left. Milestone 1 builds the foundation from it: the database in one go, and the few shared pieces several features need. After that, each feature ticket is built from top to bottom on that database (its server functions, pages and tests in one pull request) with no database change of its own. A ticket is ready to start only when it carries a Data and API section that matches the doc.

The design isn't frozen. A ticket that finds it wrong fixes the doc and makes a small database change in its own pull request, and the tickets the change touches are updated the same day. Just before launch, the pile of database changes collapses into one starting point. After launch, each new feature's data is designed before its tickets, and its database changes only add.

## Context

- Tickets were built one at a time, each designing its own tables as it went. The same idea (who something is for, a member's display choices, credit from an event) got built several ways: three ways of storing an audience and five ways of working one out, and a new table for each member preference.
- Every pull request with a database change had to wait for the ones ahead of it, take the next migration number and run CI again. With several open at once, that was the slowest part of landing work (#409).
- About 70 feature tickets are left across milestones 1 to 4. Many share tables: closing an event feeds credit, linked events, carpools, notifications and the closing queue.
- Some were built partway and paused (the store, carpools, leaderboards, the weekly email, Find a time). Their tables have to fit the shared design before they land.
- HQ isn't live yet. There's no member data to protect, so the database's history can still be rewritten once.

## Decision

1. **Milestone 1 holds the foundation.** The walking skeleton (sign-in, the shell, one change end to end) is built already. On top of it, milestone 1 under the Foundation epic holds the design review of `docs/data-model.md`, the schema pull request, and an enabler ticket for each shared piece not yet built (one audience resolver, member preferences, one link check, the closing rules), each landed before its first real use.
2. **The schema comes first, in one pull request.** Every remaining table, column, constraint and index, in one migration, with a migration test and integrity tests for its constraints, and no server functions or pages. It splits by area only if it's too big to review, and the parts land back to back.
3. **Feature tickets are vertical slices with no migrations.** One pull request per ticket: its server functions, queries, pages and tests, behind its feature switch, built to its section of the doc. A ticket is ready only with a Data and API section in its issue that matches the doc. A slice that finds a missing column updates the doc and adds a small migration.
4. **The doc stays true.** A pull request that changes a table follows the doc or updates it. Whenever the doc changes, the tickets it touches are checked against it the same day and their Data and API sections updated.
5. **One squash before launch.** The last step of milestone 4, in the launch check, collapses every migration into one baseline generated from the schema. It adds back the SQL the generator doesn't write (functions and triggers), proves the baseline builds the same schema as the old chain, and marks it applied on production and the development database without running it.
6. **After launch, data first and additive.** Each new feature's data is designed in the doc before its tickets are written. Its migrations only add; removing or renaming goes expand, migrate, contract across releases. Migrations are never squashed again.

## Consequences

- Slices in different areas can run side by side, because none adds a migration, so none waits for another's migration number.
- Shared pieces get built once, because the doc names their single home and an enabler builds it before anyone needs it.
- A reviewer checks a slice against its Data and API section, which makes "does this match the plan" a quick check.
- The paused branches keep most of their work: their tables move into the schema pull request, and each slice reuses its branch without its own migration.
- The design can be wrong. A wrong guess costs a small migration in the slice that finds it, plus a doc change, under the same rule.
- Tables exist for a while before anything uses them. They're empty and behind feature switches, so members see nothing.
- Keeping tickets in step with the doc is real work for the tech lead whenever the doc changes.
- The squash has to be done carefully. The generated baseline loses hand-written SQL unless it's added back, which is why the step compares schema dumps before marking anything applied.
- The doc lists product questions for the client. The schema builds the recommended answers; a different answer costs at most one small migration.

## Alternatives considered

- **Build every backend piece first, then all the screens.** Rejected. Splitting by layer means nothing works end to end until the last layer lands, and the layers only meet at the end, where the surprises are. Shape Up gives the team whole, shaped projects ([Hand Over Responsibility](https://basecamp.com/shapeup/3.1-chapter-10)), has them build one small piece end to end first ([Get One Piece Done](https://basecamp.com/shapeup/3.2-chapter-11)), and organises the work into scopes that each run top to bottom ([Map the Scopes](https://basecamp.com/shapeup/3.3-chapter-12)). Mike Cohn's [SPIDR](https://www.mountaingoatsoftware.com/blog/five-simple-but-powerful-ways-to-split-user-stories) splits stories along paths, interfaces, data and rules, never into a layer that does nothing on its own. DORA finds that teams working in [small batches](https://dora.dev/capabilities/working-in-small-batches/) deliver faster and more reliably, and a whole backend before any screen is one very large batch.
- **Keep building one ticket at a time, each designing its own tables.** Rejected. That's how the churn above happened: each ticket saw only itself, so shared pieces were built several times and migrations queued behind each other. Jeff Patton's [story map](https://jpattonassociates.com/the-new-backlog/) lays the whole product out first, so the backbone is seen before any one story, and builds a walking skeleton (the smallest end-to-end system) before filling it in. SAFe calls the code and infrastructure built just ahead of the features that need them the [architectural runway](https://framework.scaledagile.com/architectural-runway). The schema pull request and the enablers are that runway, kept short.
- **Design everything and freeze it.** Rejected. Fowler's [Is Design Dead?](https://martinfowler.com/articles/designDead.html) argues for enough design up front to set the broad shape, then letting the design change as the code teaches you, and his [Yagni](https://martinfowler.com/bliki/Yagni.html) warns against building for features nobody has asked for yet. The doc designs only tickets that exist, and the rule keeps it current.
- **Never squash; keep every migration.** Rejected for before launch, kept for after. Sadalage and Fowler's [Evolutionary Database Design](https://martinfowler.com/articles/evodb.html) has every change as a small migration that runs the same way in CI, test and production, which is what HQ does after launch. Before launch, the dozens of migrations from building describe no real data. Prisma's [Squashing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/squashing-migrations) collapses them into one baseline from an empty schema, marks it applied where it already ran, and warns that hand-written SQL has to be added back. The squash step follows it. After launch, Google's [AIP-180](https://google.aip.dev/180) is the bar for changes: nothing a running client relies on is removed or changed in place, which is why migrations then only add.
