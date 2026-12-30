// Acceptance tests for member profiles and the roster, server
// side: the shared name function, the new permission and feature switch, and
// the two actions. Vitest + PGlite. The screens are in roster.spec.ts and
// roster.switches-off.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/members/name.ts   memberName({ firstName, preferredFirstName, lastName }),
//                            memberInitials(same), loadMemberNames(db, ids) -> Map of
//                            { id, name, firstName (the shown one), lastName, pronouns, initials };
//                            ids that aren't members are left out
//   server/actions/members.ts  addMember ("members.add"; firstName, lastName, email?,
//                            accountTypeId, for the current term) and updateProfile
//                            ("members.updateProfile"; memberId, preferredFirstName, pronouns,
//                            phone, birthdayMonth, birthdayDay). Both behind the `roster`
//                            switch. addMember needs "manage-the-roster"; updateProfile is
//                            for the member themself or someone with it.
//   permission "manage-the-roster", label "Manage the roster", heading "Members"
//   feature "roster", covering the paths under /members
//
// Terms (the chapter's time zone is America/Los_Angeles):
//   last term    2026-08-24 .. 2026-12-18
//   current term 2027-01-19 .. 2027-05-14
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
const PERMISSION = "manage-the-roster";

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as {
      id: string;
    };

  const last = await insert(s.terms, {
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

  let n = 0;
  const member = (extra: Record<string, unknown> = {}) =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
      ...extra,
    });
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  /** A member whose only grant is a role holding `permission`, in `termId`. */
  const grantedOnly = async (permission: string, termId: string) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role for ${permission}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, { roleId: role.id, termId, memberId: m.id });
    return m;
  };
  const row = async (id: string) =>
    (await t.client.query("select * from members where id = $1", [id])).rows[0];
  const memberCount = async () =>
    Number(
      (await t.client.query("select count(*) as n from members")).rows[0]!.n,
    );
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as { [key: string]: unknown }[];
  const setSwitch = async (state: "off" | "everyone") => {
    await insert(s.featureSwitches, { name: "roster", state });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  return {
    ...t,
    s,
    insert,
    terms: { last, current },
    types: { active, alumni },
    member,
    admin,
    grantedOnly,
    row,
    memberCount,
    auditRows,
    setSwitch,
  };
}

const profile = (memberId: string, extra: Record<string, unknown> = {}) => ({
  memberId,
  preferredFirstName: null,
  pronouns: null,
  phone: null,
  birthdayMonth: null,
  birthdayDay: null,
  ...extra,
});

describe("The shared name function", () => {
  it("Confirm a member's name is the preferred first name, or the first name, then the last name, trimmed", async () => {
    const { memberName } = await load("@root/server/members/name.ts");
    expect(
      memberName({
        firstName: "Alexandra",
        preferredFirstName: "Lex",
        lastName: "Quill",
      }),
    ).toBe("Lex Quill");
    expect(
      memberName({
        firstName: "Alexandra",
        preferredFirstName: null,
        lastName: "Quill",
      }),
    ).toBe("Alexandra Quill");
    for (const blank of ["", "   ", "\t"]) {
      expect(
        memberName({
          firstName: "Alexandra",
          preferredFirstName: blank,
          lastName: "Quill",
        }),
      ).toBe("Alexandra Quill");
    }
    expect(
      memberName({
        firstName: "  Alexandra ",
        preferredFirstName: "  Lex  ",
        lastName: " Quill  ",
      }),
    ).toBe("Lex Quill");
    expect(
      memberName({
        firstName: " Alexandra ",
        preferredFirstName: " ",
        lastName: " Quill ",
      }),
    ).toBe("Alexandra Quill");
  });

  it("Confirm a member's initials are the first letters of the shown first name and the last name", async () => {
    const { memberInitials } = await load("@root/server/members/name.ts");
    expect(
      memberInitials({
        firstName: "Alexandra",
        preferredFirstName: "Lex",
        lastName: "Quill",
      }),
    ).toBe("LQ");
    expect(
      memberInitials({
        firstName: "Alexandra",
        preferredFirstName: "  ",
        lastName: "Quill",
      }),
    ).toBe("AQ");
    expect(
      memberInitials({
        firstName: "Sam",
        preferredFirstName: null,
        lastName: "Okafor",
      }),
    ).toBe("SO");
  });

  it("Confirm loading names for several members gives each one's shown name, shown first name, pronouns and initials, and leaves out ids that aren't members", async () => {
    const w = await world();
    const { loadMemberNames } = await load("@root/server/members/name.ts");
    const a = await w.member({
      firstName: "Alexandra",
      preferredFirstName: "Lex",
      lastName: "Quill",
    });
    await w.client.query("update members set pronouns = $1 where id = $2", [
      "she/her",
      a.id,
    ]);
    const b = await w.member({
      firstName: "Sam",
      preferredFirstName: "   ",
      lastName: "Okafor",
    });
    const unknown = "11111111-1111-4111-8111-111111111111";

    const names = await loadMemberNames(w.db, [a.id, b.id, unknown]);
    expect(names).toBeInstanceOf(Map);
    expect(names.size).toBe(2);
    expect(names.has(unknown)).toBe(false);
    expect(names.get(a.id)).toEqual({
      id: a.id,
      name: "Lex Quill",
      firstName: "Lex",
      lastName: "Quill",
      pronouns: "she/her",
      initials: "LQ",
    });
    expect(names.get(b.id)).toEqual({
      id: b.id,
      name: "Sam Okafor",
      firstName: "Sam",
      lastName: "Okafor",
      pronouns: null,
      initials: "SO",
    });
    expect((await loadMemberNames(w.db, [])).size).toBe(0);
  });
});

describe("The permission and the feature switch", () => {
  it("Confirm Manage the roster is in the permission list under Members", async () => {
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const found = PERMISSIONS.find(
      (p: { name: string }) => p.name === PERMISSION,
    );
    expect(found).toMatchObject({
      name: PERMISSION,
      label: "Manage the roster",
      heading: "Members",
    });
  });

  it("Confirm the roster feature switch covers the pages under /members and nothing else", async () => {
    const { FEATURES, featureForPath } = await load(
      "@root/server/features/list.ts",
    );
    expect(FEATURES.map((f: { name: string }) => f.name)).toContain("roster");
    for (const path of [
      "/members",
      "/members/abc",
      "/members/abc/edit",
      "/members/new",
    ]) {
      expect(featureForPath(path), path).toBe("roster");
    }
    expect(featureForPath("/membership")).not.toBe("roster");
    expect(featureForPath("/events")).not.toBe("roster");
  });
});

describe("Add a member", () => {
  it("Confirm an officer with Manage the roster adds a member with a name and an email, in the status chosen for this term, with one audit entry", async () => {
    const w = await world();
    const { addMember } = await load("@root/server/actions/members.ts");
    const officer = await w.grantedOnly(PERMISSION, w.terms.current.id);

    const result = await addMember(
      w.db,
      { memberId: officer.id },
      {
        firstName: "Robin",
        lastName: "Vale",
        email: "Robin.Vale@Example.test",
        accountTypeId: w.types.active.id,
      },
    );
    expect(result.ok).toBe(true);

    const added = (
      await w.client.query(
        "select id, first_name, last_name, email from members where last_name = 'Vale'",
      )
    ).rows;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ first_name: "Robin", last_name: "Vale" });
    expect(String(added[0]!.email).toLowerCase()).toBe(
      "robin.vale@example.test",
    );

    const status = await w.db
      .select()
      .from(w.s.memberAccountTypes)
      .where(eq(w.s.memberAccountTypes.memberId, added[0]!.id));
    expect(status).toEqual([
      {
        memberId: added[0]!.id,
        termId: w.terms.current.id,
        accountTypeId: w.types.active.id,
      },
    ]);

    const audit = await w.auditRows();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "members.add",
      actorMemberId: officer.id,
    });
    expect(String(audit[0]!.recordName)).toContain("Vale");
    // The audit log keeps words and names, never the input's email.
    expect(JSON.stringify(audit[0]).toLowerCase()).not.toContain(
      "robin.vale@example.test",
    );
  });

  it("Confirm a member can be added without an email", async () => {
    const w = await world();
    const { addMember } = await load("@root/server/actions/members.ts");
    const admin = await w.admin();
    const before = await w.memberCount();

    for (const email of [undefined, "", null]) {
      const input: Record<string, unknown> = {
        firstName: "No",
        lastName: `Mail${String(email)}`,
        accountTypeId: w.types.alumni.id,
      };
      if (email !== undefined) input.email = email;
      const result = await addMember(w.db, { memberId: admin.id }, input);
      expect(result.ok, `email ${String(email)}`).toBe(true);
    }
    expect(await w.memberCount()).toBe(before + 3);
    const rows = (
      await w.client.query("select email from members where first_name = 'No'")
    ).rows;
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.email ?? null).toBeNull();
  });

  it("Confirm a member without Manage the roster is refused, even with another permission or a grant from last term, and nothing is added", async () => {
    const w = await world();
    const { addMember } = await load("@root/server/actions/members.ts");
    const plain = await w.member();
    const other = await w.grantedOnly("edit-all-calendars", w.terms.current.id);
    const former = await w.grantedOnly(PERMISSION, w.terms.last.id);
    const before = await w.memberCount();

    for (const who of [plain, other, former]) {
      const result = await addMember(
        w.db,
        { memberId: who.id },
        {
          firstName: "Rob",
          lastName: "Vale",
          accountTypeId: w.types.active.id,
        },
      );
      expect(result).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.memberCount()).toBe(before);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm nobody signed in is refused", async () => {
    const w = await world();
    const { addMember } = await load("@root/server/actions/members.ts");
    const before = await w.memberCount();
    const result = await addMember(w.db, null, {
      firstName: "Rob",
      lastName: "Vale",
      accountTypeId: w.types.active.id,
    });
    expect(result).toEqual({ ok: false, error: "not-signed-in" });
    expect(await w.memberCount()).toBe(before);
  });

  it("Confirm a missing name, an email that isn't one and a status that isn't a status are refused with the field's error, and nothing is added", async () => {
    const w = await world();
    const { addMember } = await load("@root/server/actions/members.ts");
    const admin = await w.admin();
    const before = await w.memberCount();
    const ok = {
      firstName: "Rob",
      lastName: "Vale",
      accountTypeId: w.types.active.id,
    };

    const noFirst = await addMember(
      w.db,
      { memberId: admin.id },
      { ...ok, firstName: "   " },
    );
    expect(noFirst).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(noFirst.fieldErrors)).toEqual(["firstName"]);

    const noLast = await addMember(
      w.db,
      { memberId: admin.id },
      { ...ok, lastName: "" },
    );
    expect(Object.keys(noLast.fieldErrors)).toEqual(["lastName"]);

    const badEmail = await addMember(
      w.db,
      { memberId: admin.id },
      { ...ok, email: "not an email" },
    );
    expect(badEmail).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(badEmail.fieldErrors)).toEqual(["email"]);

    const badType = await addMember(
      w.db,
      { memberId: admin.id },
      { ...ok, accountTypeId: "not-a-uuid" },
    );
    expect(Object.keys(badType.fieldErrors)).toEqual(["accountTypeId"]);

    expect(await w.memberCount()).toBe(before);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm an email that another member already has, in any letter case, is refused and nothing is added", async () => {
    const w = await world();
    const { addMember } = await load("@root/server/actions/members.ts");
    const admin = await w.admin();
    await w.member({ email: "taken@example.test" });
    const before = await w.memberCount();

    const result = await addMember(
      w.db,
      { memberId: admin.id },
      {
        firstName: "Rob",
        lastName: "Vale",
        email: "TAKEN@example.test",
        accountTypeId: w.types.active.id,
      },
    );
    expect(result.ok).toBe(false);
    expect(["invalid-input", "conflict"]).toContain(result.error);
    expect(await w.memberCount()).toBe(before);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm adding a member answers not found while the roster switch is off", async () => {
    const w = await world();
    const { addMember } = await load("@root/server/actions/members.ts");
    const admin = await w.admin();
    await w.setSwitch("off");
    const before = await w.memberCount();

    const result = await addMember(
      w.db,
      { memberId: admin.id },
      {
        firstName: "Rob",
        lastName: "Vale",
        accountTypeId: w.types.active.id,
      },
    );
    expect(result).toEqual({ ok: false, error: "not-found" });
    expect(await w.memberCount()).toBe(before);
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("Update a profile", () => {
  it("Confirm a member changes their own preferred first name, pronouns, phone and birthday, with one audit entry for each, and their first name stays on file", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const me = await w.member({ firstName: "Alexandra", lastName: "Quill" });

    const result = await updateProfile(
      w.db,
      { memberId: me.id },
      profile(me.id, {
        preferredFirstName: "Lex",
        pronouns: "she/her",
        phone: "619-555-0142",
        birthdayMonth: 3,
        birthdayDay: 18,
      }),
    );
    expect(result.ok).toBe(true);
    expect(await w.row(me.id)).toMatchObject({
      first_name: "Alexandra",
      last_name: "Quill",
      preferred_first_name: "Lex",
      pronouns: "she/her",
      phone: "+1 (619) 555-0142",
      birthday_month: 3,
      birthday_day: 18,
    });

    const audit = (await w.auditRows()).sort((a, b) =>
      String(a.field).localeCompare(String(b.field)),
    );
    expect(audit).toHaveLength(4);
    for (const entry of audit) {
      expect(entry).toMatchObject({
        action: "members.updateProfile",
        actorMemberId: me.id,
        recordId: me.id,
      });
    }
    expect(audit.map((e) => e.field)).toEqual([
      "Birthday",
      "Phone",
      "Preferred first name",
      "Pronouns",
    ]);
    const byField = Object.fromEntries(audit.map((e) => [e.field, e]));
    expect(byField["Preferred first name"]).toMatchObject({
      before: null,
      after: "Lex",
      withheld: false,
    });
    // Phone, pronouns and birthday are never kept, only that they changed.
    for (const field of ["Phone", "Pronouns", "Birthday"]) {
      expect(byField[field]).toMatchObject({
        before: null,
        after: null,
        withheld: true,
      });
    }
    const text = JSON.stringify(audit);
    expect(text).not.toContain("555-0142");
    expect(text).not.toContain("she/her");
  });

  it("Confirm pronouns can be he/him, she/her, they/them or the member's own words, and the new values show through the name function", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const { loadMemberNames } = await load("@root/server/members/name.ts");
    const me = await w.member({ firstName: "Alexandra", lastName: "Quill" });

    for (const pronouns of [
      "he/him",
      "she/her",
      "they/them",
      "xe/xem or just my name",
    ]) {
      const result = await updateProfile(
        w.db,
        { memberId: me.id },
        profile(me.id, { preferredFirstName: "Lex", pronouns }),
      );
      expect(result.ok, pronouns).toBe(true);
      expect((await w.row(me.id))!.pronouns).toBe(pronouns);
    }
    const shown = (await loadMemberNames(w.db, [me.id])).get(me.id);
    expect(shown).toMatchObject({
      name: "Lex Quill",
      pronouns: "xe/xem or just my name",
    });
  });

  it("Confirm blank values clear the preferred first name, pronouns, phone and birthday, so the first name shows again", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const { loadMemberNames } = await load("@root/server/members/name.ts");
    const me = await w.member({ firstName: "Alexandra", lastName: "Quill" });
    await updateProfile(
      w.db,
      { memberId: me.id },
      profile(me.id, {
        preferredFirstName: "Lex",
        pronouns: "they/them",
        phone: "619-555-0142",
        birthdayMonth: 2,
        birthdayDay: 29,
      }),
    );
    expect((await w.row(me.id))!.birthday_day).toBe(29); // February 29 exists

    for (const blank of [null, "", "   "]) {
      await updateProfile(
        w.db,
        { memberId: me.id },
        profile(me.id, {
          preferredFirstName: "Lex",
          pronouns: "they/them",
          phone: "619-555-0142",
          birthdayMonth: 2,
          birthdayDay: 29,
        }),
      );
      const result = await updateProfile(
        w.db,
        { memberId: me.id },
        profile(me.id, {
          preferredFirstName: blank,
          pronouns: blank,
          phone: blank,
        }),
      );
      expect(result.ok, JSON.stringify(blank)).toBe(true);
      const after = await w.row(me.id);
      expect(after!.preferred_first_name ?? null).toBeNull();
      expect(after!.pronouns ?? null).toBeNull();
      expect(after!.phone ?? null).toBeNull();
      expect(after!.birthday_month ?? null).toBeNull();
      expect(after!.birthday_day ?? null).toBeNull();
    }
    const shown = (await loadMemberNames(w.db, [me.id])).get(me.id);
    expect(shown!.name).toBe("Alexandra Quill");
  });

  it("Confirm an officer with Manage the roster, and an admin, can change another member's profile", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const officer = await w.grantedOnly(PERMISSION, w.terms.current.id);
    const admin = await w.admin();
    const target = await w.member({
      firstName: "Alexandra",
      lastName: "Quill",
    });

    for (const [who, preferred] of [
      [officer, "Lex"],
      [admin, "Alex"],
    ] as const) {
      const result = await updateProfile(
        w.db,
        { memberId: who.id },
        profile(target.id, { preferredFirstName: preferred }),
      );
      expect(result.ok, preferred).toBe(true);
      expect((await w.row(target.id))!.preferred_first_name).toBe(preferred);
    }
    const audit = await w.auditRows();
    expect(audit.map((a) => a.actorMemberId).sort()).toEqual(
      [officer.id, admin.id].sort(),
    );
  });

  it("Confirm another member, or an officer with a different permission or last term's grant, is refused and nothing changes", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const target = await w.member({
      firstName: "Alexandra",
      lastName: "Quill",
    });
    const plain = await w.member();
    const other = await w.grantedOnly("edit-all-calendars", w.terms.current.id);
    const former = await w.grantedOnly(PERMISSION, w.terms.last.id);

    for (const who of [plain, other, former]) {
      const result = await updateProfile(
        w.db,
        { memberId: who.id },
        profile(target.id, { preferredFirstName: "Hacked" }),
      );
      expect(result).toEqual({ ok: false, error: "forbidden" });
    }
    expect((await w.row(target.id))!.preferred_first_name ?? null).toBeNull();
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm nobody signed in is refused", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const target = await w.member();
    const result = await updateProfile(
      w.db,
      null,
      profile(target.id, { preferredFirstName: "Nope" }),
    );
    expect(result).toEqual({ ok: false, error: "not-signed-in" });
  });

  it("Confirm a member who doesn't exist is answered not found for an officer", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const admin = await w.admin();
    const result = await updateProfile(
      w.db,
      { memberId: admin.id },
      profile("22222222-2222-4222-8222-222222222222", {
        preferredFirstName: "Ghost",
      }),
    );
    expect(result).toEqual({ ok: false, error: "not-found" });
  });

  it("Confirm a birthday that doesn't exist, a month outside 1 to 12 and a text that's far too long are refused with the field's error, and nothing changes", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const me = await w.member();

    const cases: [string, Record<string, unknown>, string][] = [
      ["month 13", { birthdayMonth: 13, birthdayDay: 1 }, "birthdayMonth"],
      ["month 0", { birthdayMonth: 0, birthdayDay: 1 }, "birthdayMonth"],
      ["day 32", { birthdayMonth: 1, birthdayDay: 32 }, "birthdayDay"],
      ["day 0", { birthdayMonth: 1, birthdayDay: 0 }, "birthdayDay"],
      ["February 30", { birthdayMonth: 2, birthdayDay: 30 }, "birthdayDay"],
      ["April 31", { birthdayMonth: 4, birthdayDay: 31 }, "birthdayDay"],
      ["a very long phone", { phone: "5".repeat(500) }, "phone"],
      [
        "a very long preferred name",
        { preferredFirstName: "x".repeat(500) },
        "preferredFirstName",
      ],
      ["very long pronouns", { pronouns: "x".repeat(500) }, "pronouns"],
    ];
    for (const [label, extra, field] of cases) {
      const result = await updateProfile(
        w.db,
        { memberId: me.id },
        profile(me.id, extra),
      );
      expect(result, label).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(Object.keys(result.fieldErrors), label).toContain(field);
    }
    const after = await w.row(me.id);
    expect(after!.birthday_month ?? null).toBeNull();
    expect(after!.phone ?? null).toBeNull();
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm changing a profile answers not found while the roster switch is off, even for the member's own", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const me = await w.member();
    await w.setSwitch("off");

    const result = await updateProfile(
      w.db,
      { memberId: me.id },
      profile(me.id, { preferredFirstName: "Lex" }),
    );
    expect(result).toEqual({ ok: false, error: "not-found" });
    expect((await w.row(me.id))!.preferred_first_name ?? null).toBeNull();
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm the actions work again when the roster switch is on for everyone", async () => {
    const w = await world();
    const { updateProfile } = await load("@root/server/actions/members.ts");
    const me = await w.member();
    await w.setSwitch("everyone");
    const result = await updateProfile(
      w.db,
      { memberId: me.id },
      profile(me.id, { preferredFirstName: "Lex" }),
    );
    expect(result.ok).toBe(true);
  });
});
