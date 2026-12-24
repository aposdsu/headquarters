// What the migration that gives system admins their own tables does to a
// database that already has members, and to an old system admin login.
// It's found by what its SQL does (it creates system_admins), never by its name.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { applyMigrations, TIMESTAMPED } from "../../scripts/migrations.ts";

const migrations = path.join(import.meta.dirname, "../../drizzle");

function theMigration() {
  const found = readdirSync(migrations).filter(
    (f) =>
      TIMESTAMPED.test(f) &&
      /create table "?system_admins"?/i.test(
        readFileSync(path.join(migrations, f), "utf8"),
      ),
  );
  expect(found, "one migration creates the system_admins table").toHaveLength(
    1,
  );
  return found[0]!;
}

const MEMBER_TABLES = ["user", "account", "session", "two_factor"];

/** Every row of a member table, without the column the migration drops, in a fixed order. */
const snapshot = async (client: PGlite) => {
  const out: Record<string, unknown[]> = {};
  for (const table of MEMBER_TABLES) {
    const { rows } = await client.query(
      `select to_jsonb(t) - 'is_system_admin' as row from "${table}" t
       where ${table === "user" ? "t.id like 'member-%'" : "t.user_id like 'member-%'"}
       order by t.id`,
    );
    out[table] = rows.map((r) => (r as { row: unknown }).row);
  }
  return out;
};

it("Confirm a database with members keeps every member's user, account, session and two-step rows as they were, and the old system admin login moves to the new tables with its password and two-step sign-in", async () => {
  const THIS = theMigration();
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
      insert into "user" (id, name, email, email_verified, two_factor_enabled, is_system_admin, created_at, updated_at) values
        ('member-1', 'Maya Lee', 'maya@example.test', true, true, false, now(), now()),
        ('member-2', 'Sam Park', 'sam@example.test', true, false, false, now(), now()),
        ('old-admin', 'System admin', 'admin@example.test', true, true, true, now(), now());
      insert into "account" (id, account_id, provider_id, user_id, password, created_at, updated_at) values
        ('acc-1', 'member-1', 'credential', 'member-1', 'hash-maya', now(), now()),
        ('acc-2', 'member-2', 'credential', 'member-2', 'hash-sam', now(), now()),
        ('acc-3', 'old-admin', 'credential', 'old-admin', 'hash-admin', now(), now());
      insert into "session" (id, expires_at, token, created_at, updated_at, user_id) values
        ('s-1', now() + interval '1 day', 'tok-1', now(), now(), 'member-1'),
        ('s-2', now() + interval '1 day', 'tok-2', now(), now(), 'old-admin');
      insert into two_factor (id, secret, backup_codes, user_id) values
        ('tf-1', 'secret-maya', 'codes-maya', 'member-1'),
        ('tf-2', 'secret-admin', 'codes-admin', 'old-admin');
    `);
    const members = await snapshot(client);
    expect(members.user).toHaveLength(2);

    await applyMigrations(drizzle({ client }), migrations);

    expect(await snapshot(client)).toEqual(members);

    const admins = await client.query(
      "select id, email, two_factor_enabled from system_admins",
    );
    expect(admins.rows).toEqual([
      {
        id: "old-admin",
        email: "admin@example.test",
        two_factor_enabled: true,
      },
    ]);
    const methods = await client.query(
      "select provider_id, password from system_admin_sign_in_methods where user_id = 'old-admin'",
    );
    expect(methods.rows).toEqual([
      { provider_id: "credential", password: "hash-admin" },
    ]);
    const twoStep = await client.query(
      "select secret, backup_codes from system_admin_two_factors where user_id = 'old-admin'",
    );
    expect(twoStep.rows).toEqual([
      { secret: "secret-admin", backup_codes: "codes-admin" },
    ]);
    // The old login is no longer a member's sign-in. The column may stay so the
    // previous version keeps running, but no member row is marked as an admin.
    expect(
      (await client.query(`select id from "user" where id = 'old-admin'`)).rows,
    ).toEqual([]);
    const stillMarked = await client.query(
      `select 1 from information_schema.columns where table_name = 'user' and column_name = 'is_system_admin'`,
    );
    if (stillMarked.rows.length > 0) {
      expect(
        (await client.query(`select id from "user" where is_system_admin`))
          .rows,
      ).toEqual([]);
    }
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, 120_000);
