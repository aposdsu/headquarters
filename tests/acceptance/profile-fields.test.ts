// Acceptance tests for profile fields, server side: the built-in fields a
// new chapter starts with, the four actions that manage the chapter's own
// fields, who may read each answer, who may edit it, the member's own choice of
// who sees an answer, the list onboarding asks from, and the limit on a
// long-text answer, on Edit profile and in onboarding. Vitest + PGlite. The
// screens are in profile-fields.spec.ts (Playwright).
//
// The interface these tests build to:
//   migration           creates the built-in fields (below); members have no
//                       APOonline ID column (none in the schema whose name contains "apoonline")
//   server/profile-fields.ts
//     listProfileFields(db)  every field in the order profiles show them:
//                       { id, key, name, kind, options, builtIn, visibility,
//                         audience, whoDecides, whoEdits, askDuringOnboarding }
//                       key: a stable word for a built-in ("name", "pronouns",
//                         "phone", "email", "birthday", "birth-year",
//                         "home-address", "national-id", "graduation-class",
//                         "nickname", "suffix", "maiden-name",
//                         "chapter-id-number", "registered-on-apoonline"), null
//                         for the chapter's own. The day someone last signed in
//                         to APOonline ("last-signed-in-apoonline") is still
//                         stored, but is not one of these: nothing lists it
//                       kind: "short-text" | "paragraph" | "date" | "choice"
//                       options: string[] (a choice's list, else [])
//                       visibility: "everyone" | "some" | "officers" | "private"
//                       audience: { accountTypeIds, groupIds, positionIds }
//                         (all [] unless visibility is "some")
//                       whoDecides: "chapter" | "member"
//                       whoEdits: "member-and-officers" | "only-officers"
//     listOnboardingFields(db)  the fields onboarding asks for, same shape and
//                       order: the built-in Name, Contact phone and Contact email
//                       always, then the chapter's fields with
//                       askDuringOnboarding on
//     readProfileFields(db, viewerId, memberId)  the fields the viewer may see
//                       on that member's profile, in order:
//                       { id, key, name, kind, value } with value a string or
//                       null. A field the viewer may not see is not in the
//                       list at all.
//   server/actions/profile-fields.ts   addProfileField, editProfileField,
//                       moveProfileField({ id, direction: "up" | "down" }),
//                       deleteProfileField({ id }). Permission
//                       "change-chapter-settings", behind "roster", audit
//                       recordType "profile-field". add and edit take { id?,
//                       name, kind, options?, visibility, audience?, whoDecides,
//                       whoEdits, askDuringOnboarding }. Data: { id, name }
//                       (delete: { id, name, answerCount }).
//   server/actions/members.ts   saveProfileAnswers ("members.saveProfileAnswers"):
//                       { memberId, answers?: { [fieldId]: string | null },
//                         visibility?: { [fieldId]: "everyone" | "officers" |
//                         "only-me" } }. For the member themself or someone with
//                       "manage-the-roster", behind "roster", one audit entry
//                       (recordType "member", recordId the member's id).
//
// Starting settings, kind and who edits the built-ins, in this order (the
// first nine, then the ones taken from APOonline in any order):
//   Name, Contact phone, Contact email: everyone, chapter decides, onboarding
//   Pronouns, Birthday, Graduation class, Nickname, Suffix: everyone, member
//   Birth year, Home address: private, member
//   National ID, Chapter ID number, Registered: officers, chapter
//   Maiden name: officers, member
//   The member and officers edit all of them but Registered, which nobody
//   edits: the import fills it.
//
// An officer here is someone holding a position in the executive board group
// this term. "Officers who manage the roster" hold "manage-the-roster" and see
// every field whatever its setting.
//
// Terms (the chapter's time zone is America/Los_Angeles):
//   last term    2026-08-24 .. 2026-12-18
//   current term 2027-01-19 .. 2027-05-14
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  client: {
    query: (
      sql: string,
      params?: unknown[],
    ) => Promise<{ rows: Record<string, unknown>[] }>;
  };
  close: () => Promise<void>;
};

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");

type Field = {
  id: string;
  key: string | null;
  name: string;
  kind: string;
  options: string[];
  builtIn: boolean;
  visibility: string;
  audience: {
    accountTypeIds: string[];
    groupIds: string[];
    positionIds: string[];
  };
  whoDecides: string;
  whoEdits: string;
  askDuringOnboarding: boolean;
};
type Shown = {
  id: string;
  key: string | null;
  name: string;
  kind: string;
  value: string | null;
};

const BUILT_IN_STARTS: [
  key: string,
  name: string | RegExp,
  visibility: string,
  whoDecides: string,
  onboarding: boolean,
][] = [
  ["name", "Name", "everyone", "chapter", true],
  ["pronouns", "Pronouns", "everyone", "member", false],
  ["phone", "Contact phone", "everyone", "chapter", true],
  ["email", "Contact email", "everyone", "chapter", true],
  ["birthday", /^Birthday/, "everyone", "member", false],
  ["birth-year", "Birth year", "private", "member", false],
  ["home-address", "Home address", "private", "member", false],
  ["national-id", "National ID", "officers", "chapter", false],
  ["graduation-class", "Graduation class", "everyone", "member", false],
  ["nickname", "Nickname", "everyone", "member", false],
  ["suffix", "Suffix", "everyone", "member", false],
  ["maiden-name", "Maiden name", "officers", "member", false],
  ["chapter-id-number", "Chapter ID number", "officers", "chapter", false],
  ["registered-on-apoonline", "Registered", "officers", "chapter", false],
];

async function world(real?: Opened) {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = real ?? (await createTestDb());
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const active = await insert(s.accountTypes, { name: "Active" });
  const alumni = await insert(s.accountTypes, { name: "Alumni" });
  const board = await insert(s.groups, {
    name: "Executive Board",
    isExecutiveBoard: true,
  });
  const service = await insert(s.groups, { name: "Service Committee" });
  const president = await insert(s.positions, {
    groupId: board.id,
    name: "President",
  });
  const chair = await insert(s.positions, {
    groupId: service.id,
    name: "Service Chair",
  });

  let n = 0;
  const member = (accountTypeId?: string) =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    }).then(async (m) => {
      if (accountTypeId) {
        await insert(s.memberAccountTypes, {
          memberId: m.id,
          termId: current.id,
          accountTypeId,
        });
      }
      return m;
    });
  const hold = (memberId: string, positionId: string) =>
    db
      .insert(s.positionHolders)
      .values({ memberId, positionId, termId: current.id });
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: current.id,
      memberId: m.id,
    });
    return m;
  };
  await insert(s.featureSwitches, { name: "roster", state: "everyone" });

  const fields = await load("@root/server/profile-fields.ts");
  const fieldActions = await load("@root/server/actions/profile-fields.ts");
  const { saveProfileAnswers } = await load("@root/server/actions/members.ts");

  const admin = await grantedOnly("change-chapter-settings");
  const adminActor = { memberId: admin.id };
  const list = async () => (await fields.listProfileFields(t.db)) as Field[];
  const byKey = async (key: string) =>
    (await list()).find((f) => f.key === key)!;
  const byName = async (name: string) =>
    (await list()).find((f) => f.name === name)!;

  const base = {
    kind: "short-text",
    options: [],
    visibility: "everyone",
    whoDecides: "chapter",
    whoEdits: "member-and-officers",
    askDuringOnboarding: false,
  };
  /** Adds a chapter field and returns it as listed. */
  const add = async (name: string, extra: Record<string, unknown> = {}) => {
    const r = await fieldActions.addProfileField(t.db, adminActor, {
      name,
      ...base,
      ...extra,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return byName(name);
  };

  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as {
      id: string;
      actorMemberId: string | null;
      action: string;
      summary: string;
      recordType: string;
      recordId: string;
      recordName: string;
    }[];
  const audited = async (fn: () => Promise<unknown>) => {
    const before = new Set((await auditRows()).map((r) => r.id));
    await fn();
    return (await auditRows()).filter((r) => !before.has(r.id));
  };

  /** What `viewer` sees of `of`'s profile, by field name. */
  const shown = async (viewerId: string, ofId: string) =>
    (await fields.readProfileFields(t.db, viewerId, ofId)) as Shown[];
  const sees = async (viewerId: string, ofId: string, name: string) =>
    (await shown(viewerId, ofId)).some((f) => f.name === name);
  const save = (
    actorId: string | null,
    memberId: string,
    extra: Record<string, unknown>,
  ) =>
    saveProfileAnswers(t.db, actorId ? { memberId: actorId } : null, {
      memberId,
      ...extra,
    });

  return {
    ...t,
    s,
    insert,
    current,
    types: { active, alumni },
    positions: { president, chair },
    groups: { board, service },
    member,
    hold,
    grantedOnly,
    admin,
    adminActor,
    fields,
    fieldActions,
    list,
    byKey,
    byName,
    add,
    auditRows,
    audited,
    shown,
    sees,
    save,
    base,
  };
}

describe("The built-in fields", () => {
  it("Confirm a new chapter lists Name, Pronouns, Contact phone, Contact email, Birthday, Birth year, Home address, National ID and Graduation class first, then the fields taken from APOonline, all built in", async () => {
    const w = await world();
    const all = await w.list();
    const names = all.map((f) => f.name);
    expect(names.slice(0, 9)).toEqual([
      "Name",
      "Pronouns",
      "Contact phone",
      "Contact email",
      expect.stringMatching(/^Birthday/),
      "Birth year",
      "Home address",
      "National ID",
      "Graduation class",
    ]);
    expect(names.slice(9).sort()).toEqual(
      [
        "Chapter ID number",
        "Maiden name",
        "Nickname",
        "Registered",
        "Suffix",
      ].sort(),
    );
    expect(all).toHaveLength(14);
    for (const f of all) expect(f.builtIn, f.name).toBe(true);
    expect(names.some((n) => /APOonline ID/i.test(n))).toBe(false);
  });

  it("Confirm each built-in field starts with its visibility, who decides, who edits it and whether onboarding asks for it", async () => {
    const w = await world();
    for (const [
      key,
      name,
      visibility,
      whoDecides,
      onboarding,
    ] of BUILT_IN_STARTS) {
      const f = await w.byKey(key);
      expect(f, key).toBeTruthy();
      if (typeof name === "string") expect(f.name).toBe(name);
      else expect(f.name).toMatch(name);
      expect(f.visibility, `${key} visibility`).toBe(visibility);
      expect(f.whoDecides, `${key} who decides`).toBe(whoDecides);
      expect(f.askDuringOnboarding, `${key} onboarding`).toBe(onboarding);
      const apoDate = key.endsWith("-apoonline");
      if (!apoDate) {
        expect(f.whoEdits, `${key} who edits`).toBe("member-and-officers");
      }
    }
    expect((await w.byKey("graduation-class")).kind).toBe("choice");
    expect((await w.byKey("national-id")).kind).toBe("short-text");
    expect((await w.byKey("registered-on-apoonline")).kind).toBe("date");
    expect(await w.byKey("last-signed-in-apoonline")).toBeFalsy();
  });

  it("Confirm members have no APOonline ID column and no profile field for one", async () => {
    const w = await world();
    const cols = await w.db.$client.query(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'members' and column_name ilike '%apoonline%'",
    );
    expect(cols.rows).toEqual([]);
    const names = (await w.list()).map((f) => f.name);
    expect(names.join("|")).not.toMatch(/APOonline ID/i);
  });

  it("Confirm built-in fields can't be renamed, deleted or moved, and Name's settings can't change, but another built-in's visibility can", async () => {
    const w = await world();
    const { editProfileField, moveProfileField, deleteProfileField } =
      w.fieldActions;
    const pronouns = await w.byKey("pronouns");

    expect(
      (
        await editProfileField(w.db, w.adminActor, {
          ...pronouns,
          name: "Pronouns!",
        })
      ).ok,
    ).toBe(false);
    expect(
      (await deleteProfileField(w.db, w.adminActor, { id: pronouns.id })).ok,
    ).toBe(false);
    expect(
      (
        await moveProfileField(w.db, w.adminActor, {
          id: pronouns.id,
          direction: "down",
        })
      ).ok,
    ).toBe(false);

    const name = await w.byKey("name");
    expect(
      (
        await editProfileField(w.db, w.adminActor, {
          ...name,
          visibility: "officers",
        })
      ).ok,
    ).toBe(false);
    expect((await w.byKey("name")).visibility).toBe("everyone");

    const ok = await editProfileField(w.db, w.adminActor, {
      ...pronouns,
      visibility: "officers",
    });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect((await w.byKey("pronouns")).visibility).toBe("officers");
    expect((await w.list()).map((f) => f.key).slice(0, 3)).toEqual([
      "name",
      "pronouns",
      "phone",
    ]);
  });

  it("Confirm onboarding always asks for Name, Contact phone and Contact email, and that can't be turned off", async () => {
    const w = await world();
    const asked = await w.fields.listOnboardingFields(w.db);
    expect(asked.map((f: Field) => f.key)).toEqual(["name", "phone", "email"]);
    const phone = await w.byKey("phone");
    const r = await w.fieldActions.editProfileField(w.db, w.adminActor, {
      ...phone,
      askDuringOnboarding: false,
    });
    expect(r.ok).toBe(false);
    expect(
      (await w.fields.listOnboardingFields(w.db)).map((f: Field) => f.key),
    ).toEqual(["name", "phone", "email"]);
  });
});

describe("Managing the chapter's fields", () => {
  it("Confirm an admin adds a field with its kind, who sees it, who decides and who edits it, after the built-in fields, with one audit entry", async () => {
    const w = await world();
    const entries = await w.audited(() =>
      w.fieldActions.addProfileField(w.db, w.adminActor, {
        ...w.base,
        name: "Major",
        visibility: "some",
        audience: {
          accountTypeIds: [w.types.active.id],
          groupIds: [w.groups.service.id],
          positionIds: [w.positions.president.id],
        },
        whoDecides: "member",
        whoEdits: "only-officers",
        askDuringOnboarding: true,
      }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorMemberId: w.admin.id,
      recordType: "profile-field",
      recordName: "Major",
    });
    const all = await w.list();
    const major = all[all.length - 1]!;
    expect(major).toMatchObject({
      name: "Major",
      key: null,
      builtIn: false,
      kind: "short-text",
      visibility: "some",
      whoDecides: "member",
      whoEdits: "only-officers",
      askDuringOnboarding: true,
    });
    expect(major.audience).toEqual({
      accountTypeIds: [w.types.active.id],
      groupIds: [w.groups.service.id],
      positionIds: [w.positions.president.id],
    });
    expect(entries[0]!.recordId).toBe(major.id);
  });

  it("Confirm a choice field keeps its options in order, and a field with no name is refused with the screen's message and nothing is audited", async () => {
    const w = await world();
    const f = await w.add("Dorm", {
      kind: "choice",
      options: ["North", "South", "Off campus"],
    });
    expect(f.kind).toBe("choice");
    expect(f.options).toEqual(["North", "South", "Off campus"]);

    const audit = (await w.auditRows()).length;
    const bad = await w.fieldActions.addProfileField(w.db, w.adminActor, {
      ...w.base,
      name: "   ",
    });
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe("invalid-input");
    expect(bad.fieldErrors.name).toContain("Give the field a name.");
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm adding, editing, moving and deleting a field need Change chapter settings, and a member without it changes nothing", async () => {
    const w = await world();
    const f = await w.add("Major");
    const nobody = await w.member();
    const manager = await w.grantedOnly("manage-the-roster");
    const audit = (await w.auditRows()).length;
    const before = (await w.list()).length;
    for (const actor of [{ memberId: nobody.id }, { memberId: manager.id }]) {
      const results = [
        await w.fieldActions.addProfileField(w.db, actor, {
          ...w.base,
          name: "Hobby",
        }),
        await w.fieldActions.editProfileField(w.db, actor, {
          ...f,
          name: "Minor",
        }),
        await w.fieldActions.moveProfileField(w.db, actor, {
          id: f.id,
          direction: "up",
        }),
        await w.fieldActions.deleteProfileField(w.db, actor, { id: f.id }),
      ];
      for (const r of results)
        expect(r).toMatchObject({ ok: false, error: "forbidden" });
    }
    const signedOut = await w.fieldActions.deleteProfileField(w.db, null, {
      id: f.id,
    });
    expect(signedOut).toMatchObject({ ok: false, error: "not-signed-in" });
    expect(await w.list()).toHaveLength(before);
    expect((await w.byName("Major")).id).toBe(f.id);
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm editing a chapter field changes it with one audit entry, and a field can move up and down among the chapter's own fields but never above the built-in ones", async () => {
    const w = await world();
    const a = await w.add("Alpha");
    const b = await w.add("Beta");
    const entries = await w.audited(() =>
      w.fieldActions.editProfileField(w.db, w.adminActor, {
        ...b,
        name: "Beta two",
        visibility: "private",
        whoEdits: "only-officers",
      }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      recordType: "profile-field",
      recordId: b.id,
    });
    expect(await w.byName("Beta two")).toMatchObject({
      visibility: "private",
      whoEdits: "only-officers",
    });

    const tail = async () => (await w.list()).slice(14).map((f) => f.name);
    expect(await tail()).toEqual(["Alpha", "Beta two"]);
    const moved = await w.audited(() =>
      w.fieldActions.moveProfileField(w.db, w.adminActor, {
        id: b.id,
        direction: "up",
      }),
    );
    expect(moved).toHaveLength(1);
    expect(await tail()).toEqual(["Beta two", "Alpha"]);
    await w.fieldActions.moveProfileField(w.db, w.adminActor, {
      id: b.id,
      direction: "up",
    });
    expect((await w.list()).slice(0, 14).every((f) => f.builtIn)).toBe(true);
    expect(await tail()).toEqual(["Beta two", "Alpha"]);
    await w.fieldActions.moveProfileField(w.db, w.adminActor, {
      id: a.id,
      direction: "up",
    });
    expect(await tail()).toEqual(["Alpha", "Beta two"]);
  });

  it("Confirm deleting a field takes it off every profile and deletes the answers, saying how many members gave one, with one audit entry", async () => {
    const w = await world();
    const f = await w.add("Major", { visibility: "everyone" });
    const m1 = await w.member();
    const m2 = await w.member();
    const m3 = await w.member();
    for (const m of [m1, m2]) {
      const r = await w.save(m.id, m.id, { answers: { [f.id]: "Biology" } });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect(await w.sees(m3.id, m1.id, "Major")).toBe(true);

    const entries = await w.audited(async () => {
      const r = await w.fieldActions.deleteProfileField(w.db, w.adminActor, {
        id: f.id,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.data).toMatchObject({ id: f.id, name: "Major", answerCount: 2 });
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      recordType: "profile-field",
      recordId: f.id,
      recordName: "Major",
    });
    expect((await w.list()).some((x) => x.id === f.id)).toBe(false);
    expect(await w.sees(m3.id, m1.id, "Major")).toBe(false);
  });
});

describe("Moving the chapter's fields", () => {
  it('Confirm moving the first of the chapter\'s fields up is refused with "It\'s already first.", and the last down with "It\'s already last.", changing nothing', async () => {
    const w = await world();
    const a = await w.add("Alpha");
    const b = await w.add("Beta");
    const before = (await w.list()).map((f) => f.name);

    const up = await w.fieldActions.moveProfileField(w.db, w.adminActor, {
      id: a.id,
      direction: "up",
    });
    expect(up.ok).toBe(false);
    expect(up.fieldErrors.direction).toContain("It's already first.");

    const down = await w.fieldActions.moveProfileField(w.db, w.adminActor, {
      id: b.id,
      direction: "down",
    });
    expect(down.ok).toBe(false);
    expect(down.fieldErrors.direction).toContain("It's already last.");
    expect((await w.list()).map((f) => f.name)).toEqual(before);
  });
});

describeOnPostgres("Moving fields at the same moment", () => {
  it("Confirm two officers moving different fields at once on separate connections both land, and every field has its own place", async () => {
    process.env.APP_SWITCHES = "on";
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const t = await createPostgresDb();
    const w = await world(t as unknown as Opened);
    const names = ["Alpha", "Beta", "Gamma", "Delta"];
    const added = [];
    for (const name of names) added.push(await w.add(name));
    const [, beta, gamma, delta] = added;

    // Hold Gamma's row so the second move is still running when the first starts.
    const release = await t.hold({
      text: "select 1 from profile_fields where id = $1 for update",
      values: [gamma!.id],
    });
    const move = async (id: string) => {
      try {
        return await w.fieldActions.moveProfileField(w.db, w.adminActor, {
          id,
          direction: "up",
        });
      } catch (error) {
        return { ok: false, threw: String(error) };
      }
    };
    const first = move(delta!.id);
    await t.heldUp(1).catch(() => {});
    const second = move(beta!.id);
    await t.heldUp(2).catch(() => {});
    await release();
    const results = await Promise.all([first, second]);

    expect(results.map((r) => r.ok)).toEqual([true, true]);
    const tail = (await w.list()).slice(14).map((f) => f.name);
    expect(tail).toEqual(["Beta", "Alpha", "Delta", "Gamma"]);
    const { rows } = await w.db.execute(
      sql`select sort_order from profile_fields`,
    );
    expect(new Set(rows.map((r: any) => r.sort_order)).size).toBe(rows.length); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
});

describe("Who sees a field", () => {
  it("Confirm a field set to Every member shows to every member, one set to Officers shows only to officers and roster managers, and a private one only to the member and roster managers", async () => {
    const w = await world();
    const all = await w.add("Everyone field");
    const off = await w.add("Officers field", { visibility: "officers" });
    const priv = await w.add("Private field", { visibility: "private" });
    const subject = await w.member();
    const plain = await w.member();
    const officer = await w.member();
    await w.hold(officer.id, w.positions.president.id);
    // A position outside the executive board doesn't make an officer.
    const chairHolder = await w.member();
    await w.hold(chairHolder.id, w.positions.chair.id);
    const manager = await w.grantedOnly("manage-the-roster");
    for (const f of [all, off, priv]) {
      const r = await w.save(subject.id, subject.id, {
        answers: { [f.id]: `${f.name} answer` },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }

    const names = async (viewer: string) =>
      (await w.shown(viewer, subject.id)).map((f) => f.name);
    expect(await names(plain.id)).toContain("Everyone field");
    expect(await names(plain.id)).not.toContain("Officers field");
    expect(await names(plain.id)).not.toContain("Private field");
    expect(await names(chairHolder.id)).not.toContain("Officers field");
    expect(await names(officer.id)).toContain("Officers field");
    expect(await names(officer.id)).not.toContain("Private field");
    for (const viewer of [subject.id, manager.id]) {
      expect(await names(viewer)).toEqual(
        expect.arrayContaining([
          "Everyone field",
          "Officers field",
          "Private field",
        ]),
      );
    }
    const mine = (await w.shown(subject.id, subject.id)).find(
      (f) => f.name === "Private field",
    );
    expect(mine?.value).toBe("Private field answer");
  });

  it("Confirm a field set to Only some people shows to members of the chosen account types, groups or positions this term, and to nobody else", async () => {
    const w = await world();
    const byType = await w.add("By type", {
      visibility: "some",
      audience: {
        accountTypeIds: [w.types.active.id],
        groupIds: [],
        positionIds: [],
      },
    });
    const byGroup = await w.add("By group", {
      visibility: "some",
      audience: {
        accountTypeIds: [],
        groupIds: [w.groups.service.id],
        positionIds: [],
      },
    });
    const byPosition = await w.add("By position", {
      visibility: "some",
      audience: {
        accountTypeIds: [],
        groupIds: [],
        positionIds: [w.positions.president.id],
      },
    });
    const subject = await w.member();
    for (const f of [byType, byGroup, byPosition]) {
      await w.save(subject.id, subject.id, { answers: { [f.id]: "yes" } });
    }
    const active = await w.member(w.types.active.id);
    const alum = await w.member(w.types.alumni.id);
    const chair = await w.member(w.types.alumni.id);
    await w.hold(chair.id, w.positions.chair.id);
    const president = await w.member(w.types.alumni.id);
    await w.hold(president.id, w.positions.president.id);

    const names = async (viewer: string) =>
      (await w.shown(viewer, subject.id))
        .map((f) => f.name)
        .filter((n) => n.startsWith("By "));
    expect(await names(active.id)).toEqual(["By type"]);
    expect(await names(alum.id)).toEqual([]);
    expect(await names(chair.id)).toEqual(["By group"]);
    expect(await names(president.id)).toEqual(["By position"]);
  });

  it("Confirm an answer isn't in what a member who may not see it is given, and a field with no answer from the member has a null value for those who may", async () => {
    const w = await world();
    const priv = await w.add("Locker", { visibility: "private" });
    const open = await w.add("Hobby");
    const subject = await w.member();
    const other = await w.member();
    await w.save(subject.id, subject.id, { answers: { [priv.id]: "B-1234" } });
    const seen = await w.shown(other.id, subject.id);
    expect(JSON.stringify(seen)).not.toContain("B-1234");
    expect(seen.find((f) => f.name === "Hobby")?.value ?? null).toBeNull();
    expect(open.id).toBeTruthy();
  });
});

describe("Each member decides who sees their own answer", () => {
  it("Confirm a field the member decides starts from the chapter's choice, and the member's choice of Officers or Only me then changes who sees it", async () => {
    const w = await world();
    const f = await w.add("Pronoun note", { whoDecides: "member" });
    const subject = await w.member();
    const plain = await w.member();
    const officer = await w.member();
    await w.hold(officer.id, w.positions.president.id);
    const manager = await w.grantedOnly("manage-the-roster");
    await w.save(subject.id, subject.id, { answers: { [f.id]: "Hello" } });
    expect(await w.sees(plain.id, subject.id, f.name)).toBe(true);

    const entries = await w.audited(() =>
      w.save(subject.id, subject.id, { visibility: { [f.id]: "officers" } }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "members.saveProfileAnswers",
      recordId: subject.id,
    });
    expect(await w.sees(plain.id, subject.id, f.name)).toBe(false);
    expect(await w.sees(officer.id, subject.id, f.name)).toBe(true);

    await w.save(subject.id, subject.id, { visibility: { [f.id]: "only-me" } });
    expect(await w.sees(officer.id, subject.id, f.name)).toBe(false);
    expect(await w.sees(manager.id, subject.id, f.name)).toBe(true);
    expect(await w.sees(subject.id, subject.id, f.name)).toBe(true);

    await w.save(subject.id, subject.id, {
      visibility: { [f.id]: "everyone" },
    });
    expect(await w.sees(plain.id, subject.id, f.name)).toBe(true);
    // Their choice is theirs alone: another member's answer still follows the chapter.
    const other = await w.member();
    await w.save(other.id, other.id, { answers: { [f.id]: "Hi" } });
    expect(await w.sees(plain.id, other.id, f.name)).toBe(true);
  });

  it("Confirm a member can't change who sees a field the chapter decides, nothing is saved from the refused change, and the same holds for a built-in such as Contact phone", async () => {
    const w = await world();
    const f = await w.add("Chapter-set", {
      visibility: "officers",
      whoDecides: "chapter",
    });
    const phone = await w.byKey("phone");
    const subject = await w.member();
    const plain = await w.member();
    await w.hold((await w.member()).id, w.positions.president.id);
    const audit = (await w.auditRows()).length;
    for (const id of [f.id, phone.id]) {
      const r = await w.save(subject.id, subject.id, {
        answers: { [id]: "619-555-0100" },
        visibility: { [id]: "only-me" },
      });
      expect(r.ok, id).toBe(false);
    }
    expect(await w.auditRows()).toHaveLength(audit);
    expect(await w.sees(plain.id, subject.id, "Contact phone")).toBe(false);
    // The answer itself, without a visibility change, saves.
    const ok = await w.save(subject.id, subject.id, {
      answers: { [phone.id]: "619-555-0100" },
    });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(
      (await w.shown(plain.id, subject.id)).find((x) => x.key === "phone")
        ?.value,
    ).toBe("+1 (619) 555-0100");
  });

  it("Confirm the starting settings of the built-in fields carry over: Birth year and Home address are private to other members, Pronouns show, until the member chooses otherwise", async () => {
    const w = await world();
    const subject = await w.member();
    const plain = await w.member();
    const year = await w.byKey("birth-year");
    const address = await w.byKey("home-address");
    const pronouns = await w.byKey("pronouns");
    const r = await w.save(subject.id, subject.id, {
      answers: {
        [year.id]: "2004",
        [address.id]: "1 Main St",
        [pronouns.id]: "she/her",
      },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const seen = (await w.shown(plain.id, subject.id)).map((f) => f.key);
    expect(seen).toContain("pronouns");
    expect(seen).not.toContain("birth-year");
    expect(seen).not.toContain("home-address");
    const own = (await w.shown(subject.id, subject.id)).map((f) => f.key);
    expect(own).toEqual(expect.arrayContaining(["birth-year", "home-address"]));
  });
});

describe("Who edits a field", () => {
  it("Confirm a member edits their own answer to a field they may edit, one audit entry names the member, and a choice field only takes one of its options", async () => {
    const w = await world();
    const f = await w.add("Major");
    const dorm = await w.add("Dorm", {
      kind: "choice",
      options: ["North", "South"],
    });
    const me = await w.member();

    const entries = await w.audited(() =>
      w.save(me.id, me.id, { answers: { [f.id]: "Biology" } }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorMemberId: me.id,
      action: "members.saveProfileAnswers",
      recordType: "member",
      recordId: me.id,
    });
    expect(
      (await w.shown(me.id, me.id)).find((x) => x.name === "Major")?.value,
    ).toBe("Biology");

    const bad = await w.save(me.id, me.id, { answers: { [dorm.id]: "East" } });
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe("invalid-input");
    const good = await w.save(me.id, me.id, {
      answers: { [dorm.id]: "South" },
    });
    expect(good.ok).toBe(true);
    // Clearing an answer.
    await w.save(me.id, me.id, { answers: { [f.id]: null } });
    expect(
      (await w.shown(me.id, me.id)).find((x) => x.name === "Major")?.value ??
        null,
    ).toBeNull();
  });

  it("Confirm another member can't edit someone's answers, but an officer who manages the roster can, and signed out can't", async () => {
    const w = await world();
    const f = await w.add("Major");
    const me = await w.member();
    const other = await w.member();
    const manager = await w.grantedOnly("manage-the-roster");
    const audit = (await w.auditRows()).length;

    const refused = await w.save(other.id, me.id, {
      answers: { [f.id]: "Nope" },
    });
    expect(refused).toMatchObject({ ok: false, error: "forbidden" });
    const out = await w.save(null, me.id, { answers: { [f.id]: "Nope" } });
    expect(out).toMatchObject({ ok: false, error: "not-signed-in" });
    expect(await w.auditRows()).toHaveLength(audit);

    const ok = await w.save(manager.id, me.id, {
      answers: { [f.id]: "Chemistry" },
    });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(
      (await w.shown(me.id, me.id)).find((x) => x.name === "Major")?.value,
    ).toBe("Chemistry");
  });

  it("Confirm a field only officers edit can't be changed by the member, but can by an officer who manages the roster", async () => {
    const w = await world();
    const f = await w.add("Standing", { whoEdits: "only-officers" });
    const me = await w.member();
    const manager = await w.grantedOnly("manage-the-roster");

    const refused = await w.save(me.id, me.id, { answers: { [f.id]: "Good" } });
    expect(refused.ok).toBe(false);
    expect(
      (await w.shown(me.id, me.id)).find((x) => x.name === "Standing")?.value ??
        null,
    ).toBeNull();

    const ok = await w.save(manager.id, me.id, { answers: { [f.id]: "Good" } });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(
      (await w.shown(me.id, me.id)).find((x) => x.name === "Standing")?.value,
    ).toBe("Good");
  });

  it("Confirm nobody can edit Registered or the day someone last signed in to APOonline, and no profile shows that day", async () => {
    const w = await world();
    const me = await w.member();
    const manager = await w.grantedOnly("manage-the-roster");
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    const { rows } = await w.db.$client.query(
      "select id from profile_fields where key = 'last-signed-in-apoonline'",
    );
    const lastThere = String(rows[0]!.id);
    const registered = (await w.byKey("registered-on-apoonline")).id;
    for (const id of [registered, lastThere]) {
      for (const actor of [me, manager, admin]) {
        const r = await w.save(actor.id, me.id, {
          answers: { [id]: "2024-01-15" },
        });
        expect(r.ok, `${id} by ${actor.id}`).toBe(false);
      }
    }
    // What an import stored.
    await w.db.$client.query(
      "insert into profile_answers (member_id, field_id, value) values ($1, $2, '2011-11-30')",
      [me.id, lastThere],
    );
    for (const viewer of [me, manager, admin]) {
      const shown = await w.shown(viewer.id, me.id);
      expect(shown.map((x) => x.id)).not.toContain(lastThere);
      expect(shown.map((x) => x.value)).not.toContain("2011-11-30");
    }
  });
});

describe("Required fields and onboarding", () => {
  it("Confirm a field marked to be asked during onboarding is saved, listed for onboarding after Name, Contact phone and Contact email, and drops off the list when switched off", async () => {
    const w = await world();
    const maybe = await w.add("Hobby");
    const must = await w.add("Major", { askDuringOnboarding: true });
    expect(must.askDuringOnboarding).toBe(true);
    expect(maybe.askDuringOnboarding).toBe(false);
    const keys = async () =>
      (await w.fields.listOnboardingFields(w.db)).map((f: Field) => f.name);
    expect(await keys()).toEqual([
      "Name",
      "Contact phone",
      "Contact email",
      "Major",
    ]);

    const r = await w.fieldActions.editProfileField(w.db, w.adminActor, {
      ...must,
      askDuringOnboarding: false,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await keys()).toEqual(["Name", "Contact phone", "Contact email"]);
  });
});

describe("The roster switch", () => {
  it("Confirm with the roster switch off, managing fields and saving answers answer not found and change nothing", async () => {
    const w = await world();
    const f = await w.add("Major");
    await w.client.query(
      "update feature_switch set state = 'off' where name = 'roster'",
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const me = await w.member();
    const audit = (await w.auditRows()).length;
    const results = [
      await w.fieldActions.addProfileField(w.db, w.adminActor, {
        ...w.base,
        name: "Other",
      }),
      await w.fieldActions.deleteProfileField(w.db, w.adminActor, { id: f.id }),
      await w.save(me.id, me.id, { answers: { [f.id]: "Biology" } }),
    ];
    for (const r of results)
      expect(r).toMatchObject({ ok: false, error: "not-found" });
    expect(await w.auditRows()).toHaveLength(audit);
    expect((await w.list()).some((x) => x.id === f.id)).toBe(true);
  });
});

describe("Only some people, with account types that build on others", () => {
  // Prospect <- Junior <- Senior, and Outsider, which builds on nothing.
  async function layered() {
    const w = await world();
    const type = (name: string, buildsOnId: string | null) =>
      w.insert(w.s.accountTypes, { name, buildsOnId });
    const prospect = await type("Prospect", null);
    const junior = await type("Junior", prospect.id);
    const senior = await type("Senior", junior.id);
    const outsider = await type("Outsider", null);
    const audience = (extra: Record<string, string[]> = {}) => ({
      accountTypeIds: [prospect.id],
      groupIds: [],
      positionIds: [],
      ...extra,
    });
    const field = await w.add("Hobby", {
      visibility: "some",
      audience: audience(),
    });
    const subject = await w.member();
    const r = await w.save(subject.id, subject.id, {
      answers: { [field.id]: "chess" },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const viewers = {
      own: await w.member(prospect.id),
      junior: await w.member(junior.id),
      senior: await w.member(senior.id),
      outsider: await w.member(outsider.id),
      grouped: await w.member(outsider.id),
      positioned: await w.member(outsider.id),
    };
    await w.hold(viewers.grouped.id, w.positions.chair.id);
    await w.hold(viewers.positioned.id, w.positions.president.id);
    const viewerOf = async (memberId: string) => {
      const { loadAccess } = await load("@root/server/permissions/check.ts");
      const access = await loadAccess(w.db, memberId);
      return {
        access,
        viewer: await w.fields.profileViewer(w.db, access),
      };
    };
    return { w, field, subject, viewers, viewerOf, audience };
  }

  const EXPECTED = {
    own: true,
    junior: true,
    senior: true,
    outsider: false,
  } as const;

  it("Confirm a member whose type builds on the named type, however far down, sees the answer on the subject's profile, and an unrelated type doesn't", async () => {
    const { w, subject, viewers } = await layered();
    for (const [who, sees] of Object.entries(EXPECTED)) {
      const m = viewers[who as keyof typeof EXPECTED];
      expect(
        await w.sees(m.id, subject.id, "Hobby"),
        `${who} sees the answer`,
      ).toBe(sees);
    }
  });

  it("Confirm a member in one of a field's groups or positions still sees the answer when their type is unrelated, even with an account type also named", async () => {
    const { w, field, subject, viewers } = await layered();
    const r = await w.fieldActions.editProfileField(w.db, w.adminActor, {
      ...field,
      audience: {
        accountTypeIds: field.audience.accountTypeIds,
        groupIds: [w.groups.service.id],
        positionIds: [w.positions.president.id],
      },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.sees(viewers.grouped.id, subject.id, "Hobby")).toBe(true);
    expect(await w.sees(viewers.positioned.id, subject.id, "Hobby")).toBe(true);
    expect(await w.sees(viewers.outsider.id, subject.id, "Hobby")).toBe(false);
    expect(await w.sees(viewers.senior.id, subject.id, "Hobby")).toBe(true);
  });

  it("Confirm the members table and the members export show the answer to a member whose type builds on the named type, however far down, and leave it out for an unrelated type", async () => {
    const { w, field, subject, viewers, viewerOf } = await layered();
    const { loadMemberDetails } = await load("@root/server/members/details.ts");
    const { loadOfficerTable } = await load("@root/server/members/table.ts");
    for (const [who, sees] of Object.entries(EXPECTED)) {
      const { access, viewer } = await viewerOf(
        viewers[who as keyof typeof EXPECTED].id,
      );

      const details = await loadMemberDetails(w.db, viewer);
      const column = details.columns.indexOf("Hobby");
      const row = details.rows.find(
        (r: { memberId: string }) => r.memberId === subject.id,
      );
      expect(row, `${who}: export row`).toBeTruthy();
      expect(column >= 0 ? row.cells[column] : "", `${who}: export`).toBe(
        sees ? "chess" : "",
      );

      const table = await loadOfficerTable(w.db, access, viewer);
      const tableRow = table.members.find(
        (m: { id: string }) => m.id === subject.id,
      );
      expect(tableRow?.values?.[field.id] ?? null, `${who}: table`).toBe(
        sees ? "chess" : null,
      );
    }
  });

  it("Confirm the roster shows a built-in field's value shown to some people to a member whose type builds on the named type, however far down, and not to an unrelated type", async () => {
    const { w, subject, viewers, audience, viewerOf } = await layered();
    const pronouns = await w.byKey("pronouns");
    const r = await w.fieldActions.editProfileField(w.db, w.adminActor, {
      ...pronouns,
      visibility: "some",
      audience: audience(),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await w.client.query("update members set pronouns = $1 where id = $2", [
      "they/them",
      subject.id,
    ]);
    const { loadRoster } = await load("@root/server/members/roster.ts");
    for (const [who, sees] of Object.entries(EXPECTED)) {
      const { viewer } = await viewerOf(
        viewers[who as keyof typeof EXPECTED].id,
      );
      const roster = await loadRoster(w.db, viewer);
      const row = roster.members.find(
        (m: { id: string }) => m.id === subject.id,
      );
      expect(row?.pronouns ?? null, `${who}: roster`).toBe(
        sees ? "they/them" : null,
      );
    }
  });

  it("Confirm profile fields no longer match an audience themselves and ask the audience resolver instead", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const source = readFileSync(
      fileURLToPath(new URL("../../server/profile-fields.ts", import.meta.url)),
      "utf8",
    );
    expect(source).toMatch(/reachesMember\(/);
    expect(source).toMatch(/from "\.\/audience\.ts"/);
    // The old inline match compared the viewer's ids to the field's lists.
    expect(source).not.toMatch(/\.accountTypeIds\.includes\(/);
    expect(source).not.toMatch(/\.groupIds\.includes\(/);
    expect(source).not.toMatch(/\.positionIds\.includes\(/);
  });
});

describe("A long-text answer has a limit", () => {
  const LIMIT = 2000;
  const TOO_LONG = "Keep the story to 2,000 characters or fewer.";
  const OVER = [2001, 50_000];

  /** A member on onboarding's last step, asked two long-text questions. */
  async function onboarding() {
    const w = await world();
    const asked = { kind: "paragraph", askDuringOnboarding: true };
    // Listed, and so saved, in this order: the good answer comes first.
    const goals = await w.add("Goals", asked);
    const story = await w.add("Story", asked);
    const me = await w.member();
    await w.client.query(
      "update members set onboarding_step = 3 where id = $1",
      [me.id],
    );
    const { saveDetails } = await load("@root/server/actions/onboarding.ts");
    const finish = (answers: Record<string, string>) =>
      saveDetails(w.db, { memberId: me.id }, { answers });
    const answered = async () =>
      (await w.shown(me.id, me.id))
        .filter((f) => f.id === goals.id || f.id === story.id)
        .map((f) => f.value);
    const step = async () =>
      (
        await w.client.query(
          "select onboarding_step from members where id = $1",
          [me.id],
        )
      ).rows[0]!.onboarding_step;
    return { ...w, goals, story, finish, answered, step };
  }

  it.each(OVER)(
    "Confirm Edit profile refuses a long-text answer of %i characters with a message on that field, and saves nothing from that save",
    async (length) => {
      const w = await world();
      const major = await w.add("Major");
      const story = await w.add("Story", { kind: "paragraph" });
      const me = await w.member();
      const audit = (await w.auditRows()).length;

      const r = await w.save(me.id, me.id, {
        preferredFirstName: "Sunny",
        answers: { [major.id]: "Biology", [story.id]: "a".repeat(length) },
      });

      expect(r).toEqual({
        ok: false,
        error: "invalid-input",
        fieldErrors: { [story.id]: [TOO_LONG] },
      });
      const shown = await w.shown(me.id, me.id);
      for (const id of [major.id, story.id]) {
        expect(shown.find((f) => f.id === id)?.value ?? null).toBeNull();
      }
      const { rows } = await w.client.query(
        "select preferred_first_name from members where id = $1",
        [me.id],
      );
      expect(rows[0]!.preferred_first_name ?? null).toBeNull();
      expect(await w.auditRows()).toHaveLength(audit);
    },
  );

  it("Confirm Edit profile saves a long-text answer of exactly 2,000 characters", async () => {
    const w = await world();
    const story = await w.add("Story", { kind: "paragraph" });
    const me = await w.member();
    const value = "a".repeat(LIMIT);

    const r = await w.save(me.id, me.id, { answers: { [story.id]: value } });

    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(
      (await w.shown(me.id, me.id)).find((f) => f.id === story.id)?.value,
    ).toBe(value);
  });

  it.each(OVER)(
    "Confirm onboarding refuses a long-text answer of %i characters with a message on that field, saves no answer and stays on the step",
    async (length) => {
      const w = await onboarding();
      const audit = (await w.auditRows()).length;

      const r = await w.finish({
        [w.goals.id]: "Meet people",
        [w.story.id]: "a".repeat(length),
      });

      expect(r).toEqual({
        ok: false,
        error: "invalid-input",
        fieldErrors: { [w.story.id]: [TOO_LONG] },
      });
      expect(await w.answered()).toEqual([null, null]);
      expect(await w.step()).toBe(3);
      expect(await w.auditRows()).toHaveLength(audit);
    },
  );

  it("Confirm onboarding saves a long-text answer of exactly 2,000 characters and finishes", async () => {
    const w = await onboarding();
    const value = "a".repeat(LIMIT);

    const r = await w.finish({
      [w.goals.id]: "Meet people",
      [w.story.id]: value,
    });

    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.answered()).toEqual(["Meet people", value]);
    expect(await w.step()).toBeNull();
  });
});
