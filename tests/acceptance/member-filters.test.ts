// Acceptance tests for filtering the officer table and saving filters, server
// side. Vitest + PGlite. The screens are in member-filters.spec.ts, the
// switched-off server is in member-filters.switches-off.spec.ts and the
// migration that moves the old saved filters is in
// member-filters-migration.test.ts.
//
// The interface these tests build to:
//
//   server/features/list.ts          a switch named "member-filters", labelled
//                                    "Member filters", with `paths: []` (it
//                                    covers parts of pages, none of its own).
//                                    It gates the two actions below, the saved
//                                    filter parts of the officer table (the
//                                    "Saved filters" select, "Save this filter")
//                                    and the Members page's Filter button. The
//                                    officer table's own Filter is the roster's.
//
//   server/actions/member-filters.ts
//     saveMemberFilter(db, actor, { id?, name, filter })
//                                    action "members.save-filter", feature
//                                    "member-filters", permission "any-member",
//                                    and "manage-the-roster" in run (forbidden
//                                    otherwise). Only ever touches the actor's
//                                    own filters. `filter` is the object the
//                                    officer table builds (`Filter` in
//                                    server/members/table-view.ts): keys it
//                                    leaves out take NO_FILTER's values and keys
//                                    it doesn't know are dropped, so what is
//                                    stored is always the whole filter. Lists
//                                    hold at most 100 strings and `rows` at most
//                                    20; a row's condition is a key of
//                                    CONDITIONS. Without `id` it inserts a row
//                                    in saved_filters, or replaces the actor's
//                                    filter whose name is the same ignoring case
//                                    (same id, the name takes the new spelling).
//                                    With `id` it updates that filter; an id
//                                    that isn't the actor's or doesn't exist is
//                                    not-found (the same answer for both); a new
//                                    name equal ignoring case to another of the
//                                    actor's filters is invalid-input under
//                                    "name". Returns { id, name }. One audit
//                                    entry: recordType "saved-filter", recordId
//                                    the filter's id, recordName its name, and a
//                                    summary in words that never holds the
//                                    filter's contents.
//     deleteMemberFilter(db, actor, { filterId })
//                                    action "members.delete-filter", same switch
//                                    and permissions. Deletes the actor's own
//                                    filter (not-found for another officer's or a
//                                    missing id) and writes one audit entry as
//                                    above. A group email pointing at the filter
//                                    keeps existing with a null saved_filter_id.
//
//   server/members/saved-filters.ts
//     listSavedFilters(db, access)   [{ id, name, filter }], the access's own
//                                    member's only, ordered by name ignoring
//                                    case; [] for someone without
//                                    manage-the-roster.
//   server/members/filter-members.ts
//     filterMembers(db, access, filter)
//                                    the ids of the members the officer table
//                                    shows that officer for that filter, in the
//                                    table's order, exactly as the table's
//                                    `matches` picks them (so a column or profile
//                                    field the officer may not see never narrows
//                                    the result). `filter` may be partial
//                                    (merged into NO_FILTER). An access that
//                                    can't open the officer table gets [].
//   Both are plain queries, not behind the switch.
//
//   server/members/table.ts          loadOfficerTable(...).filters is
//                                    [{ id, name, filter }] from saved_filters,
//                                    the officer's own, ordered by name ignoring
//                                    case.
//   server/actions/officer-table.ts  saveOfficerTableView saves `columns` and
//                                    `rowsPerPage` only (a `filter` in the input
//                                    saves nothing and is dropped), behind the
//                                    roster switch alone.
//
// Terms (the chapter's time zone is America/Los_Angeles):
//   last term    2026-08-24 .. 2026-12-18
//   current term 2027-01-19 .. 2027-05-14
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

// Project modules are loaded when used, so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
async function load(specifier: string): Promise<Any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("server/clock.ts")).unpinClock();
    (await load("server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-02-10T20:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

type Member = {
  firstName?: string;
  lastName?: string;
  extra?: Record<string, unknown>;
  /** An account type this term. */
  type?: string;
  /** Also has the type last term, which makes their PNM class Fall 2026. */
  sinceLastTerm?: boolean;
  positions?: string[];
  account?: { signedInAt?: Date; twoStep?: boolean };
  /** By profile field id. */
  answers?: Record<string, string>;
};

async function world({ filtersOn = true, rosterOn = true } = {}) {
  (await load("server/clock.ts")).pinClock(NOW);
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const { NO_FILTER } = await load("server/members/table-view.ts");
  const t: { db: Any; client: Any; close: () => Promise<void> } =
    await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: Any) =>
    (await db.insert(table).values(values).returning())[0] as Any;

  await insert(s.featureSwitches, {
    name: "roster",
    state: rosterOn ? "everyone" : "off",
  });
  await insert(s.featureSwitches, {
    name: "member-filters",
    state: filtersOn ? "everyone" : "off",
  });
  const setSwitch = async (name: string, state: string) => {
    await t.client.query(
      "update feature_switch set state = $2 where name = $1",
      [name, state],
    );
    (await load("server/features/check.ts")).clearSwitchCache();
  };

  const last = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const now = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const group = await insert(s.groups, { name: "Service" });

  let n = 0;
  const type = (name: string) => insert(s.accountTypes, { name });
  const position = (name: string) =>
    insert(s.positions, { groupId: group.id, name });
  let fieldOrder = 100;
  const field = (
    name: string,
    kind: string,
    visibility: string,
    options: string[] = [],
  ) =>
    insert(s.profileFields, {
      name,
      kind,
      visibility,
      options,
      whoDecides: "chapter",
      whoEdits: "member-and-officers",
      sortOrder: fieldOrder++,
    });
  const member = async (spec: Member = {}) => {
    const i = ++n;
    let accountId: string | undefined;
    if (spec.account) {
      accountId = `account-${i}`;
      await insert(s.accounts, {
        id: accountId,
        name: `Person ${i}`,
        email: `account${i}@example.test`,
        twoFactorEnabled: spec.account.twoStep ?? false,
        lastSignedInAt: spec.account.signedInAt ?? null,
      });
    }
    const { id } = await insert(s.members, {
      firstName: spec.firstName ?? "Test",
      lastName: spec.lastName ?? `Person${i}`,
      email: `person${i}@example.test`,
      accountId,
      ...spec.extra,
    });
    if (spec.type) {
      if (spec.sinceLastTerm) {
        await insert(s.memberAccountTypes, {
          memberId: id,
          termId: last.id,
          accountTypeId: spec.type,
        });
      }
      await insert(s.memberAccountTypes, {
        memberId: id,
        termId: now.id,
        accountTypeId: spec.type,
      });
    }
    for (const positionId of spec.positions ?? []) {
      await insert(s.positionHolders, {
        positionId,
        memberId: id,
        termId: now.id,
      });
    }
    for (const [fieldId, value] of Object.entries(spec.answers ?? {})) {
      await insert(s.profileAnswers, { memberId: id, fieldId, value });
    }
    return id as string;
  };
  const officer = async (...permissions: string[]) => {
    const memberId = await member();
    const role = await insert(s.roles, { name: `Role ${memberId}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, { roleId: role.id, termId: now.id, memberId });
    return { memberId };
  };
  const admin = async () => {
    const memberId = await member();
    await insert(s.admins, { memberId });
    return { memberId };
  };
  /** A filter that is on for nothing, with these parts set. */
  const filter = (parts: Record<string, unknown> = {}) => ({
    ...NO_FILTER,
    ...parts,
  });

  const saved = async (memberId?: string) =>
    (
      await t.client.query(
        `select id, member_id, name, filter, created_at from saved_filters
           ${memberId ? "where member_id = $1" : ""} order by lower(name), id`,
        memberId ? [memberId] : [],
      )
    ).rows as {
      id: string;
      member_id: string;
      name: string;
      filter: Any;
      created_at: Date | null;
    }[];
  /** A saved filter put straight into the database, as an earlier version or a hand would. */
  const plant = (memberId: string, name: string, f: unknown) =>
    insert(s.savedFilters, { memberId, name, filter: f }) as Promise<{
      id: string;
    }>;
  const audit = async () =>
    (
      await t.client.query(
        `select action, summary, record_type, record_id, record_name, actor_member_id
           from audit_log where action like 'members.%-filter'`,
      )
    ).rows as {
      action: string;
      summary: string;
      record_type: string;
      record_id: string;
      record_name: string;
      actor_member_id: string;
    }[];

  const actions = () => load("server/actions/member-filters.ts");
  const save = async (actor: Any, input: Any) =>
    (await actions()).saveMemberFilter(db, actor, input);
  const remove = async (actor: Any, filterId: unknown) =>
    (await actions()).deleteMemberFilter(db, actor, { filterId });
  const accessOf = async (memberId: string) =>
    (await load("server/permissions/check.ts")).loadAccess(db, memberId);

  /** What the officer table shows this officer, and the ids its own `matches` picks for a filter. */
  const table = async (memberId: string) => {
    const access = await accessOf(memberId);
    const viewer = await (
      await load("server/profile-fields.ts")
    ).profileViewer(db, access);
    const loaded = await (
      await load("server/members/table.ts")
    ).loadOfficerTable(db, access, viewer);
    const { matches } = await load("server/members/table-view.ts");
    return {
      loaded,
      shows: (f: Record<string, unknown>) =>
        loaded.members
          .filter((m: Any) =>
            matches(
              m,
              loaded.columns,
              { ...NO_FILTER, ...f },
              "",
              NOW.getTime(),
            ),
          )
          .map((m: Any) => m.id) as string[],
    };
  };
  const filterMembers = async (memberId: string, f: Record<string, unknown>) =>
    (await load("server/members/filter-members.ts")).filterMembers(
      db,
      await accessOf(memberId),
      f,
    ) as Promise<string[]>;

  return {
    ...t,
    s,
    insert,
    setSwitch,
    last: last.id,
    now: now.id,
    type,
    position,
    field,
    member,
    officer,
    admin,
    filter,
    saved,
    plant,
    audit,
    save,
    remove,
    accessOf,
    table,
    filterMembers,
  };
}
type World = Awaited<ReturnType<typeof world>>;

const refused = (error: string) => ({ ok: false, error });

describe("the member-filters switch", () => {
  it("Confirm member-filters is in the list of feature switches, labelled Member filters, with no pages of its own", async () => {
    const { FEATURES, isFeature } = await load("server/features/list.ts");
    expect(isFeature("member-filters")).toBe(true);
    const entry = FEATURES.find(
      (f: { name: string }) => f.name === "member-filters",
    );
    expect(entry.label).toBe("Member filters");
    expect(entry.paths).toEqual([]);
  });
});

describe("saving a filter", () => {
  it("Confirm an officer who manages the roster saves a filter under a trimmed name, what is stored is the whole filter with unknown keys dropped, and one audit entry names it without its contents", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const type = await w.type("Pledge T");
    const secret = "SECRET-VALUE-4417";

    const result = await w.save(officer, {
      name: "  Juniors  ",
      filter: {
        status: [type.id],
        rows: [{ column: "email", condition: "contains", value: secret }],
        somethingElse: "must not be kept",
      },
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.data.name).toBe("Juniors");

    const rows = await w.saved();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: result.data.id,
      member_id: officer.memberId,
      name: "Juniors",
    });
    expect(rows[0]!.created_at).toBeTruthy();
    expect(rows[0]!.filter).toEqual(
      w.filter({
        status: [type.id],
        rows: [{ column: "email", condition: "contains", value: secret }],
      }),
    );

    const entries = await w.audit();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "members.save-filter",
      record_type: "saved-filter",
      record_id: result.data.id,
      record_name: "Juniors",
      actor_member_id: officer.memberId,
    });
    expect(entries[0]!.summary.trim().length).toBeGreaterThan(0);
    for (const leak of [secret, type.id, "{", "["]) {
      expect(
        entries[0]!.summary,
        `the summary must not hold ${leak}`,
      ).not.toContain(leak);
    }
  });

  it("Confirm every part of the filter the officer table builds is kept as built, up to 100 choices in a list and 20 rows, including a row not filled in yet", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const choices = Array.from({ length: 100 }, (_, i) => `choice-${i}`);
    const rows = [
      { column: "", condition: "contains", value: "" },
      ...Array.from({ length: 19 }, (_, i) => ({
        column: "email",
        condition: ["contains", "is", "isnt", "empty", "not-empty"][i % 5]!,
        value: `v${i}`,
      })),
    ];
    const full = {
      status: choices,
      position: ["a", "b"],
      pnmClass: ["Fall 2026", "Spring 2027"],
      signedIn: "not-30",
      noEmail: true,
      bounces: true,
      twoStepOff: true,
      rows,
    };
    const result = await w.save(officer, { name: "Everything", filter: full });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect((await w.saved())[0]!.filter).toEqual(full);

    for (const signedIn of ["", "7", "30", "not-30", "never"]) {
      const r = await w.save(officer, {
        name: `Signed in ${signedIn || "any time"}`,
        filter: { signedIn },
      });
      expect(r.ok, `signedIn ${JSON.stringify(signedIn)}`).toBe(true);
    }
    const kept = await w.saved(officer.memberId);
    expect(kept.find((r) => r.name === "Signed in any time")!.filter).toEqual(
      w.filter(),
    );
  });

  it("Confirm saving under a name the officer already has, whatever its case, replaces that filter: the same row and id, the new spelling and the new filter, and another officer's filter of that name is left alone", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const other = await w.officer("manage-the-roster");
    const [one, two] = [await w.type("One T"), await w.type("Two T")];

    const first = await w.save(officer, {
      name: "Juniors",
      filter: { status: [one.id] },
    });
    const theirs = await w.save(other, {
      name: "Juniors",
      filter: { status: [one.id] },
    });
    expect(theirs.ok).toBe(true);
    const second = await w.save(officer, {
      name: "JUNIORS",
      filter: { status: [two.id] },
    });
    expect(second.ok, JSON.stringify(second)).toBe(true);
    expect(second.data).toEqual({ id: first.data.id, name: "JUNIORS" });

    const mine = await w.saved(officer.memberId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: first.data.id, name: "JUNIORS" });
    expect(mine[0]!.filter).toEqual(w.filter({ status: [two.id] }));
    const others = await w.saved(other.memberId);
    expect(others).toHaveLength(1);
    expect(others[0]).toMatchObject({ id: theirs.data.id, name: "Juniors" });
    expect(others[0]!.filter).toEqual(w.filter({ status: [one.id] }));

    // Each save is one change to one filter, so each writes one entry (they
    // share the pinned time, so their order is not asserted).
    const entries = (await w.audit()).filter(
      (e) => e.actor_member_id === officer.memberId,
    );
    expect(entries.map((e) => [e.record_id, e.record_name]).sort()).toEqual(
      [
        [first.data.id, "Juniors"],
        [first.data.id, "JUNIORS"],
      ].sort(),
    );
  });

  it("Confirm saving with an id updates that filter's name and filter in place, even to another spelling of its own name, and writes one audit entry", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const [one, two] = [await w.type("One T"), await w.type("Two T")];
    const a = await w.save(officer, {
      name: "Alpha",
      filter: { status: [one.id] },
    });
    await w.save(officer, { name: "Beta", filter: { status: [one.id] } });

    const renamed = await w.save(officer, {
      id: a.data.id,
      name: "Gamma",
      filter: { status: [two.id] },
    });
    expect(renamed.ok, JSON.stringify(renamed)).toBe(true);
    expect(renamed.data).toEqual({ id: a.data.id, name: "Gamma" });
    const rows = await w.saved(officer.memberId);
    expect(rows.map((r) => r.name)).toEqual(["Beta", "Gamma"]);
    expect(rows.find((r) => r.name === "Gamma")).toMatchObject({
      id: a.data.id,
    });
    expect(rows.find((r) => r.name === "Gamma")!.filter).toEqual(
      w.filter({ status: [two.id] }),
    );
    expect(rows.find((r) => r.name === "Beta")!.filter).toEqual(
      w.filter({ status: [one.id] }),
    );
    // One entry for creating it and one for this change.
    const entries = (await w.audit()).filter((e) => e.record_id === a.data.id);
    expect(entries.map((e) => e.record_name).sort()).toEqual([
      "Alpha",
      "Gamma",
    ]);
    expect(entries.find((e) => e.record_name === "Gamma")).toMatchObject({
      action: "members.save-filter",
      record_type: "saved-filter",
    });

    // Changing only the case of its own name is not a clash with itself.
    const recased = await w.save(officer, {
      id: a.data.id,
      name: "GAMMA",
      filter: { status: [two.id] },
    });
    expect(recased.ok, JSON.stringify(recased)).toBe(true);
    expect((await w.saved(officer.memberId)).map((r) => r.name)).toEqual([
      "Beta",
      "GAMMA",
    ]);
  });

  it("Confirm an id that is another officer's or that doesn't exist answers not found, the same either way, and changes nothing", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const other = await w.officer("manage-the-roster");
    const type = await w.type("One T");
    const theirs = await w.save(other, {
      name: "Theirs",
      filter: { status: [type.id] },
    });
    const before = await w.saved();
    const entriesBefore = (await w.audit()).length;

    const hers = await w.save(officer, {
      id: theirs.data.id,
      name: "Taken over",
      filter: { status: [] },
    });
    const missing = await w.save(officer, {
      id: randomUUID(),
      name: "Taken over",
      filter: { status: [] },
    });
    expect(hers).toEqual(refused("not-found"));
    expect(missing).toEqual(hers);
    expect(await w.saved()).toEqual(before);
    expect((await w.audit()).length).toBe(entriesBefore);
  });

  it("Confirm renaming a filter to another of the officer's own names, whatever its case, is invalid input under name and changes nothing, while another officer's filter of that name is no clash", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const other = await w.officer("manage-the-roster");
    const a = await w.save(officer, { name: "Alpha", filter: {} });
    const b = await w.save(officer, { name: "Beta", filter: {} });
    await w.save(other, { name: "Delta", filter: {} });
    const before = await w.saved();
    const entriesBefore = (await w.audit()).length;

    const clash = await w.save(officer, {
      id: b.data.id,
      name: "alpha",
      filter: { bounces: true },
    });
    expect(clash.ok).toBe(false);
    expect(clash.error).toBe("invalid-input");
    expect(Object.keys(clash.fieldErrors)).toContain("name");
    expect(await w.saved()).toEqual(before);
    expect((await w.audit()).length).toBe(entriesBefore);

    const fine = await w.save(officer, {
      id: a.data.id,
      name: "Delta",
      filter: {},
    });
    expect(fine.ok, JSON.stringify(fine)).toBe(true);
  });

  it("Confirm a name that is empty, only spaces or over 80 characters is refused as invalid input under name and saves nothing, while 80 characters is fine", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    for (const name of ["", "   ", "x".repeat(81), undefined, 7]) {
      const r = await w.save(officer, { name, filter: w.filter() });
      expect(r.ok, JSON.stringify(name)).toBe(false);
      expect(r.error, JSON.stringify(name)).toBe("invalid-input");
      expect(Object.keys(r.fieldErrors), JSON.stringify(name)).toContain(
        "name",
      );
    }
    expect(await w.saved()).toEqual([]);
    expect(await w.audit()).toEqual([]);

    const longest = await w.save(officer, {
      name: `  ${"x".repeat(80)}  `,
      filter: w.filter(),
    });
    expect(longest.ok, JSON.stringify(longest)).toBe(true);
    expect(longest.data.name).toBe("x".repeat(80));
  });

  it("Confirm a malformed filter, such as an unknown condition, a list that isn't a list of strings, a wrong kind of value or too many choices or rows, is refused as invalid input and saves nothing", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const row = (over: Record<string, unknown> = {}) => ({
      column: "email",
      condition: "contains",
      value: "a",
      ...over,
    });
    const many = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);
    const cases: [string, unknown][] = [
      ["no filter at all", undefined],
      ["null", null],
      ["a string", "status"],
      ["a list", []],
      ["a status that isn't a list", { status: "abc" }],
      ["a status of numbers", { status: [1, 2] }],
      ["a position with a null in it", { position: [null] }],
      ["a PNM class that is an object", { pnmClass: {} }],
      ["a last signed in nobody offers", { signedIn: "yesterday" }],
      ["a last signed in that is a number", { signedIn: 7 }],
      ["bounces as text", { bounces: "yes" }],
      ["two-step off as a number", { twoStepOff: 1 }],
      ["rows that aren't a list", { rows: "email" }],
      [
        "a row with an unknown condition",
        { rows: [row({ condition: "sounds-like" })] },
      ],
      [
        "a row with no column",
        { rows: [{ condition: "contains", value: "a" }] },
      ],
      ["a row with a number for a value", { rows: [row({ value: 5 })] }],
      ["a row that isn't an object", { rows: ["email contains a"] }],
      ["21 rows", { rows: Array.from({ length: 21 }, () => row()) }],
      ["101 statuses", { status: many(101) }],
      ["101 positions", { position: many(101) }],
      ["101 PNM classes", { pnmClass: many(101) }],
    ];
    for (const [label, bad] of cases) {
      const r = await w.save(officer, { name: "Bad", filter: bad });
      expect(r.ok, label).toBe(false);
      expect(r.error, label).toBe("invalid-input");
    }
    expect(await w.saved()).toEqual([]);
    expect(await w.audit()).toEqual([]);
  });

  it("Confirm only someone signed in who manages the roster can save or delete a filter: signed out, a member with no permission, an officer with only another permission and one who lost the permission are all refused and nothing changes, while an admin and the officer who manages the roster are allowed", async () => {
    const w = await world();
    const manager = await w.officer("manage-the-roster");
    const limited = await w.officer("remove-members");
    const plain = { memberId: await w.member() };
    const admin = await w.admin();
    const type = await w.type("One T");
    const input = { name: "Mine", filter: { status: [type.id] } };

    expect(await w.save(null, input)).toEqual(refused("not-signed-in"));
    expect(await w.remove(null, randomUUID())).toEqual(
      refused("not-signed-in"),
    );
    for (const who of [limited, plain]) {
      expect(await w.save(who, input)).toEqual(refused("forbidden"));
    }
    expect(await w.saved()).toEqual([]);
    expect(await w.audit()).toEqual([]);

    // Filters kept from when the officer could manage the roster stay out of reach.
    const kept = await Promise.all(
      [limited, plain].map((who) => w.plant(who.memberId, "Kept", w.filter())),
    );
    for (const [at, who] of [limited, plain].entries()) {
      expect(await w.remove(who, kept[at]!.id)).toEqual(refused("forbidden"));
      expect(
        await w.save(who, { id: kept[at]!.id, name: "Changed", filter: {} }),
      ).toEqual(refused("forbidden"));
    }
    expect((await w.saved()).map((r) => r.name)).toEqual(["Kept", "Kept"]);
    expect(await w.audit()).toEqual([]);

    for (const who of [manager, admin]) {
      const r = await w.save(who, { name: "Allowed", filter: {} });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect((await w.remove(who, r.data.id)).ok).toBe(true);
    }
  });

  it("Confirm both actions answer not found while the member-filters switch is off, saving and deleting nothing, and work once it is on", async () => {
    const w = await world({ filtersOn: false });
    const officer = await w.officer("manage-the-roster");
    const plain = { memberId: await w.member() };
    const type = await w.type("One T");
    const input = { name: "Early", filter: { status: [type.id] } };
    const planted = await w.plant(officer.memberId, "Planted", w.filter());

    for (const who of [officer, plain]) {
      expect(await w.save(who, input)).toEqual(refused("not-found"));
      expect(await w.remove(who, planted.id)).toEqual(refused("not-found"));
    }
    expect((await w.saved()).map((r) => r.name)).toEqual(["Planted"]);
    expect(await w.audit()).toEqual([]);

    await w.setSwitch("member-filters", "everyone");
    expect((await w.save(officer, input)).ok).toBe(true);
    expect((await w.remove(officer, planted.id)).ok).toBe(true);
    expect((await w.saved()).map((r) => r.name)).toEqual(["Early"]);
  });
});

describe("deleting a filter", () => {
  it("Confirm an officer deletes their own filter and only that one, with one audit entry naming it, and a group email that used it is kept with no filter", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const other = await w.officer("manage-the-roster");
    const mine = await w.save(officer, { name: "Juniors", filter: {} });
    const keep = await w.save(officer, { name: "Seniors", filter: {} });
    const theirs = await w.save(other, { name: "Juniors", filter: {} });
    const email = await w.insert(w.s.groupEmails, {
      id: randomUUID(),
      subject: "Hello",
      body: "<p>Hello</p>",
      savedFilterId: mine.data.id,
      recipientCount: 3,
      skippedBounced: 0,
    });

    const result = await w.remove(officer, mine.data.id);
    expect(result.ok, JSON.stringify(result)).toBe(true);

    expect((await w.saved()).map((r) => r.id).sort()).toEqual(
      [keep.data.id, theirs.data.id].sort(),
    );
    const entries = (await w.audit()).filter(
      (e) => e.action === "members.delete-filter",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "members.delete-filter",
      record_type: "saved-filter",
      record_id: mine.data.id,
      record_name: "Juniors",
      actor_member_id: officer.memberId,
    });
    expect(entries[0]!.summary.trim().length).toBeGreaterThan(0);

    const { rows } = await w.client.query(
      "select subject, saved_filter_id from group_emails where id = $1",
      [email.id],
    );
    expect(rows).toEqual([{ subject: "Hello", saved_filter_id: null }]);
  });

  it("Confirm deleting another officer's filter or one that doesn't exist answers not found, the same either way, and deletes nothing", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const other = await w.officer("manage-the-roster");
    const theirs = await w.save(other, { name: "Theirs", filter: {} });
    const before = await w.saved();
    const entriesBefore = (await w.audit()).length;

    const hers = await w.remove(officer, theirs.data.id);
    const missing = await w.remove(officer, randomUUID());
    expect(hers).toEqual(refused("not-found"));
    expect(missing).toEqual(hers);
    expect(await w.saved()).toEqual(before);
    expect((await w.audit()).length).toBe(entriesBefore);
  });
});

describe("listing saved filters", () => {
  it("Confirm an officer is listed their own filters only, as id, name and filter, ordered by name ignoring case", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const other = await w.officer("manage-the-roster");
    const type = await w.type("One T");
    const names = ["bravo", "Charlie", "Alpha", "alpine"];
    const made: Record<string, string> = {};
    for (const name of names) {
      made[name] = (
        await w.save(officer, { name, filter: { status: [type.id] } })
      ).data.id;
    }
    await w.save(other, { name: "Aardvark", filter: {} });
    const { listSavedFilters } = await load("server/members/saved-filters.ts");

    const listed = await listSavedFilters(
      w.db,
      await w.accessOf(officer.memberId),
    );
    expect(listed).toEqual(
      ["Alpha", "alpine", "bravo", "Charlie"].map((name) => ({
        id: made[name],
        name,
        filter: w.filter({ status: [type.id] }),
      })),
    );
    expect(
      await listSavedFilters(w.db, await w.accessOf(other.memberId)),
    ).toHaveLength(1);
  });

  it("Confirm someone who can't manage the roster is listed no filters, even ones they have kept, and the list doesn't depend on the member-filters switch", async () => {
    const w = await world({ filtersOn: false });
    const manager = await w.officer("manage-the-roster");
    const limited = await w.officer("remove-members");
    const plain = { memberId: await w.member() };
    await w.plant(manager.memberId, "Mine", w.filter());
    for (const who of [limited, plain]) {
      await w.plant(who.memberId, "Kept", w.filter());
    }
    const { listSavedFilters } = await load("server/members/saved-filters.ts");

    for (const who of [limited, plain]) {
      expect(
        await listSavedFilters(w.db, await w.accessOf(who.memberId)),
      ).toEqual([]);
    }
    const listed = await listSavedFilters(
      w.db,
      await w.accessOf(manager.memberId),
    );
    expect(listed.map((f: { name: string }) => f.name)).toEqual(["Mine"]);
  });

  it("Confirm the officer table loads the officer's own saved filters from saved_filters, as id, name and filter, ordered by name ignoring case", async () => {
    const w = await world();
    const officer = await w.officer("manage-the-roster");
    const other = await w.officer("manage-the-roster");
    const type = await w.type("One T");
    const zed = await w.plant(
      officer.memberId,
      "zed",
      w.filter({ status: [type.id] }),
    );
    const alpha = await w.plant(
      officer.memberId,
      "Alpha",
      w.filter({ bounces: true }),
    );
    await w.plant(other.memberId, "Aardvark", w.filter());

    const { loaded } = await w.table(officer.memberId);
    expect(loaded.filters).toEqual([
      { id: alpha.id, name: "Alpha", filter: w.filter({ bounces: true }) },
      { id: zed.id, name: "zed", filter: w.filter({ status: [type.id] }) },
    ]);
  });
});

describe("the officer table's own saves", () => {
  it("Confirm saving the table's columns and rows per page still works with the member-filters switch off, and a filter in the same input saves nothing", async () => {
    const w = await world({ filtersOn: false });
    const officer = await w.officer("manage-the-roster");
    const { saveOfficerTableView } = await load(
      "server/actions/officer-table.ts",
    );

    const r = await saveOfficerTableView(w.db, officer, {
      columns: ["email", "phone"],
      rowsPerPage: "100",
      filter: { name: "Old way", filter: w.filter({ bounces: true }) },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { rows } = await w.client.query(
      "select columns, rows_per_page from officer_table_views where member_id = $1",
      [officer.memberId],
    );
    expect(rows).toEqual([
      { columns: ["email", "phone"], rows_per_page: "100" },
    ]);
    expect(await w.saved()).toEqual([]);

    // On its own, a filter changes nothing at all.
    const alone = await saveOfficerTableView(w.db, officer, {
      filter: { name: "Old way", filter: w.filter({ bounces: true }) },
    });
    expect(alone.ok, JSON.stringify(alone)).toBe(true);
    expect(await w.saved()).toEqual([]);
  });

  it("Confirm saving the table's view stays behind the roster switch alone: off, it answers not found whatever the member-filters switch says", async () => {
    const w = await world({ rosterOn: false });
    const officer = await w.officer("manage-the-roster");
    const { saveOfficerTableView } = await load(
      "server/actions/officer-table.ts",
    );
    expect(
      await saveOfficerTableView(w.db, officer, { rowsPerPage: "25" }),
    ).toEqual(refused("not-found"));
    await w.setSwitch("roster", "everyone");
    expect(
      (await saveOfficerTableView(w.db, officer, { rowsPerPage: "25" })).ok,
    ).toBe(true);
  });
});

describe("using a saved filter: filterMembers", () => {
  /**
   * Members that tell the filters apart: status, class, positions, sign-ins,
   * two-step, bounces, an email, a phone and four profile fields (one the
   * officer without "Manage the roster" can't see).
   */
  async function matrix(w: World) {
    const [t1, t2] = [await w.type("Pledge T"), await w.type("Brother T")];
    const [chair, vice] = [
      await w.position("Chair T"),
      await w.position("Vice T"),
    ];
    const major = await w.field("Major", "short-text", "everyone");
    const house = await w.field("House", "choice", "everyone", ["Red", "Blue"]);
    const joined = await w.field("Joined", "date", "everyone");
    const secret = await w.field("Secret", "short-text", "private");
    const [manager, limited] = [
      await w.officer("manage-the-roster"),
      await w.officer("remove-members"),
    ];
    // In the table's order (by first name): Abe, Bea, Cal, Dee, Eli, Fay.
    const abe = await w.member({
      firstName: "Abe",
      lastName: "Matrix",
      type: t1.id,
      sinceLastTerm: true,
      positions: [chair.id],
      account: { signedInAt: daysAgo(3), twoStep: true },
      extra: {
        email: "abe@example.test",
        phone: "555-0101",
        birthdayMonth: 3,
        birthdayDay: 9,
      },
      answers: {
        [major.id]: "Biology",
        [house.id]: "Red",
        [joined.id]: "2027-02-01",
        [secret.id]: "Yes",
      },
    });
    const bea = await w.member({
      firstName: "Bea",
      lastName: "Matrix",
      type: t1.id,
      account: { signedInAt: daysAgo(20), twoStep: false },
      extra: { email: "bea@example.test", emailBouncedAt: daysAgo(2) },
      answers: {
        [major.id]: "History",
        [house.id]: "Blue",
        [joined.id]: "2026-06-15",
        [secret.id]: "No",
      },
    });
    const cal = await w.member({
      firstName: "Cal",
      lastName: "Matrix",
      type: t2.id,
      positions: [chair.id, vice.id],
      account: { signedInAt: daysAgo(90), twoStep: true },
      extra: { email: "cal@example.test", phone: "555-0103" },
      answers: { [major.id]: "Biology", [secret.id]: "Yes" },
    });
    const dee = await w.member({
      firstName: "Dee",
      lastName: "Matrix",
      type: t2.id,
      extra: { email: null },
      answers: { [house.id]: "Red" },
    });
    const eli = await w.member({
      firstName: "Eli",
      lastName: "Matrix",
      positions: [vice.id],
      account: { signedInAt: daysAgo(40), twoStep: false },
      extra: { email: "eli@example.test", emailBouncedAt: daysAgo(30) },
    });
    const fay = await w.member({
      firstName: "Fay",
      lastName: "Matrix",
      type: t1.id,
      sinceLastTerm: true,
      account: { signedInAt: daysAgo(6), twoStep: true },
      extra: { phone: "555-0106" },
      answers: { [joined.id]: "2027-02-09" },
    });
    // Removed from the chapter: not on the table, so in no result.
    const gus = await w.member({
      firstName: "Gus",
      lastName: "Matrix",
      type: t1.id,
      extra: { removedAt: daysAgo(5) },
    });
    return {
      t1,
      t2,
      chair,
      vice,
      major,
      house,
      joined,
      secret,
      manager,
      limited,
      abe,
      bea,
      cal,
      dee,
      eli,
      fay,
      gus,
    };
  }

  const row = (column: string, condition: string, value = "") => ({
    column,
    condition,
    value,
  });

  it("Confirm for every kind of filter the table builds, filterMembers returns the members the officer table shows for it, in the table's order, for an officer who manages the roster and one who doesn't", async () => {
    const w = await world();
    const m = await matrix(w);
    const filters: [string, Record<string, unknown>][] = [
      ["nothing", {}],
      ["one status", { status: [m.t1.id] }],
      ["two statuses", { status: [m.t1.id, m.t2.id] }],
      ["a position", { position: [m.chair.id] }],
      ["either position", { position: [m.chair.id, m.vice.id] }],
      ["a PNM class", { pnmClass: ["Fall 2026"] }],
      ["a class no one is in", { pnmClass: ["Fall 2020"] }],
      [
        "status, position and class together",
        { status: [m.t1.id], position: [m.chair.id], pnmClass: ["Fall 2026"] },
      ],
      ["signed in the last 7 days", { signedIn: "7" }],
      ["signed in the last 30 days", { signedIn: "30" }],
      ["not signed in the last 30 days", { signedIn: "not-30" }],
      ["never signed in", { signedIn: "never" }],
      ["email bounces", { bounces: true }],
      ["two-step sign-in off", { twoStepOff: true }],
      ["email contains", { rows: [row("email", "contains", "EA@")] }],
      ["name contains", { rows: [row("name", "contains", "ay")] }],
      ["phone is", { rows: [row("phone", "is", "555-0101")] }],
      ["phone is empty", { rows: [row("phone", "empty")] }],
      ["phone isn't empty", { rows: [row("phone", "not-empty")] }],
      [
        "email isn't a value",
        { rows: [row("email", "isnt", "abe@example.test")] },
      ],
      ["a text field is", { rows: [row(m.major.id, "is", "biology")] }],
      ["a choice field isn't", { rows: [row(m.house.id, "isnt", "Red")] }],
      [
        "a date field before",
        { rows: [row(m.joined.id, "before", "2027-02-05")] },
      ],
      [
        "a date field after",
        { rows: [row(m.joined.id, "after", "2027-02-05")] },
      ],
      [
        "a date field in the last 30 days",
        { rows: [row(m.joined.id, "last-30")] },
      ],
      [
        "last signed in before a day",
        { rows: [row("last-signed-in", "before", "2027-01-20")] },
      ],
      [
        "last signed in after a day",
        { rows: [row("last-signed-in", "after", "2027-02-01")] },
      ],
      [
        "last signed in within 30 days",
        { rows: [row("last-signed-in", "last-30")] },
      ],
      ["a birthday", { rows: [row("birthday", "is", "03-09")] }],
      ["holding a position", { rows: [row("position", "is", m.vice.id)] }],
      [
        "not holding a position",
        { rows: [row("position", "isnt", m.chair.id)] },
      ],
      ["a status as a row", { rows: [row("status", "is", m.t2.id)] }],
      ["a private field", { rows: [row(m.secret.id, "is", "Yes")] }],
      ["two-step as a row", { rows: [row("two-step", "is", "off")] }],
      ["bounces as a row", { rows: [row("email-bounces", "is", "yes")] }],
      [
        "a column that doesn't exist",
        { rows: [row("no-such-column", "is", "x")] },
      ],
      ["a row not filled in yet", { rows: [row("email", "contains", "")] }],
      [
        "everything at once",
        {
          status: [m.t1.id],
          signedIn: "30",
          rows: [row("email", "not-empty"), row(m.major.id, "contains", "o")],
        },
      ],
    ];

    for (const [who, officer] of [
      ["an officer who manages the roster", m.manager],
      ["an officer who doesn't", m.limited],
    ] as const) {
      const { shows } = await w.table(officer.memberId);
      for (const [label, f] of filters) {
        expect(
          await w.filterMembers(officer.memberId, f),
          `${who}: ${label}`,
        ).toEqual(shows(f));
      }
    }

    // The filters above aren't all alike: some narrow the list, some empty it.
    const everyone = await w.filterMembers(m.manager.memberId, {});
    expect(everyone).toHaveLength(
      (await w.table(m.manager.memberId)).loaded.members.length,
    );
    expect(everyone).not.toContain(m.gus);
    const manager = (f: Record<string, unknown>) =>
      w.filterMembers(m.manager.memberId, f);
    expect(await manager({ status: [m.t1.id] })).toEqual([m.abe, m.bea, m.fay]);
    expect(await manager({ pnmClass: ["Fall 2026"] })).toEqual([m.abe, m.fay]);
    expect(await manager({ position: [m.chair.id] })).toEqual([m.abe, m.cal]);
    expect(await manager({ signedIn: "never" })).toContain(m.dee);
    expect(await manager({ rows: [row(m.secret.id, "is", "Yes")] })).toEqual([
      m.abe,
      m.cal,
    ]);
    expect(await manager({ bounces: true })).toEqual([m.bea, m.eli]);
  }, 120_000);

  it("Confirm a column or profile field the officer may not see can't narrow the result and tells them nothing: a filter on it matches no one for them, and on bounces or two-step only for an officer who manages the roster", async () => {
    const w = await world();
    const m = await matrix(w);
    const named = [m.abe, m.bea, m.cal, m.dee, m.eli, m.fay];
    // The two officers have no account, so they'd show in "two-step off" too.
    const among = async (memberId: string, f: Record<string, unknown>) =>
      (await w.filterMembers(memberId, f)).filter((id) => named.includes(id));
    const limited = (f: Record<string, unknown>) =>
      among(m.limited.memberId, f);
    const manager = (f: Record<string, unknown>) =>
      among(m.manager.memberId, f);

    for (const [label, f] of [
      ["a private field", { rows: [row(m.secret.id, "is", "Yes")] }],
      ["a private field that is empty", { rows: [row(m.secret.id, "empty")] }],
      ["two-step as a row", { rows: [row("two-step", "is", "off")] }],
      ["bounces as a row", { rows: [row("email-bounces", "is", "yes")] }],
      ["the bounces filter", { bounces: true }],
      ["the two-step off filter", { twoStepOff: true }],
    ] as const) {
      expect(await limited(f), `limited officer: ${label}`).toEqual([]);
      expect((await manager(f)).length, `manager: ${label}`).toBeGreaterThan(0);
    }
    expect(await manager({ bounces: true })).toEqual([m.bea, m.eli]);
    expect(await manager({ twoStepOff: true })).toEqual([m.bea, m.dee, m.eli]);
  }, 120_000);

  it("Confirm a filter saved with the action and read back with listSavedFilters gives, through filterMembers, the members the table shows for it, whatever it filters on", async () => {
    const w = await world();
    const m = await matrix(w);
    const { listSavedFilters } = await load("server/members/saved-filters.ts");
    const cases: Record<string, Record<string, unknown>> = {
      "One status": { status: [m.t1.id] },
      "One class": { pnmClass: ["Fall 2026"] },
      "A position": { position: [m.chair.id, m.vice.id] },
      "Gone quiet": { signedIn: "not-30" },
      "A column": { rows: [row("email", "contains", "bea")] },
      "A field": { rows: [row(m.major.id, "is", "Biology")] },
      Everything: { status: [m.t1.id], position: [m.chair.id], signedIn: "7" },
    };
    for (const [name, filter] of Object.entries(cases)) {
      const r = await w.save(m.manager, { name, filter });
      expect(r.ok, `${name}: ${JSON.stringify(r)}`).toBe(true);
    }
    const { shows } = await w.table(m.manager.memberId);
    const access = await w.accessOf(m.manager.memberId);
    const listed = await listSavedFilters(w.db, access);
    expect(listed.map((f: { name: string }) => f.name)).toEqual(
      Object.keys(cases).sort((a, b) => a.localeCompare(b)),
    );
    const { filterMembers } = await load("server/members/filter-members.ts");
    for (const saved of listed) {
      expect(
        await filterMembers(w.db, access, saved.filter),
        saved.name,
      ).toEqual(shows(cases[saved.name]!));
    }
    expect(await filterMembers(w.db, access, listed[0].filter)).not.toEqual(
      await filterMembers(w.db, access, listed[3].filter),
    );
  }, 120_000);

  it("Confirm a partial filter is merged into the empty one, so an empty filter returns everyone the table shows and leaving keys out is the same as turning them off", async () => {
    const w = await world();
    const m = await matrix(w);
    const { shows } = await w.table(m.manager.memberId);
    expect(await w.filterMembers(m.manager.memberId, {})).toEqual(shows({}));
    expect(
      await w.filterMembers(m.manager.memberId, { status: [m.t2.id] }),
    ).toEqual(
      await w.filterMembers(
        m.manager.memberId,
        w.filter({ status: [m.t2.id] }),
      ),
    );
    expect(
      await w.filterMembers(m.manager.memberId, { status: [m.t2.id] }),
    ).toEqual([m.cal, m.dee]);
  }, 120_000);

  it("Confirm the result is in the table's name order, by the name shown and then last name, not the order members were added", async () => {
    const w = await world();
    const manager = await w.officer("manage-the-roster");
    const type = await w.type("Order T");
    const mia = await w.member({
      firstName: "Mia",
      lastName: "Order",
      type: type.id,
    });
    const zane = await w.member({
      firstName: "Zane",
      lastName: "Order",
      type: type.id,
    });
    const young = await w.member({
      firstName: "Kay",
      lastName: "Young",
      type: type.id,
    });
    const abby = await w.member({
      firstName: "Zelda",
      lastName: "Order",
      type: type.id,
      extra: { preferredFirstName: "Abby" },
    });
    const adams = await w.member({
      firstName: "Kay",
      lastName: "Adams",
      type: type.id,
    });
    expect(
      await w.filterMembers(manager.memberId, { status: [type.id] }),
    ).toEqual([abby, adams, young, mia, zane]);
  });

  it("Confirm an access that can't open the officer table gets no one, while each of the five permissions that can open it gets everyone the table shows, and the member-filters switch makes no difference", async () => {
    const w = await world({ filtersOn: false });
    const type = await w.type("Open T");
    await w.member({ type: type.id });
    await w.member({ type: type.id });
    const plain = { memberId: await w.member() };
    const reports = await w.officer("view-reports");
    expect(await w.filterMembers(plain.memberId, {})).toEqual([]);
    expect(
      await w.filterMembers(plain.memberId, { status: [type.id] }),
    ).toEqual([]);
    expect(await w.filterMembers(reports.memberId, {})).toEqual([]);

    for (const permission of [
      "invite-and-import-members",
      "manage-the-roster",
      "remove-members",
      "delete-an-account",
      "change-a-members-status",
    ]) {
      const officer = await w.officer(permission);
      const { shows } = await w.table(officer.memberId);
      const got = await w.filterMembers(officer.memberId, {
        status: [type.id],
      });
      expect(got, permission).toEqual(shows({ status: [type.id] }));
      expect(got, permission).toHaveLength(2);
    }
  }, 120_000);
});
