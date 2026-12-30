import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { applyMigrations, TIMESTAMPED } from "../../scripts/migrations.ts";

const migrations = path.join(import.meta.dirname, "../../drizzle");
const THIS = readdirSync(migrations).find((f) =>
  f.endsWith("_positions_over_time.sql"),
)!;

it("disables deleted positions someone has held, with the dates, and leaves the rest deleted", async () => {
  const before = mkdtempSync(path.join(tmpdir(), "hq-migrations-"));
  const client = new PGlite();
  try {
    cpSync(migrations, before, { recursive: true });
    for (const file of readdirSync(before)) {
      if (TIMESTAMPED.test(file) && file >= THIS) {
        rmSync(path.join(before, file));
      }
    }
    await applyMigrations(drizzle({ client }), before);
    await client.exec(`
      insert into terms (name, starts_on, ends_on) values
        ('Past', '2026-01-10', '2026-05-10'),
        ('Running', '2026-08-20', '2026-12-20'),
        ('Coming', '2027-01-10', '2027-05-10');
      insert into members (first_name, last_name) values
        ('Maya', 'Lee'), ('Sam', 'Lee'), ('Noa', 'Lee');
      insert into groups (name) values ('Service');
      insert into positions (group_id, name, deleted_at)
        select g.id, v.name, v.at::timestamptz from groups g, (values
          ('Live', null), ('Never', '2026-10-01T12:00Z'),
          ('Held', '2026-10-01T12:00Z'), ('Handed', '2026-10-01T12:00Z')
        ) v(name, at) where g.name = 'Service';
      insert into position_holders (position_id, member_id, term_id, held_from)
        select p.id, m.id, t.id, v.since::date from (values
          ('Live', 'Maya', 'Running', null),
          ('Held', 'Maya', 'Past', null),
          ('Held', 'Maya', 'Running', '2026-08-20'),
          ('Held', 'Noa', 'Coming', '2026-09-10'),
          ('Handed', 'Maya', 'Running', '2026-08-20'),
          ('Handed', 'Sam', 'Coming', '2026-09-10')
        ) v(position, member, term, since)
        join positions p on p.name = v.position
        join members m on m.first_name = v.member
        join terms t on t.name = v.term;
      insert into tasks (title, term_id, due_on, how)
        select 'Hand over', id, ends_on, 'transition' from terms where name = 'Running';
      insert into position_transitions (position_id, from_term_id, to_term_id, task_id, completed_at)
        select p.id, f.id, t.id, k.id, '2026-09-20T12:00Z'
        from positions p, terms f, terms t, tasks k
        where p.name = 'Handed' and f.name = 'Running' and t.name = 'Coming';
    `);

    await applyMigrations(drizzle({ client }), migrations);

    const rows = async (query: string) => (await client.query(query)).rows;
    expect(
      await rows(`select name, disabled_at = deleted_at as disabled
        from positions order by name`),
    ).toEqual([
      { name: "Handed", disabled: true },
      { name: "Held", disabled: true },
      { name: "Live", disabled: null },
      { name: "Never", disabled: null },
    ]);
    // Nothing is left that would count again once it's enabled.
    expect(
      await rows(`select p.name, m.first_name as who, t.name as term
        from position_holders h join positions p on p.id = h.position_id
        join members m on m.id = h.member_id join terms t on t.id = h.term_id
        order by p.name, t.name`),
    ).toEqual([
      { name: "Held", who: "Maya", term: "Past" },
      { name: "Live", who: "Maya", term: "Running" },
    ]);
    expect(
      await rows(`select p.name, m.first_name as who, t.name as term,
          e.held_from::text as since, e.ended_on::text as until, e.position_disabled as disabled
        from ended_position_holdings e join positions p on p.id = e.position_id
        join members m on m.id = e.member_id join terms t on t.id = e.term_id
        order by p.name, m.first_name`),
    ).toEqual([
      {
        name: "Handed",
        who: "Maya",
        term: "Running",
        since: "2026-08-20",
        until: "2026-09-20",
        disabled: true,
      },
      {
        name: "Handed",
        who: "Sam",
        term: "Running",
        since: "2026-09-20",
        until: "2026-10-01",
        disabled: true,
      },
      {
        name: "Held",
        who: "Maya",
        term: "Running",
        since: "2026-08-20",
        until: "2026-10-01",
        disabled: true,
      },
    ]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, 60_000);
