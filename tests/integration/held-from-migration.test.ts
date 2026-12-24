import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { applyMigrations, TIMESTAMPED } from "../../scripts/migrations.ts";

const migrations = path.join(import.meta.dirname, "../../drizzle");
const THIS = "20261224073046_position_history_and_class.sql";

it("gives a first day to whoever was already named for a term that hasn't begun, and nobody else", async () => {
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
        ('Running', current_date - 30, current_date + 30),
        ('Coming', current_date + 60, current_date + 150);
      insert into members (first_name, last_name) values ('Maya', 'Lee');
      insert into groups (name) values ('Service');
      insert into positions (group_id, name) select id, 'Chair' from groups where name = 'Service';
      insert into position_holders (position_id, member_id, term_id)
        select p.id, m.id, t.id from positions p, members m, terms t
        where p.name = 'Chair' and m.first_name = 'Maya' and t.name in ('Running', 'Coming');
    `);

    await applyMigrations(drizzle({ client }), migrations);

    const { rows } = await client.query(`
      select t.name, h.held_from = current_date as today
      from position_holders h join terms t on t.id = h.term_id order by t.name`);
    expect(rows).toEqual([
      { name: "Coming", today: true },
      { name: "Running", today: null },
    ]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, 60_000);
