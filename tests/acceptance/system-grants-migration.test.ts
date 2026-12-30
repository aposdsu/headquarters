// What the migration that ends "System page access" and "Change feature
// switches" does to a database that already has admins holding them. It is
// found by what its SQL does (it works on the system_grants rows), never by its
// name or number, and every migration before it is applied first.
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

function theMigrations() {
  const found = readdirSync(migrations)
    .filter(
      (f) =>
        TIMESTAMPED.test(f) &&
        /system_grants/i.test(readFileSync(path.join(migrations, f), "utf8")),
    )
    .sort();
  expect(
    found.length,
    "a migration removes the grants a system admin gave admins",
  ).toBeGreaterThan(0);
  return found;
}

type Row = Record<string, unknown>;

it("Confirm the grants admins were given go, each one is written to the audit log naming the member, and nobody loses the admin role or anything else", async () => {
  const [first] = theMigrations();
  const before = mkdtempSync(path.join(tmpdir(), "hq-migrations-"));
  const client = new PGlite();
  try {
    cpSync(migrations, before, { recursive: true });
    for (const file of readdirSync(before)) {
      if (TIMESTAMPED.test(file) && file >= first!)
        rmSync(path.join(before, file));
    }
    await applyMigrations(drizzle({ client }), before);

    const q = async (sql: string, params: unknown[] = []) =>
      (await client.query(sql, params)).rows as Row[];
    const member = async (given: string, last: string) =>
      (
        await q(
          "insert into members (first_name, last_name, email) values ($1, $2, $3) returning id",
          [given, last, `${last.toLowerCase()}@example.test`],
        )
      )[0]!.id as string;

    const both = await member("Priya", "Bothgrants");
    const pageOnly = await member("Sam", "Pageonly");
    const switchesOnly = await member("Jordan", "Switchesonly");
    const noGrant = await member("Alex", "Nogrant");
    const noLongerAdmin = await member("Casey", "Formeradmin");
    for (const id of [both, pageOnly, switchesOnly, noGrant])
      await q("insert into admins (member_id) values ($1)", [id]);
    const grant = (id: string, permission: string) =>
      q("insert into system_grants (member_id, permission) values ($1, $2)", [
        id,
        permission,
      ]);
    await grant(both, "see-the-system-page");
    await grant(both, "change-feature-switches");
    await grant(pageOnly, "see-the-system-page");
    await grant(switchesOnly, "change-feature-switches");
    // The admin role was taken away, but the grant row stayed.
    await grant(noLongerAdmin, "see-the-system-page");

    await q(
      `insert into audit_log (actor_kind, action, summary, record_type, record_id, record_name)
       values ('system-admin', 'system-page.allow', 'Let them see the System page', 'member', $1, 'Priya Bothgrants')`,
      [both],
    );
    const auditBefore = await q("select * from audit_log order by id");
    const adminsBefore = await q("select member_id from admins order by 1");
    const membersBefore = await q("select id from members order by 1");

    await applyMigrations(drizzle({ client }), migrations);

    const table = await q(
      "select 1 from information_schema.tables where table_name = 'system_grants'",
    );
    if (table.length > 0)
      expect(await q("select * from system_grants")).toEqual([]);

    // Nobody lost the admin role, and no member went.
    expect(await q("select member_id from admins order by 1")).toEqual(
      adminsBefore,
    );
    expect(await q("select id from members order by 1")).toEqual(membersBefore);

    // What was already in the log is as it was.
    const kept = await q(
      "select * from audit_log where id = any($1::uuid[]) order by id",
      [auditBefore.map((r) => r.id)],
    );
    // The log's table columns arrive blank on them: no role, action, field,
    // before or after, and nothing withheld.
    expect(kept).toEqual(
      auditBefore.map((r) => ({
        ...r,
        verb: null,
        field: null,
        before: null,
        after: null,
        actor_role: null,
        withheld: false,
      })),
    );

    // One new entry for each grant, about that member, written by no member.
    const added = (id: string) =>
      q(
        `select summary, record_type, actor_member_id from audit_log
          where record_id = $1 and id <> all($2::uuid[]) order by summary`,
        [id, auditBefore.map((r) => r.id)],
      );
    const counts: [string, number][] = [
      [both, 2],
      [pageOnly, 1],
      [switchesOnly, 1],
      [noLongerAdmin, 1],
      [noGrant, 0],
    ];
    for (const [id, n] of counts) {
      const entries = await added(id);
      expect(entries, `entries for ${id}`).toHaveLength(n);
      for (const entry of entries) {
        expect(entry.record_type).toBe("member");
        expect(entry.actor_member_id).toBeNull();
      }
    }
    const forBoth = (await added(both)).map((e) => String(e.summary));
    expect(forBoth.some((s) => /System page/i.test(s))).toBe(true);
    expect(forBoth.some((s) => /feature switches/i.test(s))).toBe(true);
    expect((await added(pageOnly))[0]!.summary).toMatch(/System page/i);
    expect((await added(switchesOnly))[0]!.summary).toMatch(
      /feature switches/i,
    );
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, 120_000);
