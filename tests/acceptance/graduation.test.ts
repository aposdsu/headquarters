// Acceptance tests for the graduation order and graduating members, server
// side. Vitest + PGlite. The screens are in graduation.spec.ts.
//
// The interface these tests (and the specs) build to:
//   server/features/list.ts      a switch named "graduation-order"
//   server/graduation.ts         getGraduationOrder(db) resolves to
//                                { accountTypeIds: string[],   // in order
//                                  graduatingTypeId: string | null }
//                                Deleted types are left out. When none was
//                                chosen, graduatingTypeId is the last in the
//                                order (null when the order is empty).
//   server/actions/graduation.ts
//     setGraduationOrder(db, actor, { accountTypeIds, graduatingTypeId })
//         "change-chapter-settings", behind "graduation-order"; replaces the
//         whole order (an empty list and null are allowed)
//     graduateMembers(db, actor, { memberIds, termId })
//         "change-a-members-status", behind "graduation-order"; gives each
//         member the "Graduating makes members" type for that term (the current
//         term or a later one) in one transaction, with one audit entry
//         (recordType "member") for each member who changes. A member already
//         of that type is left alone. Data: { graduated: string[] } (ids).
//     Both are ordinary actions returning ActionResult.
//   server/actions/officer-table.ts   saveMemberRows also saves a status for
//                                someone with "change-a-members-status" but
//                                not "manage-the-roster"
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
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
  (await load("server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

const UNKNOWN_ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";

async function world({ graduationOn = true } = {}) {
  (await load("server/clock.ts")).pinClock(new Date("2027-02-10T20:00:00Z"));
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client: any;
    close: () => Promise<void>;
  } = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  for (const name of ["roster", "chapter-setup", "graduation-order"]) {
    const off = name === "graduation-order" && !graduationOn;
    await insert(s.featureSwitches, { name, state: off ? "off" : "everyone" });
  }

  const term = (
    name: string,
    startsOn: string,
    endsOn: string,
    isCurrent = false,
  ) => insert(s.terms, { name, startsOn, endsOn, isCurrent });
  const past = await term("Fall 2026", "2026-08-24", "2026-12-18");
  const now = await term("Spring 2027", "2027-01-19", "2027-05-14", true);
  const later = await term("Fall 2027", "2027-08-23", "2027-12-17");

  let n = 0;
  const type = async (name: string) =>
    (
      await insert(s.accountTypes, {
        name: `${name} T`,
        pluralName: `${name}s T`,
        sortOrder: 100 + ++n,
      })
    ).id;
  const pnm = await type("Pledge");
  const active = await type("Brother");
  const alumni = await type("Graduate");

  const member = async (typeByTerm: Record<string, string> = {}) => {
    const i = ++n;
    const { id } = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${i}`,
      email: `person${i}@example.test`,
    });
    for (const [termId, accountTypeId] of Object.entries(typeByTerm)) {
      await insert(s.memberAccountTypes, {
        memberId: id,
        termId,
        accountTypeId,
      });
    }
    return id;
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

  const typeOf = async (memberId: string, termId: string) =>
    (
      await t.client.query(
        "select account_type_id from member_account_types where member_id = $1 and term_id = $2",
        [memberId, termId],
      )
    ).rows[0]?.account_type_id as string | undefined;
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as {
      id: string;
      actorMemberId: string | null;
      action: string;
      recordType: string;
      recordId: string;
    }[];
  /** The rows added to the audit log while fn ran. */
  const audited = async (fn: () => Promise<unknown>) => {
    const before = new Set((await auditRows()).map((r) => r.id));
    await fn();
    return (await auditRows()).filter((r) => !before.has(r.id));
  };

  return {
    ...t,
    past: past.id,
    now: now.id,
    later: later.id,
    pnm,
    active,
    alumni,
    type,
    member,
    officer,
    typeOf,
    audited,
    actions: () => load("server/actions/graduation.ts"),
    order: async () =>
      (await load("server/graduation.ts")).getGraduationOrder(db),
  };
}

/** A world with the order Pledge, Brother, Graduate already saved. */
async function ordered() {
  const w = await world();
  const admin = await w.officer("change-chapter-settings");
  const r = await (
    await w.actions()
  ).setGraduationOrder(w.db, admin, {
    accountTypeIds: [w.pnm, w.active, w.alumni],
    graduatingTypeId: w.alumni,
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return { ...w, admin };
}

describe("the graduation order", () => {
  it("Confirm the graduation-order feature switch is in the list", async () => {
    const { isFeature } = await load("server/features/list.ts");
    expect(isFeature("graduation-order")).toBe(true);
  });

  it("Confirm an admin can add, remove and move account types in the graduation order and choose what graduating makes members, and it is audited", async () => {
    const w = await ordered();
    const { setGraduationOrder } = await w.actions();
    expect(await w.order()).toEqual({
      accountTypeIds: [w.pnm, w.active, w.alumni],
      graduatingTypeId: w.alumni,
    });

    const entries = await w.audited(async () => {
      const r = await setGraduationOrder(w.db, w.admin, {
        accountTypeIds: [w.alumni, w.pnm],
        graduatingTypeId: w.pnm,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    });
    expect(await w.order()).toEqual({
      accountTypeIds: [w.alumni, w.pnm],
      graduatingTypeId: w.pnm,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.actorMemberId).toBe(w.admin.memberId);

    // With nothing chosen, graduating makes members the last in the order.
    await setGraduationOrder(w.db, w.admin, {
      accountTypeIds: [w.pnm, w.active],
      graduatingTypeId: null,
    });
    expect((await w.order()).graduatingTypeId).toBe(w.active);
  });

  it("Confirm a deleted account type drops out of the graduation order", async () => {
    const w = await ordered();
    const { deleteAccountType } = await load("server/actions/account-types.ts");
    const r = await deleteAccountType(w.db, w.admin, { id: w.active });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.order()).accountTypeIds).toEqual([w.pnm, w.alumni]);
  });

  it("Confirm HQ refuses a graduation order from someone without Change chapter settings, or one naming an unknown or repeated type", async () => {
    const w = await ordered();
    const { setGraduationOrder } = await w.actions();
    const before = await w.order();
    const exec = await w.officer("change-a-members-status");
    expect(
      await setGraduationOrder(w.db, exec, {
        accountTypeIds: [w.active],
        graduatingTypeId: w.active,
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    for (const accountTypeIds of [
      [w.pnm, UNKNOWN_ID],
      [w.pnm, w.pnm],
    ]) {
      const r = await setGraduationOrder(w.db, w.admin, {
        accountTypeIds,
        graduatingTypeId: w.pnm,
      });
      expect(r.ok, JSON.stringify(accountTypeIds)).toBe(false);
    }
    expect(await w.order()).toEqual(before);
  });
});

describe("graduating members", () => {
  it("Confirm graduating gives each member the Graduating makes members type for the term, leaves earlier terms alone and skips anyone already of that type", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const a = await w.member({ [w.past]: w.pnm, [w.now]: w.active });
    const b = await w.member({ [w.past]: w.pnm, [w.now]: w.pnm });
    const done = await w.member({ [w.now]: w.alumni });
    const { graduateMembers } = await w.actions();

    let result;
    const entries = await w.audited(async () => {
      result = await graduateMembers(w.db, officer, {
        memberIds: [a, b, done],
        termId: w.now,
      });
    });
    expect(result).toMatchObject({ ok: true });
    expect([...result!.data.graduated].sort()).toEqual([a, b].sort());
    for (const id of [a, b]) {
      expect(await w.typeOf(id, w.now)).toBe(w.alumni);
      expect(await w.typeOf(id, w.past)).toBe(w.pnm);
    }
    expect(entries.map((e) => e.recordId).sort()).toEqual([a, b].sort());
    for (const e of entries) {
      expect(e.recordType).toBe("member");
      expect(e.actorMemberId).toBe(officer.memberId);
    }
  });

  it("Confirm graduating for a later term changes only that term, and an earlier term can't be chosen", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const a = await w.member({ [w.past]: w.pnm, [w.now]: w.active });
    const { graduateMembers } = await w.actions();

    const r = await graduateMembers(w.db, officer, {
      memberIds: [a],
      termId: w.later,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.typeOf(a, w.later)).toBe(w.alumni);
    expect(await w.typeOf(a, w.now)).toBe(w.active);

    const refused = await graduateMembers(w.db, officer, {
      memberIds: [a],
      termId: w.past,
    });
    expect(refused.ok).toBe(false);
    expect(await w.typeOf(a, w.past)).toBe(w.pnm);
  });

  it("Confirm graduating 20 members saves them in one transaction with an audit entry for each", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) {
      ids.push(await w.member({ [w.now]: w.active }));
    }
    const { graduateMembers } = await w.actions();
    const graduate = () =>
      graduateMembers(w.db, officer, { memberIds: ids, termId: w.now });
    const types = () => Promise.all(ids.map((id) => w.typeOf(id, w.now)));

    // The last member's write fails in the database: nobody may be left changed.
    await w.client.exec(`
      create function refuse_one() returns trigger language plpgsql as $$
      begin
        if new.member_id = '${ids[19]}' then raise exception 'refused'; end if;
        return new;
      end $$;
      create trigger refuse_one before insert or update on member_account_types
        for each row execute function refuse_one();
    `);
    const failed = await w.audited(async () => {
      const r = await graduate().catch(() => ({ ok: false }));
      expect(r.ok).toBe(false);
    });
    expect(await types()).toEqual(ids.map(() => w.active));
    expect(failed).toHaveLength(0);

    await w.client.exec("drop trigger refuse_one on member_account_types");
    const entries = await w.audited(async () => {
      const r = await graduate();
      expect(r.ok, JSON.stringify(r)).toBe(true);
    });
    expect(await types()).toEqual(ids.map(() => w.alumni));
    expect(entries.map((e) => e.recordId).sort()).toEqual([...ids].sort());
  });

  it("Confirm HQ refuses to graduate members for someone without Change a member's status", async () => {
    const w = await ordered();
    const a = await w.member({ [w.now]: w.active });
    // Manage the roster alone isn't enough.
    const officer = await w.officer("manage-the-roster");
    const { graduateMembers } = await w.actions();
    const input = { memberIds: [a], termId: w.now };
    const entries = await w.audited(async () => {
      expect(await graduateMembers(w.db, officer, input)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await graduateMembers(w.db, null, input)).toEqual({
        ok: false,
        error: "not-signed-in",
      });
    });
    expect(await w.typeOf(a, w.now)).toBe(w.active);
    expect(entries).toHaveLength(0);
  });

  it("Confirm the graduation order and graduating are refused while graduation-order is off", async () => {
    const w = await world({ graduationOn: false });
    const officer = await w.officer(
      "change-chapter-settings",
      "change-a-members-status",
    );
    const a = await w.member({ [w.now]: w.active });
    const { setGraduationOrder, graduateMembers } = await w.actions();
    const notFound = { ok: false, error: "not-found" };
    expect(
      await setGraduationOrder(w.db, officer, {
        accountTypeIds: [w.alumni],
        graduatingTypeId: w.alumni,
      }),
    ).toEqual(notFound);
    expect(
      await graduateMembers(w.db, officer, { memberIds: [a], termId: w.now }),
    ).toEqual(notFound);
    expect(await w.typeOf(a, w.now)).toBe(w.active);
  });
});

describe("the officer table without Manage the roster", () => {
  it("Confirm someone with Change a member's status but not Manage the roster can save a status from the officer table, and nothing else", async () => {
    const w = await world();
    const officer = await w.officer("change-a-members-status");
    const a = await w.member({ [w.now]: w.pnm });
    const b = await w.member({ [w.now]: w.pnm });
    const c = await w.member({ [w.now]: w.pnm });
    const d = await w.member({ [w.now]: w.pnm });
    const { saveMemberRows } = await load("server/actions/officer-table.ts");

    let result;
    const entries = await w.audited(async () => {
      result = await saveMemberRows(w.db, officer, [
        { memberId: a, status: w.active },
        { memberId: b, email: "changed@example.test" },
        { memberId: c, positionIds: [] },
        { memberId: d, answers: { [UNKNOWN_ID]: "Biology" } },
      ]);
    });
    expect(result).toMatchObject({
      saved: [a],
      failed: [
        { memberId: b, field: "email" },
        { memberId: c, field: "position" },
        { memberId: d, field: "answers" },
      ],
    });
    expect(await w.typeOf(a, w.now)).toBe(w.active);
    expect(entries.map((e) => e.recordId)).toEqual([a]);
  });
});
