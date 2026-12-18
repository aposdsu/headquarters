// Acceptance tests for the migration that gives each calendar its editors from
// the roles that held "Create events", then removes that permission. Vitest +
// PGlite.
//
// The migration is found by what it does, not by its number: the one file in
// drizzle/ that deletes the "create-events" rows from role_permissions.
// createTestDb() has already run every migration, so these tests put the old
// state back (roles holding "create-events", calendars with no editors,
// calendars that share a name, no unique name index), run that migration's
// statements (split on the statement-breakpoint comment) and read what is left.
//
// In order, it must:
//   1. add the calendar_editors role rows that are missing: every calendar that
//      isn't subscribed gets a row for every role holding "create-events",
//      except the starter Chair role (the role the chairRoleId chapter setting
//      names, or the one named "Chair" while that setting isn't set); rows that
//      exist are not repeated;
//   2. give the roles named "Event organiser" and "Executive board" that held
//      "create-events" the "edit-all-calendars" permission, so they reach
//      calendars made later, then delete every "create-events" row from
//      role_permissions;
//   3. rename any calendar whose name another calendar has (any case) by adding
//      " (2)", " (3)" and so on, a requirement's calendar keeping its name, and
//      then add a unique index on lower(calendars.name).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function load(specifier: string): Promise<Any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

const migrations = path.join(import.meta.dirname, "../../drizzle");

function theMigration() {
  const found = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      sql: readFileSync(path.join(migrations, file), "utf8"),
    }))
    .filter(({ sql }) =>
      /delete\s+from\s+"?role_permissions"?[^;]*create-events/i.test(sql),
    );
  expect(
    found.map((f) => f.file),
    "exactly one migration deletes the create-events rows from role_permissions",
  ).toHaveLength(1);
  return found[0]!.sql
    .split("--> statement-breakpoint")
    .map((part) => part.trim())
    .filter(Boolean);
}

async function database() {
  const { createTestDb } = await load("tests/support/db.ts");
  const t: { client: Any; close: () => Promise<void> } = await createTestDb();
  open.push(t);
  return t;
}

/** The database as it was before the migration, with a chapter's rows in it. */
async function before(chairSetting: "unset" | "named" = "unset") {
  const statements = theMigration();
  const { client } = await database();
  const one = async (sql: string, params: unknown[] = []) =>
    (await client.query(sql, params)).rows[0].id as string;
  const rows = async (sql: string, params: unknown[] = []) =>
    (await client.query(sql, params)).rows as Any[];

  // Undo what the migration did, so it can run on a chapter's old data.
  for (const { indexname } of await rows(
    "select indexname from pg_indexes where tablename = 'calendars' and indexdef ilike '%lower%'",
  ))
    await client.exec(`drop index "${indexname}"`);
  await client.exec("delete from calendar_editors");
  await client.exec(
    "delete from role_permissions where permission = 'create-events'",
  );

  const role = (name: string) =>
    one("insert into roles (name) values ($1) returning id", [name]);
  const give = (roleId: string, ...permissions: string[]) =>
    Promise.all(
      permissions.map((p) =>
        client.query(
          "insert into role_permissions (role_id, permission) values ($1, $2) on conflict do nothing",
          [roleId, p],
        ),
      ),
    );
  const named = async (name: string) =>
    (await rows("select id from roles where name = $1", [name]))[0]?.id as
      string | undefined;

  const chair = (await named("Chair")) ?? (await role("Chair"));
  await give(chair, "create-events", "create-tasks");
  const organiser =
    (await named("Event organiser")) ?? (await role("Event organiser"));
  await give(organiser, "create-events", "close-events");
  const helpers = await role("Helpers");
  await give(helpers, "create-events", "create-tasks");
  const bare = await role("Event helpers");
  await give(bare, "create-events");
  const exec =
    (await named("Executive board")) ?? (await role("Executive board"));
  await give(exec, "create-events");
  const quiet = await role("Money team");
  await give(quiet, "manage-the-ledger");
  let starter = chair;
  if (chairSetting === "named") {
    starter = await role("Starter lead");
    await give(starter, "create-events");
    await client.query(
      "insert into chapter_settings (name, value) values ('chairRoleId', $1)",
      [starter],
    );
  }

  const requirement = await one(
    "insert into requirements (name, color, kind) values ('Service', 'blue', 'hours') returning id",
  );
  const calendar = (name: string, extra = "") =>
    one(
      `insert into calendars (name, color${extra ? ", " + extra.split("=")[0] : ""}) values ($1, 'blue'${extra ? ", " + extra.split("=")[1] : ""}) returning id`,
      [name],
    );
  const serviceCalendar = await one(
    "insert into calendars (name, color, requirement_id) values ('Service', 'blue', $1) returning id",
    [requirement],
  );
  const meetings = await calendar("Meetings");
  const subscribed = await calendar(
    "Other chapter",
    "subscribed_google_id='other@group.calendar.google.com'",
  );
  // A calendar that already has an editor row for one of the roles, and one for a member.
  const partly = await calendar("Partly shared");
  const member = await one(
    "insert into members (first_name, last_name, email) values ('Ada', 'Lee', 'ada@example.test') returning id",
  );
  await client.query(
    "insert into calendar_editors (calendar_id, role_id) values ($1, $2)",
    [partly, helpers],
  );
  await client.query(
    "insert into calendar_editors (calendar_id, member_id) values ($1, $2)",
    [partly, member],
  );
  // Names another calendar already has, in any case.
  const clash = await calendar("service");
  const three = [
    await calendar("Socials"),
    await calendar("SOCIALS"),
    await calendar("socials"),
  ];

  const run = async () => {
    for (const statement of statements) await client.exec(statement);
  };
  const editors = async (calendarId: string) =>
    (await rows(
      "select role_id, member_id from calendar_editors where calendar_id = $1",
      [calendarId],
    )) as { role_id: string | null; member_id: string | null }[];
  const roleIdsOn = async (calendarId: string) =>
    (await editors(calendarId))
      .map((e) => e.role_id)
      .filter(Boolean)
      .sort();
  const nameOf = async (id: string) =>
    (await rows("select name from calendars where id = $1", [id]))[0]
      .name as string;

  return {
    client,
    rows,
    run,
    editors,
    roleIdsOn,
    nameOf,
    chair,
    organiser,
    helpers,
    bare,
    exec,
    quiet,
    starter,
    serviceCalendar,
    meetings,
    subscribed,
    partly,
    member,
    clash,
    three,
  };
}

describe("the migration that gives calendars their editors", () => {
  it("Confirm every calendar that isn't subscribed gets an editor row for each role that held Create events, except the starter Chair role, and nobody else", async () => {
    const w = await before();
    await w.run();

    const holders = [w.organiser, w.helpers, w.bare, w.exec].sort();
    for (const calendar of [w.serviceCalendar, w.meetings, w.clash, ...w.three])
      expect(await w.roleIdsOn(calendar)).toEqual(holders);
    // A subscribed calendar is read from Google, so nobody edits it in HQ.
    expect(await w.editors(w.subscribed)).toEqual([]);
    const all = await w.rows("select distinct role_id from calendar_editors");
    expect(all.map((r) => r.role_id)).not.toContain(w.chair);
    expect(all.map((r) => r.role_id)).not.toContain(w.quiet);
  });

  it("Confirm the Chair role is found by the chairRoleId setting when it is set", async () => {
    const w = await before("named");
    await w.run();
    expect(await w.roleIdsOn(w.meetings)).not.toContain(w.starter);
    expect(await w.roleIdsOn(w.meetings)).toEqual(
      expect.arrayContaining([w.organiser, w.helpers, w.bare, w.exec]),
    );
  });

  it("Confirm rows that exist aren't repeated and other editors stay", async () => {
    const w = await before();
    await w.run();
    const rows = await w.editors(w.partly);
    expect(rows.filter((r) => r.role_id === w.helpers)).toHaveLength(1);
    expect(rows.filter((r) => r.member_id === w.member)).toHaveLength(1);
    expect(
      rows
        .filter((r) => r.role_id)
        .map((r) => r.role_id)
        .sort(),
    ).toEqual([w.organiser, w.helpers, w.bare, w.exec].sort());
  });

  it("Confirm no role holds Create events afterwards, the others keep their permissions, and a role left with nothing still exists with its editor rows", async () => {
    const w = await before();
    await w.run();
    expect(
      await w.rows(
        "select 1 from role_permissions where permission = 'create-events'",
      ),
    ).toEqual([]);
    const held = async (roleId: string) =>
      (
        await w.rows(
          "select permission from role_permissions where role_id = $1",
          [roleId],
        )
      )
        .map((r) => r.permission)
        .sort();
    expect(await held(w.helpers)).toEqual(["create-tasks"]);
    // organiser and chair are the database's own starter roles, so they hold
    // more than this test gave them: the Chair has post-announcements from the
    // migration that made it, and the organiser also gains edit-all-calendars.
    expect(await held(w.organiser)).toContain("close-events");
    expect(await held(w.chair)).toContain("create-tasks");
    expect(await held(w.quiet)).toEqual(["manage-the-ledger"]);
    expect(await held(w.bare)).toEqual([]);
    expect(
      await w.rows("select 1 from roles where id = $1", [w.bare]),
    ).toHaveLength(1);
    expect(await w.roleIdsOn(w.meetings)).toContain(w.bare);
  });

  it("Confirm the Event organiser role and an Executive board role that held Create events now hold Edit all calendars, and no other role does", async () => {
    const w = await before();
    await w.run();
    const holders = (
      await w.rows(
        "select role_id from role_permissions where permission = 'edit-all-calendars'",
      )
    )
      .map((r) => r.role_id)
      .sort();
    expect(holders).toContain(w.organiser);
    expect(holders).toContain(w.exec);
    for (const other of [w.helpers, w.bare, w.chair, w.quiet])
      expect(holders).not.toContain(other);
    // Their per-calendar editor rows stay.
    expect(await w.roleIdsOn(w.meetings)).toEqual(
      expect.arrayContaining([w.organiser, w.exec]),
    );
  });

  it("Confirm calendars sharing a name in any case are renamed with (2), (3) and so on, a requirement's calendar keeping its name, and no two share a name afterwards", async () => {
    const w = await before();
    await w.run();

    expect(await w.nameOf(w.serviceCalendar)).toBe("Service");
    expect(await w.nameOf(w.clash)).toBe("service (2)");
    expect(await w.nameOf(w.meetings)).toBe("Meetings");
    const socials = (await Promise.all(w.three.map(w.nameOf))).map((n) =>
      n.toLowerCase(),
    );
    expect(socials.sort()).toEqual(["socials", "socials (2)", "socials (3)"]);
    const names = (
      await w.rows("select lower(name) as name from calendars")
    ).map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("Confirm calendar names are unique ignoring case once every migration has run", async () => {
    const { client } = await database();
    await client.query(
      "insert into calendars (name, color) values ('Exec board', 'blue')",
    );
    await expect(
      client.query(
        "insert into calendars (name, color) values ('EXEC BOARD', 'green')",
      ),
    ).rejects.toThrow();
    // A different name is fine.
    await client.query(
      "insert into calendars (name, color) values ('Exec board 2', 'green')",
    );
  });
});

describe("the permission list", () => {
  it("Confirm Create events is gone and Edit all calendars is held by the executive board to start", async () => {
    const { PERMISSIONS } = await load("server/permissions/list.ts");
    const names = PERMISSIONS.map((p: { name: string }) => p.name);
    expect(names).not.toContain("create-events");
    const edit = PERMISSIONS.find(
      (p: { name: string }) => p.name === "edit-all-calendars",
    );
    expect(edit).toMatchObject({
      label: "Edit all calendars",
      heading: "Events",
    });
    expect(edit.defaultHolders).toContain("executive-board");
  });
});
