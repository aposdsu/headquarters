// Acceptance tests for the migration that moves "Suggest events" from one
// chapter-wide permission to per-calendar suggesters. Vitest + PGlite.
//
// The migration is found by what it does, not by its number: the one file in
// drizzle/ that deletes the "suggest-events" rows from role_permissions.
// createTestDb() has already run every migration, so these tests put the old
// state back (roles holding "suggest-events", granted to account types, groups,
// positions and a member, no suggesters), run that migration's statements
// (split on the statement-breakpoint comment) and read what is left.
//
// It must:
//   1. give every calendar that isn't subscribed a calendar_suggesters row for
//      each account type, group and position that held "suggest-events"
//      through a grant that needs no approval in a term that includes today, or
//      through a position's "add" override, and nothing else (a grant in a past
//      or future term is not carried over);
//   2. set the suggestingEvents chapter setting to 'true' only when someone
//      held the permission, leaving it alone otherwise;
//   3. delete every "suggest-events" row from role_permissions and from
//      position_overrides;
//   4. stop with an error, changing nothing, when the permission was given to
//      a named member in a term that includes today, or a position has it taken
//      away, because neither has a per-calendar equivalent (a named member's
//      grant in a past term is just not carried over).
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
      /delete\s+from\s+"?role_permissions"?[^;]*suggest-events/i.test(sql),
    );
  expect(
    found.map((f) => f.file),
    "exactly one migration deletes the suggest-events rows from role_permissions",
  ).toHaveLength(1);
  return (
    found[0]!.sql
      .split("--> statement-breakpoint")
      .map((part) => part.trim())
      .filter(Boolean)
      // createTestDb() already made the table, so only the data statements rerun.
      .filter(
        (part) =>
          !/^(create|alter)\s/im.test(part.replace(/^--.*$/gm, "").trim()),
      )
  );
}

/** The database as it was before the migration, with a chapter's rows in it. */
async function before(
  options: {
    holders?: boolean;
    settingBefore?: "true" | "false" | null;
    memberGrant?: "current" | "past" | null;
    takeAway?: boolean;
  } = {},
) {
  const {
    holders = true,
    settingBefore = null,
    memberGrant = null,
    takeAway = false,
  } = options;
  const statements = theMigration();
  const { createTestDb } = await load("tests/support/db.ts");
  const t: { client: Any; close: () => Promise<void> } = await createTestDb();
  open.push(t);
  const { client } = t;
  const rows = async (sql: string, params: unknown[] = []) =>
    (await client.query(sql, params)).rows as Any[];
  const one = async (sql: string, params: unknown[] = []) =>
    (await rows(sql, params))[0].id as string;

  // Undo what the migration did, so it can run on a chapter's old data.
  await client.exec("delete from calendar_suggesters");
  await client.exec("delete from grants");
  await client.exec(
    "delete from role_permissions where permission = 'suggest-events'",
  );
  await client.exec(
    "delete from chapter_settings where name = 'suggestingEvents'",
  );
  await client.exec("delete from calendars");
  if (settingBefore)
    await client.query(
      "insert into chapter_settings (name, value) values ('suggestingEvents', $1)",
      [settingBefore],
    );

  await client.exec("delete from position_overrides");
  const termOf = (name: string, from: number, to: number) =>
    one(
      "insert into terms (name, starts_on, ends_on, is_current) values ($1, current_date + $2::int, current_date + $3::int, false) returning id",
      [name, from, to],
    );
  const term = await termOf("Suggest term", -30, 30);
  const pastTerm = await termOf("Suggest past term", -400, -100);
  const futureTerm = await termOf("Suggest future term", 100, 400);
  const role = async (name: string, ...permissions: string[]) => {
    const id = await one("insert into roles (name) values ($1) returning id", [
      name,
    ]);
    for (const p of permissions)
      await client.query(
        "insert into role_permissions (role_id, permission) values ($1, $2)",
        [id, p],
      );
    return id;
  };
  const suggester = await role(
    "Suggester",
    ...(holders ? ["suggest-events", "create-tasks"] : ["create-tasks"]),
  );
  const other = await role("Other", "create-tasks");
  const grant = (
    column: string,
    holder: string,
    roleId = suggester,
    approval = false,
    termId = term,
  ) =>
    client.query(
      `insert into grants (role_id, term_id, ${column}, needs_approval) values ($1, $2, $3, $4)`,
      [roleId, termId, holder, approval],
    );

  const accountType = await one(
    "insert into account_types (name) values ('Suggest type') returning id",
  );
  const group = await one(
    "insert into groups (name) values ('Suggest group') returning id",
  );
  const position = await one(
    "insert into positions (group_id, name) values ($1, 'Suggest position') returning id",
    [group],
  );
  const unrelated = await one(
    "insert into account_types (name) values ('Unrelated type') returning id",
  );
  const unapproved = await one(
    "insert into groups (name) values ('Awaiting approval') returning id",
  );
  const member = await one(
    "insert into members (first_name, last_name, email) values ('Ada', 'Lee', 'ada@example.test') returning id",
  );
  const pastGroup = await one(
    "insert into groups (name) values ('Past term group') returning id",
  );
  const futureGroup = await one(
    "insert into groups (name) values ('Future term group') returning id",
  );
  const overridePosition = await one(
    "insert into positions (group_id, name) values ($1, 'Override position') returning id",
    [group],
  );
  const takenAwayPosition = await one(
    "insert into positions (group_id, name) values ($1, 'Taken away position') returning id",
    [group],
  );
  await grant("group_id", pastGroup, suggester, false, pastTerm);
  await grant("group_id", futureGroup, suggester, false, futureTerm);
  if (holders) {
    await client.query(
      "insert into position_overrides (position_id, permission, effect) values ($1, 'suggest-events', 'add')",
      [overridePosition],
    );
    if (takeAway)
      await client.query(
        "insert into position_overrides (position_id, permission, effect) values ($1, 'suggest-events', 'take-away')",
        [takenAwayPosition],
      );
  }
  await grant("account_type_id", accountType);
  await grant("group_id", group);
  await grant("position_id", position);
  if (memberGrant)
    await grant(
      "member_id",
      member,
      suggester,
      false,
      memberGrant === "past" ? pastTerm : term,
    );
  await grant("account_type_id", unrelated, other);
  await grant("group_id", unapproved, suggester, true);

  const calendar = (name: string, subscribed = false) =>
    one(
      subscribed
        ? "insert into calendars (name, color, subscribed_google_id) values ($1, 'blue', 'other@group.calendar.google.com') returning id"
        : "insert into calendars (name, color) values ($1, 'blue') returning id",
      [name],
    );
  const meetings = await calendar("Meetings");
  const socials = await calendar("Socials");
  const subscribed = await calendar("Other chapter", true);

  const run = async () => {
    for (const statement of statements) await client.exec(statement);
  };
  const suggesters = async (calendarId: string) =>
    (
      await rows(
        "select account_type_id, group_id, position_id from calendar_suggesters where calendar_id = $1",
        [calendarId],
      )
    )
      .map((r) => r.account_type_id ?? r.group_id ?? r.position_id)
      .sort() as string[];
  const snapshot = async () => ({
    rolePermissions: await rows(
      "select role_id, permission from role_permissions order by 1, 2",
    ),
    overrides: await rows(
      "select position_id, permission, effect from position_overrides order by 1, 2, 3",
    ),
    suggesters: await rows("select id from calendar_suggesters"),
    setting: await rows(
      "select value from chapter_settings where name = 'suggestingEvents'",
    ),
  });
  const setting = async () =>
    (
      await rows(
        "select value from chapter_settings where name = 'suggestingEvents'",
      )
    ).map((r) => r.value as string);

  return {
    rows,
    run,
    snapshot,
    suggesters,
    setting,
    accountType,
    group,
    position,
    unrelated,
    unapproved,
    pastGroup,
    futureGroup,
    overridePosition,
    takenAwayPosition,
    meetings,
    socials,
    subscribed,
  };
}

describe("the migration that gives calendars their suggesters", () => {
  it("Confirm every calendar that isn't subscribed gets a suggester row for each account type, group and position that held Suggest events, and nobody else", async () => {
    const w = await before();
    await w.run();
    const expected = [
      w.accountType,
      w.group,
      w.position,
      w.overridePosition,
    ].sort();
    expect(await w.suggesters(w.meetings)).toEqual(expected);
    expect(await w.suggesters(w.socials)).toEqual(expected);
    const all = await w.rows("select * from calendar_suggesters");
    expect(all).toHaveLength(expected.length * 2);
  });

  it("Confirm a subscribed calendar gets no suggester rows", async () => {
    const w = await before();
    await w.run();
    expect(await w.suggesters(w.subscribed)).toEqual([]);
  });

  it("Confirm a grant that needs approval and another role's grant produce no rows", async () => {
    const w = await before();
    await w.run();
    const suggesters = await w.suggesters(w.meetings);
    expect(suggesters).not.toContain(w.unrelated);
    expect(suggesters).not.toContain(w.unapproved);
    expect(suggesters).toHaveLength(4);
  });

  it("Confirm a named member's grant in a past term is not an error and nothing is carried over for them", async () => {
    const w = await before({ memberGrant: "past" });
    await w.run();
    const expected = [
      w.accountType,
      w.group,
      w.position,
      w.overridePosition,
    ].sort();
    expect(await w.suggesters(w.meetings)).toEqual(expected);
    expect(await w.rows("select 1 from calendar_suggesters")).toHaveLength(
      expected.length * 2,
    );
    expect(
      await w.rows(
        "select 1 from role_permissions where permission = 'suggest-events'",
      ),
    ).toEqual([]);
  });

  it("Confirm the migration stops with a clear message when a member was given Suggest events by name in a term that includes today, and changes nothing", async () => {
    const w = await before({ memberGrant: "current" });
    const untouched = await w.snapshot();
    await expect(w.run()).rejects.toThrow(
      /a member was given "Suggest events" by name/,
    );
    expect(await w.snapshot()).toEqual(untouched);
  });

  it("Confirm the migration stops with a clear message when a position has Suggest events taken away, and changes nothing", async () => {
    const w = await before({ takeAway: true });
    const untouched = await w.snapshot();
    await expect(w.run()).rejects.toThrow(
      /a position has "Suggest events" taken away/,
    );
    expect(await w.snapshot()).toEqual(untouched);
  });

  it("Confirm a grant in a past or future term is not carried over", async () => {
    const w = await before();
    await w.run();
    for (const calendar of [w.meetings, w.socials]) {
      const suggesters = await w.suggesters(calendar);
      expect(suggesters).not.toContain(w.pastGroup);
      expect(suggesters).not.toContain(w.futureGroup);
    }
  });

  it("Confirm a position with an added Suggest events override becomes a position suggester on every calendar that isn't subscribed", async () => {
    const w = await before();
    await w.run();
    for (const calendar of [w.meetings, w.socials])
      expect(await w.suggesters(calendar)).toContain(w.overridePosition);
    expect(await w.suggesters(w.subscribed)).toEqual([]);
  });

  it("Confirm the position overrides for Suggest events are deleted", async () => {
    const w = await before();
    await w.run();
    expect(
      await w.rows(
        "select 1 from position_overrides where permission = 'suggest-events'",
      ),
    ).toEqual([]);
  });

  it("Confirm the suggestingEvents setting becomes 'true' when someone held the permission, replacing an existing value", async () => {
    const fresh = await before();
    await fresh.run();
    expect(await fresh.setting()).toEqual(["true"]);

    const existing = await before({ settingBefore: "false" });
    await existing.run();
    expect(await existing.setting()).toEqual(["true"]);
  });

  it("Confirm nobody holding the permission leaves the setting and the suggesters untouched", async () => {
    const none = await before({ holders: false });
    await none.run();
    expect(await none.setting()).toEqual([]);
    expect(await none.rows("select 1 from calendar_suggesters")).toEqual([]);

    const kept = await before({ holders: false, settingBefore: "false" });
    await kept.run();
    expect(await kept.setting()).toEqual(["false"]);
  });

  it("Confirm no role holds Suggest events afterwards and the other permissions stay", async () => {
    const w = await before();
    await w.run();
    expect(
      await w.rows(
        "select 1 from role_permissions where permission = 'suggest-events'",
      ),
    ).toEqual([]);
    expect(
      await w.rows(
        "select 1 from role_permissions where permission = 'create-tasks'",
      ),
    ).not.toEqual([]);
  });
});
