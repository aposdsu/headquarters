// Acceptance tests for the graduation order and graduating members, server
// side. Vitest + PGlite. The screens are in graduation.spec.ts.
//
// The interface these tests (and the specs) build to:
//   server/features/list.ts      a switch named "graduation-order"
//   server/graduation.ts         getGraduationOrder(db) resolves to
//                                { accountTypeIds: string[] }, in order,
//                                deleted types left out
//   server/actions/graduation.ts
//     setGraduationOrder(db, actor, { accountTypeIds })
//         "change-chapter-settings", behind "graduation-order"; replaces the
//         whole order (an empty list is allowed)
//     graduateMembers(db, actor, { termId, members: [{ id, from, to }] })
//         "change-a-members-status", behind "graduation-order"; `from` and
//         `to` are the step the officer was shown. Each member moves only if
//         their status going into the term (the latest one recorded from the
//         current term up to it) is still `from` and the next type in the
//         order is still `to`. Everyone else is left as they are, and the call
//         still answers ok. One transaction, one audit entry (recordType
//         "member") for each member who moves. Data: { graduated: string[],
//         skipped: { statusChanged, orderChanged } }: counts of those left,
//         as statusChanged when their status is no longer `from`, else as
//         orderChanged when the next type in the order is no longer `to`.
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
  // A type the chapter leaves out of the graduation order.
  const outside = await type("Affiliate");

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
      summary: string;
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
    outside,
    term,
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
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return { ...w, admin };
}

/** How many were left where they were, by why. */
const skipped = (statusChanged = 0, orderChanged = 0) => ({
  statusChanged,
  orderChanged,
});

/** One member as the officer was shown them: the step from one type to the next. */
const step = (id: string, from: string, to: string) => ({ id, from, to });

describe("the graduation order", () => {
  it("Confirm the graduation-order feature switch is in the list", async () => {
    const { isFeature } = await load("server/features/list.ts");
    expect(isFeature("graduation-order")).toBe(true);
  });

  it("Confirm an admin can add, remove and move account types in the graduation order, and it is audited", async () => {
    const w = await ordered();
    const { setGraduationOrder } = await w.actions();
    expect(await w.order()).toEqual({
      accountTypeIds: [w.pnm, w.active, w.alumni],
    });

    const entries = await w.audited(async () => {
      const r = await setGraduationOrder(w.db, w.admin, {
        accountTypeIds: [w.alumni, w.pnm],
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    });
    expect(await w.order()).toEqual({ accountTypeIds: [w.alumni, w.pnm] });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.actorMemberId).toBe(w.admin.memberId);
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
      await setGraduationOrder(w.db, exec, { accountTypeIds: [w.active] }),
    ).toEqual({ ok: false, error: "forbidden" });
    for (const accountTypeIds of [
      [w.pnm, UNKNOWN_ID],
      [w.pnm, w.pnm],
    ]) {
      const r = await setGraduationOrder(w.db, w.admin, { accountTypeIds });
      expect(r.ok, JSON.stringify(accountTypeIds)).toBe(false);
    }
    expect(await w.order()).toEqual(before);
  });
});

describe("graduating members", () => {
  it("Confirm graduating moves each member one step along the order from their own status, and leaves earlier terms alone", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const a = await w.member({ [w.past]: w.pnm, [w.now]: w.active });
    const b = await w.member({ [w.past]: w.pnm, [w.now]: w.pnm });
    // Already recorded as something else for a later term.
    const c = await w.member({ [w.now]: w.pnm, [w.later]: w.pnm });
    const { graduateMembers } = await w.actions();

    let result;
    const entries = await w.audited(async () => {
      result = await graduateMembers(w.db, officer, {
        termId: w.now,
        members: [
          step(a, w.active, w.alumni),
          step(b, w.pnm, w.active),
          step(c, w.pnm, w.active),
        ],
      });
    });
    expect(result).toMatchObject({ ok: true });
    expect([...result!.data.graduated].sort()).toEqual([a, b, c].sort());
    expect(await w.typeOf(a, w.now)).toBe(w.alumni);
    // A new member class becomes active, not alumni.
    expect(await w.typeOf(b, w.now)).toBe(w.active);
    expect(await w.typeOf(c, w.now)).toBe(w.active);
    expect(await w.typeOf(c, w.later)).toBe(w.pnm);
    expect(result!.data.skipped).toEqual(skipped());
    expect(await w.typeOf(a, w.past)).toBe(w.pnm);
    expect(await w.typeOf(b, w.past)).toBe(w.pnm);
    expect(entries.map((e) => e.recordId).sort()).toEqual([a, b, c].sort());
    for (const e of entries) {
      expect(e.recordType).toBe("member");
      expect(e.actorMemberId).toBe(officer.memberId);
    }
  });

  it("Confirm the audit entry for a graduated member names the status they left and the one they moved to", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const a = await w.member({ [w.now]: w.active });
    const b = await w.member({ [w.now]: w.pnm });
    const { graduateMembers } = await w.actions();

    const entries = await w.audited(async () => {
      const r = await graduateMembers(w.db, officer, {
        termId: w.now,
        members: [step(a, w.active, w.alumni), step(b, w.pnm, w.active)],
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    });
    expect(
      Object.fromEntries(entries.map((e) => [e.recordId, e.summary])),
    ).toEqual({
      [a]: "Graduated a member from Brother T to Graduate T",
      [b]: "Graduated a member from Pledge T to Brother T",
    });
  });

  it("Confirm someone at the end of the order, outside it or with no status is left as they are, whatever step is sent for them", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const last = await w.member({ [w.now]: w.alumni });
    const outside = await w.member({ [w.now]: w.outside });
    // A status from an earlier term only counts for that term.
    const none = await w.member({ [w.past]: w.pnm });
    const moves = await w.member({ [w.now]: w.pnm });
    const { graduateMembers } = await w.actions();

    let result;
    const entries = await w.audited(async () => {
      result = await graduateMembers(w.db, officer, {
        termId: w.now,
        members: [
          step(last, w.alumni, w.pnm),
          step(outside, w.outside, w.pnm),
          step(none, w.pnm, w.active),
          step(moves, w.pnm, w.active),
        ],
      });
    });
    // No status isn't the one shown; for the other two the status still is, and
    // the order has no such step.
    expect(result).toMatchObject({
      ok: true,
      data: { graduated: [moves], skipped: skipped(1, 2) },
    });
    expect(await w.typeOf(last, w.now)).toBe(w.alumni);
    expect(await w.typeOf(outside, w.now)).toBe(w.outside);
    expect(await w.typeOf(none, w.now)).toBeUndefined();
    expect(await w.typeOf(none, w.past)).toBe(w.pnm);
    expect(await w.typeOf(moves, w.now)).toBe(w.active);
    expect(entries.map((e) => e.recordId)).toEqual([moves]);
  });

  it("Confirm nobody moves when their status or the graduation order is no longer what the officer was shown", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    // Shown as a new member, but active by now.
    const changed = await w.member({ [w.now]: w.active });
    const a = await w.member({ [w.now]: w.pnm });
    const { graduateMembers, setGraduationOrder } = await w.actions();
    const nobody = (why: ReturnType<typeof skipped>) => ({
      ok: true,
      data: { graduated: [], skipped: why },
    });

    const entries = await w.audited(async () => {
      // A step that skips one is never the next one.
      expect(
        await graduateMembers(w.db, officer, {
          termId: w.now,
          members: [step(changed, w.pnm, w.active), step(a, w.pnm, w.alumni)],
        }),
      ).toMatchObject(nobody(skipped(1, 1)));
    });
    expect(entries).toHaveLength(0);

    // Another admin takes the second step out after the officer looked.
    for (const accountTypeIds of [[w.pnm, w.alumni], []]) {
      const saved = await setGraduationOrder(w.db, w.admin, { accountTypeIds });
      expect(saved.ok, JSON.stringify(saved)).toBe(true);
      expect(
        await graduateMembers(w.db, officer, {
          termId: w.now,
          members: [step(a, w.pnm, w.active)],
        }),
      ).toMatchObject(nobody(skipped(0, 1)));
    }
    expect(await w.typeOf(changed, w.now)).toBe(w.active);
    expect(await w.typeOf(a, w.now)).toBe(w.pnm);
  });

  it("Confirm a second officer's identical request, and the same officer's repeat, move nobody a second step", async () => {
    const w = await ordered();
    const first = await w.officer("change-a-members-status");
    const second = await w.officer("change-a-members-status");
    const a = await w.member({ [w.now]: w.pnm });
    const b = await w.member({ [w.now]: w.active });
    const { graduateMembers } = await w.actions();
    const input = {
      termId: w.now,
      members: [step(a, w.pnm, w.active), step(b, w.active, w.alumni)],
    };
    const r = await graduateMembers(w.db, first, input);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const entries = await w.audited(async () => {
      for (const officer of [second, first]) {
        expect(await graduateMembers(w.db, officer, input)).toMatchObject({
          ok: true,
          data: { graduated: [], skipped: skipped(2) },
        });
      }
    });
    expect(entries).toHaveLength(0);
    expect(await w.typeOf(a, w.now)).toBe(w.active);
    expect(await w.typeOf(b, w.now)).toBe(w.alumni);
  });

  it("Confirm two officers graduating the same people at once move each of them one step, once", async () => {
    const w = await ordered();
    const first = await w.officer("change-a-members-status");
    const second = await w.officer("change-a-members-status");
    const a = await w.member({ [w.now]: w.pnm });
    const b = await w.member({ [w.now]: w.active });
    const { graduateMembers } = await w.actions();
    const input = {
      termId: w.now,
      members: [step(a, w.pnm, w.active), step(b, w.active, w.alumni)],
    };

    let results: {
      ok: boolean;
      data: { graduated: string[]; skipped: ReturnType<typeof skipped> };
    }[] = [];
    const entries = await w.audited(async () => {
      results = await Promise.all([
        graduateMembers(w.db, first, input),
        graduateMembers(w.db, second, input),
      ]);
    });
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(results.map((r) => r.data.graduated.length).sort()).toEqual([0, 2]);
    expect(results.map((r) => r.data.skipped.statusChanged).sort()).toEqual([
      0, 2,
    ]);
    expect(results.map((r) => r.data.skipped.orderChanged)).toEqual([0, 0]);
    expect(entries.map((e) => e.recordId).sort()).toEqual([a, b].sort());
    expect(await w.typeOf(a, w.now)).toBe(w.active);
    expect(await w.typeOf(b, w.now)).toBe(w.alumni);
  });

  it("Confirm graduating for a later term starts from the latest status recorded up to it, changes only that term, and an earlier term can't be chosen", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const furthest = (await w.term("Spring 2028", "2028-01-18", "2028-05-12"))
      .id;
    const a = await w.member({ [w.past]: w.pnm, [w.now]: w.active });
    // Already recorded as active for next fall.
    const b = await w.member({ [w.now]: w.pnm, [w.later]: w.active });
    const { graduateMembers } = await w.actions();

    const r = await graduateMembers(w.db, officer, {
      termId: w.later,
      members: [step(a, w.active, w.alumni)],
    });
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      data: { graduated: [a] },
    });
    expect(await w.typeOf(a, w.later)).toBe(w.alumni);
    expect(await w.typeOf(a, w.now)).toBe(w.active);

    // Nothing is recorded for the furthest term, so the nearest earlier one
    // counts, not this term's.
    expect(
      await graduateMembers(w.db, officer, {
        termId: furthest,
        members: [step(b, w.active, w.alumni)],
      }),
    ).toMatchObject({ ok: true, data: { graduated: [b] } });
    expect(await w.typeOf(b, furthest)).toBe(w.alumni);
    expect(await w.typeOf(b, w.later)).toBe(w.active);
    expect(await w.typeOf(b, w.now)).toBe(w.pnm);

    const refused = await graduateMembers(w.db, officer, {
      termId: w.past,
      members: [step(a, w.pnm, w.active)],
    });
    expect(refused).toMatchObject({ ok: false, error: "invalid-input" });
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
      graduateMembers(w.db, officer, {
        termId: w.now,
        members: ids.map((id) => step(id, w.active, w.alumni)),
      });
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
    const input = { termId: w.now, members: [step(a, w.active, w.alumni)] };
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
      await setGraduationOrder(w.db, officer, { accountTypeIds: [w.alumni] }),
    ).toEqual(notFound);
    expect(
      await graduateMembers(w.db, officer, {
        termId: w.now,
        members: [step(a, w.active, w.alumni)],
      }),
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

describe("A page left open while the account is deleted", () => {
  it("Confirm graduating leaves a deleted member's status as it was, counts them as skipped and graduates the others", async () => {
    const w = await ordered();
    const officer = await w.officer("change-a-members-status");
    const goes = await w.member({ [w.now]: w.pnm });
    const stays = await w.member({ [w.now]: w.pnm });

    process.env.BETTER_AUTH_SECRET ??=
      "test-secret-0123456789-abcdefghijklmnop";
    process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
    const eraser = await w.officer("delete-an-account", "change-permissions");
    await w.client.query(
      "insert into feature_switch (name, state) values ('remove-members', 'everyone')",
    );
    (await load("server/features/check.ts")).clearSwitchCache();
    const members = await load("server/actions/members.ts");
    const gone = await members.deleteAccount(w.db, eraser, { memberId: goes });
    expect(gone.ok, JSON.stringify(gone)).toBe(true);

    const { graduateMembers } = await w.actions();
    const r = await graduateMembers(w.db, officer, {
      termId: w.now,
      members: [goes, stays].map((id) => step(id, w.pnm, w.active)),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.graduated).toEqual([stays]);
    expect(r.data.skipped).toEqual(skipped(1));
    expect(await w.typeOf(goes, w.now)).toBe(w.pnm);
    expect(await w.typeOf(stays, w.now)).toBe(w.active);
  });
});
