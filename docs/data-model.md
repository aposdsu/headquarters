# HQ's data model

Every table HQ has, what each one is for, the server functions that change them, and the plan for building the rest: the schema pull request, the enabler tickets, and every remaining ticket's Data and API section (its tables, server functions, queries and routes). Written 2026-12-17 against `main` at `7405e07e` (78 tables in `server/db/schema.ts`), plus the tables in open pull requests, marked **landing**.

Words follow `GLOSSARY.md`. Decisions behind the model are in `docs/adr/`, mainly 0003 (one copy of HQ per chapter), 0004 (the database's free hours), 0005 (background jobs), 0010 (permissions), 0011 (actions), 0013 (feature switches), 0017 (requirements last across terms) and 0018 (how HQ is built from here).

## The rule

**A pull request that adds or changes a table, a column or a constraint follows this doc, or updates this doc in the same pull request.** That means: it uses the shared pieces below instead of building its own, puts its table in the area that owns it, and, if the ticket needs something this doc doesn't plan for, changes the plan here so the next ticket sees it. The reviewer checks the schema diff against this file. A change to an area's actions (a new action, a renamed one) updates that area's action list too.

## Contents

Each area is its own file in [`docs/data-model/`](data-model/), so two pull requests for features in different areas don't edit the same lines. A change goes in the file for its area; a new area gets a new file and a line here.

1. [Conventions every table follows](data-model/conventions.md)
2. [Shared pieces: build each once](data-model/shared-pieces.md)
    - [How actions are written](data-model/how-actions-are-written.md)
3. [Members and access](data-model/members-and-access.md) (28 tables)
4. [Requirements, credit and tasks](data-model/requirements-credit-and-tasks.md) (9)
5. [Events](data-model/events.md) (8)
6. [Calendar](data-model/calendar.md) (7)
7. [Money](data-model/money.md) (7)
8. [Files](data-model/files.md) (4)
9. [Notifications and email](data-model/notifications-and-email.md) (6)
10. [System](data-model/system.md) (9)
11. [Landing: tables in open pull requests](data-model/landing.md)
12. [Conflicts and engineering calls](data-model/conflicts-and-engineering-calls.md)
13. [Build plan](data-model/build-plan.md): the schema pull request, enabler tickets, slices, the squash, questions for the client, and every remaining ticket's Data and API section
    - [Data and API: milestone 1](data-model/data-and-api-milestone-1.md)
    - [Data and API: milestone 2](data-model/data-and-api-milestone-2.md)
    - [Data and API: milestone 3](data-model/data-and-api-milestone-3.md)
    - [Data and API: milestone 4](data-model/data-and-api-milestone-4.md)
    - [Data and API: after launch](data-model/data-and-api-after-launch.md)
