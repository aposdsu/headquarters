# Migrations from parallel pull requests

- **Status:** Proposed
- **Decided by:** tech lead, for #409 (Let migrations from parallel PRs land together)
- **Date:** 2026-12-21

## In plain English

Database changes no longer wait in line. Each change gets a name stamped with the moment it was made, the database applies every change it hasn't run yet, and a check in CI stops two changes that touch the same table column (or the same table) from landing together. Pull requests that change the database go through the merge queue together like any other pull request, instead of one at a time with a renumber between each.

Production and the development database keep every change they've already run; nothing is applied twice and nothing is skipped.

## Context

- Drizzle names migrations `0000_name.sql`, `0001_…`, and lists them in `drizzle/meta/_journal.json`. Each migration also has a snapshot of the whole schema, `drizzle/meta/NNNN_snapshot.json`, pointing at the one before it (`prevId`). `drizzle-kit generate` diffs `server/db/schema.ts` against the newest snapshot.
- drizzle-orm's migrator (0.45) records each migration in `drizzle.__drizzle_migrations` as `(hash, created_at)`, where `created_at` is the journal entry's `when`. It reads only the newest row and applies every migration whose `when` is later. A migration dated before the newest one a database ran is skipped for good.
- So two pull requests from the same `main` that each add a migration clash three ways: both take the same number, both append to the same lines of `_journal.json` (a git conflict), and both snapshots point at the same parent, which `drizzle-kit generate` refuses ("collision") and which would make the next diff miss one of them. Today `scripts/check-migrations.ts` forces the second one to merge the first, renumber and run CI again, and the merge queue refuses a stacked pull request queued with its base, so they land one 16-minute queue run at a time.
- Production and the development database have run every numbered migration (`0000` onwards) with this migrator. Their rows' `created_at` values are those journal `when`s.
- New dependencies need the client's approval. drizzle-kit 1.0 (still beta) has timestamped folders and snapshots with several parents, which is the same idea, but it's an upgrade of two packages in beta.

## Decision

### Names

New migrations are named `YYYYMMDDHHMMSS_name.sql`, the UTC moment `pnpm db:generate` ran (drizzle-kit's own `timestamp` prefix), with their snapshot at `drizzle/meta/YYYYMMDDHHMMSS_snapshot.json`. Two branches can only clash if they generate in the same second; the check fails that, and regenerating one fixes it.

The numbered migrations keep their names. `drizzle/meta/_journal.json` lists only them, ends at `0068` and never changes again (the check holds that last name), so parallel pull requests never edit the same file in `drizzle/`.

### Applying: "not yet run", not "dated after the last one"

`pnpm db:migrate` (and the test databases) use our own runner, `scripts/migrations.ts`, instead of drizzle-orm's migrator. It:

1. Lists the migrations in file order: the journal's numbered ones first, then the timestamped files by name.
2. Gives each one an id in the same column drizzle-orm uses: the journal's `when` for the old ones (exactly what production already recorded), and the name's moment in milliseconds for new ones.
3. In one transaction, holding a Postgres advisory lock so two builds can't migrate the same database at once, reads every recorded id and applies, in file order, each migration whose id isn't recorded, then records it as `(hash, created_at)` like drizzle-orm does.

A database that ran every numbered migration with drizzle-orm's migrator therefore has all their ids and applies none of them again; one that's missing a migration dated before its newest gets it. The table, its columns and the hash are unchanged, so going back to drizzle-orm's migrator would still work for a database that ran every migration.

### Snapshots and the next generate

Each new snapshot records `prevIds`: every snapshot that had no successor when it was generated. The schema the migrations produce is the newest numbered snapshot plus each new snapshot's own change (its difference from the schema it was generated on), applied in file order.

`pnpm db:generate` (`scripts/generate-migration.ts`) builds that schema, hands it to `drizzle-kit generate` in a temporary folder as the only previous snapshot, and copies the new migration and snapshot (with its `prevIds`) into `drizzle/`. So after two parallel migrations merge, the next generate diffs against both, and drizzle-kit never sees two snapshots with one parent.

### Catching clashes

`pnpm db:check` fails, naming both files, when two migrations that didn't know about each other (neither is in the other's `prevIds` history) change the same part of the schema: the same table, column, index, constraint or other entry, one removes something the other changes, or one drops a column or table the other relies on through a foreign key, index, key or check. CI runs it on the merged result in the merge queue, so the clash is caught before `main`. It also fails a changed journal, a migration of `main`'s that the branch edited, renamed or deleted (a database that ran it would never see the edit, and would run a renamed one again), a `.sql` file that's neither in the journal nor timestamped, a migration without its snapshot, two migrations with one moment, and a snapshot that points at one that isn't there.

Dropping an enum that the other migration uses isn't checked, because the schema never uses Postgres enums. Changes the snapshots can't see, such as two data backfills of the same rows, aren't caught; they're as rare as they were with numbers and show up in review.

## Consequences

- Migration pull requests aren't stacked or renumbered and land in the same queue run. The agency's landing script lined them up one at a time because `agency.json` had a `migrations` section; that section is gone. `server/db/schema.ts` is still one file: two pull requests that change the same lines of it conflict in git as any file does.
- Open pull requests that add a numbered migration regenerate them once with `pnpm db:generate` after this lands; the check tells them to.
- The development database runs every preview's migrations. Previously a preview of a migration dated before one already run was skipped silently. Now it's applied, so a preview of a closed or regenerated pull request can still leave it out of step ("already exists"); the fix is unchanged: run the preview workflow with "Wipe the preview database first".
- `drizzle-kit generate` run directly would add a journal entry and diff against the wrong snapshot; the check fails a changed journal. Always use `pnpm db:generate`.
- When drizzle-kit 1.0 is stable, moving to its own format replaces our runner and generate wrapper; the ids stay the same idea.

## Alternatives considered

- **Keep numbers, renumber in the queue or with a bot.** Still edits the journal and the snapshot chain in every pull request, so parallel pull requests conflict in git and the merge queue still can't take them together. Rejected.
- **drizzle-kit's timestamp prefix alone, with drizzle-orm's migrator.** The journal still conflicts, `generate` refuses the forked snapshots, and the migrator still skips any migration dated before the newest one a database ran, which is exactly what parallel landing produces. Rejected.
- **Upgrade to drizzle-kit and drizzle-orm 1.0 (beta).** Built for this, but two beta packages for production data need the client's approval and bring their own migration of every existing snapshot. Revisit when it's stable.
- **Another migration tool (dbmate, graphile-migrate, Atlas).** A new dependency and a second schema workflow beside Drizzle's. Rejected.
- **Diff against a database instead of snapshots** (apply every migration to a scratch database and introspect it). Exact, but `db:generate` would need a running Postgres each time. Rejected.
- **Key applied migrations by their hash.** Any change to a file's bytes (line endings, a formatter) would make it look new and apply it again. The `created_at` id is what production already recorded and doesn't depend on the file's bytes. Rejected.

## Sources

- drizzle-orm 0.45.4, `pg-core/dialect.js` `migrate()`: reads only the newest row (`order by created_at desc limit 1`) and applies migrations whose `when` is later.
- drizzle-kit 0.31.11, `prepareMigrationFolder` (refuses snapshots that share a `prevId`), `preparePrevSnapshot` (diffs against the last snapshot by name) and `prepareMigrationMetadata` (the `timestamp` prefix: UTC `YYYYMMDDHHMMSS`).
