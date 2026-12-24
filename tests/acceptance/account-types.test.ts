// Acceptance tests for account types, server side: the
// migration's new columns, the five account type actions, the two readers, and
// what "builds on" does to the permission check. Vitest + PGlite. The screens
// are in account-types.spec.ts (Playwright). Everything that changes data is
// tested here, not in the browser, because every e2e spec shares one seeded
// database; the specs only create and delete types of their own.
//
// The interface these tests build to:
//   migration           account_types gains plural_name text,
//                       sort_order integer and deleted_at timestamptz;
//                       the unique name holds among non-deleted types only
//   server/actions/account-types.ts   createAccountType({ id?, name, pluralName,
//                       buildsOnId? }), editAccountType({ id, name, pluralName,
//                       buildsOnId }), moveAccountType({ id, direction }),
//                       deleteAccountType({ id }): permission
//                       "change-chapter-settings", behind "chapter-setup", audit
//                       recordType "account-type". Data: { id, name, pluralName,
//                       buildsOnId } (delete: { id, name }).
//   server/account-types.ts   listAccountTypes(db) and getAccountType(db, id):
//                       { id, name, pluralName, buildsOnId, buildsOnName,
//                       memberCount }, non-deleted only, in sort order
//   server/permissions/check.ts   loadAccess gains accountTypeIds: the member's
//                       account type today plus every type it builds on
//   server/actions/account-types.ts   readBuildsOnChange, a read with
//                       editAccountType's input, permission, switch and
//                       refusals, that changes and audits nothing. Data: what
//                       would change for the type's members,
//                       { members (still in the chapter, with the type this
//                       term; with none, everything else is empty),
//                       amounts: [{ requirement, kind, from, to }] (this term,
//                       in the kind's unit, minutes for hours; null: not
//                       owed), dues: { from, to } | null (this term, cents;
//                       null inside: no dues), otherDues: [{ term, from, to }]
//                       (each other term it changes where someone still in the
//                       chapter had the type, in the terms' order),
//                       roles: { added, removed }, meantFor:
//                       { announcements, tasks, events, calendars,
//                       profileFields }, overpaid: [{ term, members:
//                       [{ name, paidCents, overCents }] }] (one per term,
//                       this one included, in the terms' order, of the members
//                       who had the type then) }
//
// "This term" for a member count: the term whose dates include today in the
// chapter's time zone, or between terms the term marked current. The delete
// check refuses a type members have this term, and also one they have in the
// term marked current, which it then names.
//
// Manual checks left out (not automatable here):
//   - The "See them in Members" link in the delete refusal dialog (the roster
//     isn't built yet).
//   - That a member's roster tab order follows the order set here (no roster yet).
//   - Setting a member's account type, and the graduation order column: out of
//     scope here.
import { randomUUID } from "node:crypto";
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;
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
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const SWITCH = "chapter-setup";
const UNKNOWN_ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";

type AccountType = {
  id: string;
  name: string;
  pluralName: string;
  buildsOnId: string | null;
  buildsOnName: string | null;
  memberCount: number;
};

// ---- the world ------------------------------------------------------------

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  // Spring 2027 includes the pinned day (2027-02-10) and is current; Fall 2026
  // is over.
  const spring = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const fall = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: spring.id,
      memberId: m.id,
    });
    return m;
  };
  const switchState = (state: string) =>
    insert(s.featureSwitches, { name: SWITCH, state });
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

  const actions = await load("@root/server/actions/account-types.ts");
  const readers = await load("@root/server/account-types.ts");
  const list = async () =>
    (await readers.listAccountTypes(db)) as AccountType[];
  const names = async () => (await list()).map((a) => a.name);

  const setup = async () => {
    await switchState("everyone");
    const me = await grantedOnly("change-chapter-settings");
    return { me, actor: { memberId: me.id } };
  };
  const { me, actor } = await setup();

  const create = async (
    name: string,
    pluralName: string,
    buildsOnId: string | null = null,
  ) => {
    const r = await actions.createAccountType(db, actor, {
      name,
      pluralName,
      buildsOnId,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data as {
      id: string;
      name: string;
      pluralName: string;
      buildsOnId: string | null;
    };
  };
  /** Gives the member this account type in a term. */
  const give = (memberId: string, termId: string, accountTypeId: string) =>
    insert(s.memberAccountTypes, { memberId, termId, accountTypeId });
  /** The rows the action added to the audit log, newest last. */
  const audited = async (fn: () => Promise<unknown>) => {
    const before = new Set((await auditRows()).map((r) => r.id));
    await fn();
    return (await auditRows()).filter((r) => !before.has(r.id));
  };
  const deletedAt = async (id: string) =>
    (
      await t.client.query(
        "select deleted_at from account_types where id = $1",
        [id],
      )
    ).rows[0]?.deleted_at ?? null;

  return {
    ...t,
    s,
    actions,
    readers,
    me,
    actor,
    spring,
    fall,
    insert,
    member,
    admin,
    grantedOnly,
    switchState,
    auditRows,
    audited,
    list,
    names,
    create,
    give,
    deletedAt,
  };
}

/** Potential New Member <- Active <- Alumni (each builds on the one before). */
async function chain() {
  const w = await world();
  const pnm = await w.create("Potential New Member", "Potential New Members");
  const active = await w.create("Active", "Actives", pnm.id);
  const alumni = await w.create("Alumni", "Alumni", active.id);
  return { ...w, pnm, active, alumni };
}

// ---------------------------------------------------------------------------

describe("The account_types table", () => {
  it("Confirm a type has a plural name and a sort order, and its name is unique only among types that aren't deleted", async () => {
    const w = await world();
    const sql = (text: string, values: unknown[] = []) =>
      w.client.query(text, values);

    await sql(
      "insert into account_types (name, plural_name, sort_order) values ('Active', 'Actives', 1)",
    );
    await expect(
      sql(
        "insert into account_types (name, plural_name, sort_order) values ('Active', 'Actives', 2)",
      ),
    ).rejects.toThrow();

    await sql("update account_types set deleted_at = now()");
    await sql(
      "insert into account_types (name, plural_name, sort_order) values ('Active', 'Actives', 3)",
    );
    expect(
      (await sql("select count(*)::int as n from account_types")).rows[0].n,
    ).toBe(2);
  });
});

describe("Creating account types", () => {
  it("Confirm creating Potential New Member, Active and Alumni lists them in that order, each with its plural name, what it builds on and no members", async () => {
    const w = await world();
    const pnm = await w.create("Potential New Member", "Potential New Members");
    const active = await w.create("Active", "Actives", pnm.id);
    await w.create("Alumni", "Alumni");

    expect(pnm).toMatchObject({
      name: "Potential New Member",
      pluralName: "Potential New Members",
      buildsOnId: null,
    });
    expect(typeof pnm.id).toBe("string");
    expect(active.buildsOnId).toBe(pnm.id);

    expect(await w.list()).toEqual([
      {
        id: pnm.id,
        name: "Potential New Member",
        pluralName: "Potential New Members",
        buildsOnId: null,
        buildsOnName: null,
        memberCount: 0,
      },
      {
        id: active.id,
        name: "Active",
        pluralName: "Actives",
        buildsOnId: pnm.id,
        buildsOnName: "Potential New Member",
        memberCount: 0,
      },
      expect.objectContaining({
        name: "Alumni",
        pluralName: "Alumni",
        buildsOnId: null,
        buildsOnName: null,
      }),
    ]);
    expect(await w.readers.getAccountType(w.db, active.id)).toEqual(
      (await w.list())[1],
    );
  });

  it("Confirm a new type goes last, and an empty chapter has no types", async () => {
    const w = await world();
    expect(await w.list()).toEqual([]);
    await w.create("Zeta", "Zetas");
    await w.create("Alpha", "Alphas");
    await w.create("Mid", "Mids");
    expect(await w.names()).toEqual(["Zeta", "Alpha", "Mid"]);
  });

  it("Confirm sending the same id twice makes one type, logged once", async () => {
    const w = await world();
    const input = { id: UNKNOWN_ID, name: "Active", pluralName: "Actives" };
    const first = await w.actions.createAccountType(w.db, w.actor, input);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect(first.data.id).toBe(UNKNOWN_ID);
    await w.actions.createAccountType(w.db, w.actor, input);
    expect(await w.names()).toEqual(["Active"]);
    const logged = (await w.auditRows()).filter(
      (row) => row.recordId === UNKNOWN_ID,
    );
    expect(logged).toHaveLength(1);
  });

  it("Confirm the names are trimmed and must be 1 to 40 characters", async () => {
    const w = await world();
    const ok = await w.create("  Half active ", "  Half actives ");
    expect(ok.name).toBe("Half active");
    expect(ok.pluralName).toBe("Half actives");

    const exact = await w.actions.createAccountType(w.db, w.actor, {
      name: "x".repeat(40),
      pluralName: "y".repeat(40),
    });
    expect(exact.ok, JSON.stringify(exact)).toBe(true);

    for (const [name, pluralName, field] of [
      ["", "Plural", "name"],
      ["   ", "Plural", "name"],
      ["x".repeat(41), "Plural", "name"],
      ["Name", "", "pluralName"],
      ["Name", "   ", "pluralName"],
      ["Name", "y".repeat(41), "pluralName"],
    ] as const) {
      const r = await w.actions.createAccountType(w.db, w.actor, {
        name,
        pluralName,
      });
      expect(r.error, `${name}|${pluralName}`).toBe("invalid-input");
      expect(r.fieldErrors[field], `${name}|${pluralName}`).toBeDefined();
    }
    expect(await w.names()).toEqual(["Half active", "x".repeat(40)]);
  });

  it("Confirm a name already taken is refused with the screen's message, whatever its case, and nothing is saved or audited", async () => {
    const w = await world();
    await w.create("Active", "Actives");
    const audit = (await w.auditRows()).length;

    const same = await w.actions.createAccountType(w.db, w.actor, {
      name: "Active",
      pluralName: "Others",
    });
    expect(same.error).toBe("invalid-input");
    expect(same.fieldErrors.name).toEqual([
      "There's already an account type called Active.",
    ]);

    const lower = await w.actions.createAccountType(w.db, w.actor, {
      name: "active",
      pluralName: "Others",
    });
    expect(lower.error).toBe("invalid-input");
    expect(lower.fieldErrors.name).toHaveLength(1);
    expect(lower.fieldErrors.name[0]).toMatch(
      /^There's already an account type called /,
    );

    expect(await w.names()).toEqual(["Active"]);
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm the name of a deleted type can be used again", async () => {
    const w = await world();
    const first = await w.create("Associate", "Associates");
    expect(
      (await w.actions.deleteAccountType(w.db, w.actor, { id: first.id })).ok,
    ).toBe(true);
    const again = await w.create("Associate", "Associates");
    expect(again.id).not.toBe(first.id);
    expect(await w.names()).toEqual(["Associate"]);
  });

  it("Confirm 'builds on' must be a type that exists and isn't deleted", async () => {
    const w = await world();
    const gone = await w.create("Gone", "Gones");
    await w.actions.deleteAccountType(w.db, w.actor, { id: gone.id });
    for (const buildsOnId of [UNKNOWN_ID, gone.id]) {
      const r = await w.actions.createAccountType(w.db, w.actor, {
        name: "Active",
        pluralName: "Actives",
        buildsOnId,
      });
      expect(r.error, buildsOnId).toBe("not-found");
    }
    expect(await w.names()).toEqual([]);
  });

  it("Confirm creating a type writes one audit entry naming it and who made it", async () => {
    const w = await world();
    const rows = await w.audited(() => w.create("Active", "Actives"));
    const [created] = await w.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorMemberId: w.me.id,
      recordType: "account-type",
      recordId: created!.id,
      recordName: "Active",
    });
    expect(rows[0]!.summary.length).toBeGreaterThan(0);
  });
});

describe("Editing account types", () => {
  it("Confirm editing changes the name, plural name and what it builds on, and is audited once", async () => {
    const w = await chain();
    const rows = await w.audited(async () => {
      const r = await w.actions.editAccountType(w.db, w.actor, {
        id: w.alumni.id,
        name: "Alumnus",
        pluralName: "Alumni and alumnae",
        buildsOnId: w.pnm.id,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.data).toEqual({
        id: w.alumni.id,
        name: "Alumnus",
        pluralName: "Alumni and alumnae",
        buildsOnId: w.pnm.id,
      });
    });
    const now = await w.readers.getAccountType(w.db, w.alumni.id);
    expect(now).toMatchObject({
      name: "Alumnus",
      pluralName: "Alumni and alumnae",
      buildsOnId: w.pnm.id,
      buildsOnName: "Potential New Member",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorMemberId: w.me.id,
      recordType: "account-type",
      recordId: w.alumni.id,
      recordName: "Alumnus",
    });
    // Its place in the order doesn't change.
    expect(await w.names()).toEqual([
      "Potential New Member",
      "Active",
      "Alumnus",
    ]);
  });

  it("Confirm a type can be saved with its own name, and set back to build on nothing", async () => {
    const w = await chain();
    const r = await w.actions.editAccountType(w.db, w.actor, {
      id: w.active.id,
      name: "Active",
      pluralName: "Actives",
      buildsOnId: null,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(
      (await w.readers.getAccountType(w.db, w.active.id)).buildsOnId,
    ).toBeNull();
  });

  it("Confirm a name another type has is refused, and the type is unchanged", async () => {
    const w = await chain();
    const audit = (await w.auditRows()).length;
    const r = await w.actions.editAccountType(w.db, w.actor, {
      id: w.alumni.id,
      name: "Active",
      pluralName: "Alumni",
      buildsOnId: w.active.id,
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.name).toEqual([
      "There's already an account type called Active.",
    ]);
    expect((await w.readers.getAccountType(w.db, w.alumni.id)).name).toBe(
      "Alumni",
    );
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm an unknown id, or an unknown or deleted 'builds on', is not found", async () => {
    const w = await chain();
    const unknown = await w.actions.editAccountType(w.db, w.actor, {
      id: UNKNOWN_ID,
      name: "Nobody",
      pluralName: "Nobodies",
      buildsOnId: null,
    });
    expect(unknown.error).toBe("not-found");

    const gone = await w.create("Gone", "Gones");
    await w.actions.deleteAccountType(w.db, w.actor, { id: gone.id });
    for (const buildsOnId of [UNKNOWN_ID, gone.id]) {
      const r = await w.actions.editAccountType(w.db, w.actor, {
        id: w.alumni.id,
        name: "Alumni",
        pluralName: "Alumni",
        buildsOnId,
      });
      expect(r.error, buildsOnId).toBe("not-found");
    }
  });

  it("Confirm the same name rules apply when editing", async () => {
    const w = await chain();
    for (const [name, pluralName, field] of [
      ["", "Alumni", "name"],
      ["x".repeat(41), "Alumni", "name"],
      ["Alumni", "", "pluralName"],
      ["Alumni", "y".repeat(41), "pluralName"],
    ] as const) {
      const r = await w.actions.editAccountType(w.db, w.actor, {
        id: w.alumni.id,
        name,
        pluralName,
        buildsOnId: null,
      });
      expect(r.error, `${name}|${pluralName}`).toBe("invalid-input");
      expect(r.fieldErrors[field]).toBeDefined();
    }
  });
});

describe("Account types that build on each other can't loop", () => {
  const LOOP =
    /^.+ builds on .+ already, so .+ can't build on .+\. Choose another type\.$/;

  it("Confirm Potential New Member can't be made to build on Active when Active builds on it, with the screen's message", async () => {
    const w = await chain();
    const audit = (await w.auditRows()).length;
    const r = await w.actions.editAccountType(w.db, w.actor, {
      id: w.pnm.id,
      name: "Potential New Member",
      pluralName: "Potential New Members",
      buildsOnId: w.active.id,
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.buildsOnId).toEqual([
      "Active builds on Potential New Member already, so Potential New Member can't build on Active. Choose another type.",
    ]);
    expect(
      (await w.readers.getAccountType(w.db, w.pnm.id)).buildsOnId,
    ).toBeNull();
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm a loop through a longer chain is refused", async () => {
    const w = await chain(); // PNM <- Active <- Alumni
    const r = await w.actions.editAccountType(w.db, w.actor, {
      id: w.pnm.id,
      name: "Potential New Member",
      pluralName: "Potential New Members",
      buildsOnId: w.alumni.id,
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.buildsOnId).toHaveLength(1);
    expect(r.fieldErrors.buildsOnId[0]).toMatch(LOOP);
    expect(
      (await w.readers.getAccountType(w.db, w.pnm.id)).buildsOnId,
    ).toBeNull();
  });

  it("Confirm a type can't build on itself", async () => {
    const w = await chain();
    const r = await w.actions.editAccountType(w.db, w.actor, {
      id: w.active.id,
      name: "Active",
      pluralName: "Actives",
      buildsOnId: w.active.id,
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.buildsOnId).toHaveLength(1);
    expect((await w.readers.getAccountType(w.db, w.active.id)).buildsOnId).toBe(
      w.pnm.id,
    );
  });

  it("Confirm building on a type further up the chain is fine, and so is moving a type to another branch", async () => {
    const w = await chain();
    const skip = await w.actions.editAccountType(w.db, w.actor, {
      id: w.alumni.id,
      name: "Alumni",
      pluralName: "Alumni",
      buildsOnId: w.pnm.id,
    });
    expect(skip.ok, JSON.stringify(skip)).toBe(true);
    const other = await w.create("Associate", "Associates");
    const move = await w.actions.editAccountType(w.db, w.actor, {
      id: w.active.id,
      name: "Active",
      pluralName: "Actives",
      buildsOnId: other.id,
    });
    expect(move.ok, JSON.stringify(move)).toBe(true);
  });
});

describe("Moving account types", () => {
  it("Confirm moving a type up or down swaps it with its neighbour, and each move is audited once", async () => {
    const w = await chain();
    const up = await w.audited(async () => {
      const r = await w.actions.moveAccountType(w.db, w.actor, {
        id: w.alumni.id,
        direction: "up",
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    });
    expect(await w.names()).toEqual([
      "Potential New Member",
      "Alumni",
      "Active",
    ]);
    expect(up).toHaveLength(1);
    expect(up[0]).toMatchObject({
      actorMemberId: w.me.id,
      recordType: "account-type",
    });

    const down = await w.actions.moveAccountType(w.db, w.actor, {
      id: w.pnm.id,
      direction: "down",
    });
    expect(down.ok).toBe(true);
    expect(await w.names()).toEqual([
      "Alumni",
      "Potential New Member",
      "Active",
    ]);
  });

  it("Confirm the first type can't go up and the last can't go down, and nothing is audited", async () => {
    const w = await chain();
    const audit = (await w.auditRows()).length;
    const first = await w.actions.moveAccountType(w.db, w.actor, {
      id: w.pnm.id,
      direction: "up",
    });
    expect(first.error).toBe("invalid-input");
    expect(first.fieldErrors.direction).toHaveLength(1);
    const last = await w.actions.moveAccountType(w.db, w.actor, {
      id: w.alumni.id,
      direction: "down",
    });
    expect(last.error).toBe("invalid-input");
    expect(last.fieldErrors.direction).toHaveLength(1);
    expect(await w.names()).toEqual([
      "Potential New Member",
      "Active",
      "Alumni",
    ]);
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm a deleted type is skipped when moving, and a type made after a delete goes last", async () => {
    const w = await world();
    const a = await w.create("Alpha", "Alphas");
    const b = await w.create("Beta", "Betas");
    const c = await w.create("Gamma", "Gammas");
    expect(
      (await w.actions.deleteAccountType(w.db, w.actor, { id: b.id })).ok,
    ).toBe(true);
    const r = await w.actions.moveAccountType(w.db, w.actor, {
      id: c.id,
      direction: "up",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.names()).toEqual(["Gamma", "Alpha"]);
    const up = await w.actions.moveAccountType(w.db, w.actor, {
      id: c.id,
      direction: "up",
    });
    expect(up.error).toBe("invalid-input");
    await w.create("Delta", "Deltas");
    expect(await w.names()).toEqual(["Gamma", "Alpha", "Delta"]);
    expect(a.id).toBeTruthy();
  });

  it("Confirm any other direction is refused", async () => {
    const w = await chain();
    const r = await w.actions.moveAccountType(w.db, w.actor, {
      id: w.active.id,
      direction: "sideways",
    });
    expect(r.error).toBe("invalid-input");
  });
});

describe("Members' counts this term", () => {
  it("Confirm a type's count is the members whose account type this term is that type", async () => {
    const w = await chain();
    for (let i = 0; i < 3; i++) {
      await w.give((await w.member()).id, w.spring.id, w.active.id);
    }
    await w.give((await w.member()).id, w.spring.id, w.pnm.id);
    // Past terms don't count, even for a member who has another type now.
    const was = await w.member();
    await w.give(was.id, w.fall.id, w.active.id);
    await w.give(was.id, w.spring.id, w.alumni.id);

    const count = Object.fromEntries(
      (await w.list()).map((a) => [a.name, a.memberCount]),
    );
    expect(count).toEqual({
      "Potential New Member": 1,
      Active: 3,
      Alumni: 1,
    });
  });
});

describe("Deleting account types", () => {
  it("Confirm a type members have this term is refused with the member count, and nothing changes", async () => {
    const w = await chain();
    for (let i = 0; i < 52; i++) {
      await w.give((await w.member()).id, w.spring.id, w.alumni.id);
    }
    const audit = (await w.auditRows()).length;
    const r = await w.actions.deleteAccountType(w.db, w.actor, {
      id: w.alumni.id,
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.id).toEqual([
      "52 members have it this term. Give them another status first.",
    ]);
    expect(await w.names()).toContain("Alumni");
    expect(await w.deletedAt(w.alumni.id)).toBeNull();
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm one member says '1 member has it this term.'", async () => {
    const w = await chain();
    await w.give((await w.member()).id, w.spring.id, w.alumni.id);
    const r = await w.actions.deleteAccountType(w.db, w.actor, {
      id: w.alumni.id,
    });
    expect(r.fieldErrors.id).toEqual([
      "1 member has it this term. Give them another status first.",
    ]);
  });

  it("Confirm a type only a past term used can be deleted: it is soft deleted, the past record stays, and the delete is audited", async () => {
    const w = await chain();
    const old = await w.member();
    await w.give(old.id, w.fall.id, w.alumni.id);
    await w.give(old.id, w.spring.id, w.active.id);

    const rows = await w.audited(async () => {
      const r = await w.actions.deleteAccountType(w.db, w.actor, {
        id: w.alumni.id,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.data).toEqual({ id: w.alumni.id, name: "Alumni" });
    });
    expect(await w.deletedAt(w.alumni.id)).not.toBeNull();
    expect(await w.names()).toEqual(["Potential New Member", "Active"]);
    expect(await w.readers.getAccountType(w.db, w.alumni.id)).toBeNull();
    const kept = (
      await w.client.query(
        "select account_type_id from member_account_types where member_id = $1 and term_id = $2",
        [old.id, w.fall.id],
      )
    ).rows;
    expect(kept).toEqual([{ account_type_id: w.alumni.id }]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorMemberId: w.me.id,
      recordType: "account-type",
      recordId: w.alumni.id,
      recordName: "Alumni",
    });
  });

  it("Confirm 'this term' is the term today is in, whichever is marked current, and a type members have in a marked term still to come is refused, naming it", async () => {
    // Today is 2027-02-10. A term that includes today but isn't current, and
    // a current term still to start: only the first is counted.
    const w = await world();
    const sql = (text: string, values: unknown[] = []) =>
      w.client.query(text, values);
    await sql("update terms set is_current = false");
    const a = await w.create("Includes today", "Includes");
    const b = await w.create("Marked current", "Marked");
    const c = await w.create("Neither", "Neither");
    const m1 = await w.member();
    const m2 = await w.member();
    const m3 = await w.member();
    // Spring 2027 includes today but isn't current now.
    await w.give(m1.id, w.spring.id, a.id);
    // Fall 2027 is still to come but is made the current term.
    const later = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: true,
    });
    await w.give(m2.id, later.id, b.id);
    // A term that is neither.
    const old = await w.insert(w.s.terms, {
      name: "Fall 2025",
      startsOn: "2025-08-25",
      endsOn: "2025-12-19",
      isCurrent: false,
    });
    await w.give(m3.id, old.id, c.id);

    const first = await w.actions.deleteAccountType(w.db, w.actor, {
      id: a.id,
    });
    expect(first.fieldErrors?.id).toEqual([
      "1 member has it this term. Give them another status first.",
    ]);
    const second = await w.actions.deleteAccountType(w.db, w.actor, {
      id: b.id,
    });
    expect(second.fieldErrors?.id).toEqual([
      "1 member has it in Fall 2027. Give them another status first.",
    ]);
    expect(
      (await w.actions.deleteAccountType(w.db, w.actor, { id: c.id })).ok,
    ).toBe(true);
    const counts = Object.fromEntries(
      (await w.list()).map((t) => [t.name, t.memberCount]),
    );
    expect(counts).toEqual({ "Includes today": 1, "Marked current": 0 });
  });

  it("Confirm a type members have in a term still to come is refused, naming the soonest one, marked current or not", async () => {
    const w = await chain();
    const fall = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: false,
    });
    const summer = await w.insert(w.s.terms, {
      name: "Summer 2027",
      startsOn: "2027-06-01",
      endsOn: "2027-07-30",
      isCurrent: false,
    });
    const m = await w.member();
    await w.give(m.id, fall.id, w.alumni.id);
    await w.give(m.id, summer.id, w.alumni.id);
    const audit = (await w.auditRows()).length;

    const r = await w.actions.deleteAccountType(w.db, w.actor, {
      id: w.alumni.id,
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.id).toEqual([
      "1 member has it in Summer 2027. Give them another status first.",
    ]);
    expect(await w.deletedAt(w.alumni.id)).toBeNull();
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm removed members are left out of a type's count, and don't stop it being deleted", async () => {
    const w = await chain();
    const next = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: false,
    });
    const stays = await w.member();
    const gone = await w.member();
    await w.give(stays.id, w.spring.id, w.alumni.id);
    await w.give(gone.id, w.spring.id, w.alumni.id);
    await w.give(gone.id, next.id, w.alumni.id);
    await w.client.query(
      "update members set removed_at = '2027-02-01T20:00:00Z' where id = $1",
      [gone.id],
    );
    const count = async () =>
      (await w.list()).find((t) => t.name === "Alumni")!.memberCount;
    expect(await count()).toBe(1);
    const refused = await w.actions.deleteAccountType(w.db, w.actor, {
      id: w.alumni.id,
    });
    expect(refused.fieldErrors?.id).toEqual([
      "1 member has it this term. Give them another status first.",
    ]);

    await w.client.query(
      "update member_account_types set account_type_id = $1 where member_id = $2 and term_id = $3",
      [w.active.id, stays.id, w.spring.id],
    );
    expect(await count()).toBe(0);
    const r = await w.actions.deleteAccountType(w.db, w.actor, {
      id: w.alumni.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("Confirm 'today' is the day in the chapter's time zone: a term that ended yesterday in Los Angeles still counts late that evening", async () => {
    const w = await world();
    await w.insert(w.s.chapterSettings, {
      name: "timeZone",
      value: "America/Los_Angeles",
    });
    await w.client.query("update terms set is_current = false");
    // 2027-05-15 03:00 UTC is still the evening of May 14 in Los Angeles.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-15T03:00:00Z"),
    );
    const t = await w.create("Active", "Actives");
    await w.give((await w.member()).id, w.spring.id, t.id); // Spring ends May 14
    const r = await w.actions.deleteAccountType(w.db, w.actor, { id: t.id });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.id).toEqual([
      "1 member has it this term. Give them another status first.",
    ]);
    expect((await w.list())[0]!.memberCount).toBe(1);
  });

  it("Confirm a type another type builds on is refused with the screen's message, until that type is changed or deleted", async () => {
    const w = await chain();
    const audit = (await w.auditRows()).length;
    const r = await w.actions.deleteAccountType(w.db, w.actor, {
      id: w.pnm.id,
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.id).toEqual([
      "Active builds on Potential New Member. Change Active first.",
    ]);
    expect(await w.names()).toContain("Potential New Member");
    expect(await w.auditRows()).toHaveLength(audit);

    // Change Active to build on nothing: now PNM can go.
    await w.actions.editAccountType(w.db, w.actor, {
      id: w.active.id,
      name: "Active",
      pluralName: "Actives",
      buildsOnId: null,
    });
    expect(
      (await w.actions.deleteAccountType(w.db, w.actor, { id: w.pnm.id })).ok,
    ).toBe(true);
  });

  it("Confirm a deleted type no longer stops the type it built on from being deleted", async () => {
    const w = await chain();
    // Alumni builds on Active builds on PNM. Delete from the top down.
    for (const id of [w.alumni.id, w.active.id, w.pnm.id]) {
      const r = await w.actions.deleteAccountType(w.db, w.actor, { id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect(await w.names()).toEqual([]);
  });

  it("Confirm deleting removes the type's grants and feature switch audience rows, and no one else's", async () => {
    const w = await chain();
    const role = await w.insert(w.s.roles, { name: "Some role" });
    const grant = (accountTypeId: string) =>
      w.insert(w.s.grants, {
        roleId: role.id,
        termId: w.spring.id,
        accountTypeId,
      });
    await grant(w.alumni.id);
    await grant(w.active.id);
    const audience = (accountTypeId: string) =>
      w.insert(w.s.featureSwitchAudience, {
        switchName: SWITCH,
        accountTypeId,
      });
    await audience(w.alumni.id);
    await audience(w.active.id);

    const r = await w.actions.deleteAccountType(w.db, w.actor, {
      id: w.alumni.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const grants = await w.client.query(
      "select account_type_id from grants where account_type_id is not null",
    );
    expect(
      grants.rows.map((g: { account_type_id: string }) => g.account_type_id),
    ).toEqual([w.active.id]);
    const switches = await w.client.query(
      "select account_type_id from feature_switch_audience where account_type_id is not null",
    );
    expect(
      switches.rows.map((g: { account_type_id: string }) => g.account_type_id),
    ).toEqual([w.active.id]);
  });
});

describe("Account types and the permission check", () => {
  /** A member with this type today, and a role with one permission given to `to`. */
  async function reach(w: Awaited<ReturnType<typeof chain>>, to: string) {
    const role = await w.insert(w.s.roles, { name: `Role for ${to}` });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "change-the-menu",
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.spring.id,
      accountTypeId: to,
    });
  }
  const accessOf = async (w: { db: unknown }, memberId: string) => {
    const check = await load("@root/server/permissions/check.ts");
    const access = await check.loadAccess(w.db, memberId);
    return { access, can: check.can(access, "change-the-menu") as boolean };
  };

  it("Confirm a role given to Potential New Member reaches an Active member as well as the Potential New Members", async () => {
    const w = await chain();
    const activeMember = await w.member();
    const pnmMember = await w.member();
    await w.give(activeMember.id, w.spring.id, w.active.id);
    await w.give(pnmMember.id, w.spring.id, w.pnm.id);

    await reach(w, w.pnm.id);
    expect((await accessOf(w, activeMember.id)).can).toBe(true);
    expect((await accessOf(w, pnmMember.id)).can).toBe(true);
  });

  it("Confirm a role given to Active does not reach Potential New Members", async () => {
    const w = await chain();
    const activeMember = await w.member();
    const pnmMember = await w.member();
    await w.give(activeMember.id, w.spring.id, w.active.id);
    await w.give(pnmMember.id, w.spring.id, w.pnm.id);

    await reach(w, w.active.id);
    expect((await accessOf(w, activeMember.id)).can).toBe(true);
    expect((await accessOf(w, pnmMember.id)).can).toBe(false);
  });

  it("Confirm a role reaches members through a chain of three, and not the types above it", async () => {
    const w = await chain(); // PNM <- Active <- Alumni
    const alumnus = await w.member();
    const activeMember = await w.member();
    await w.give(alumnus.id, w.spring.id, w.alumni.id);
    await w.give(activeMember.id, w.spring.id, w.active.id);

    await reach(w, w.pnm.id);
    expect((await accessOf(w, alumnus.id)).can).toBe(true);
    expect((await accessOf(w, activeMember.id)).can).toBe(true);
  });

  it("Confirm a role given to a type in the middle of the chain reaches the types that build on it but not the ones below", async () => {
    const w = await chain();
    const alumnus = await w.member();
    const pnmMember = await w.member();
    await w.give(alumnus.id, w.spring.id, w.alumni.id);
    await w.give(pnmMember.id, w.spring.id, w.pnm.id);
    await reach(w, w.active.id);
    expect((await accessOf(w, alumnus.id)).can).toBe(true);
    expect((await accessOf(w, pnmMember.id)).can).toBe(false);
  });

  it("Confirm access lists the member's own type and every type it builds on, and keeps accountTypeId as the member's own", async () => {
    const w = await chain();
    const alumnus = await w.member();
    const pnmMember = await w.member();
    const nobody = await w.member();
    await w.give(alumnus.id, w.spring.id, w.alumni.id);
    await w.give(pnmMember.id, w.spring.id, w.pnm.id);

    const a = (await accessOf(w, alumnus.id)).access;
    expect(a.accountTypeId).toBe(w.alumni.id);
    expect([...a.accountTypeIds].sort()).toEqual(
      [w.alumni.id, w.active.id, w.pnm.id].sort(),
    );
    const p = (await accessOf(w, pnmMember.id)).access;
    expect(p.accountTypeId).toBe(w.pnm.id);
    expect(p.accountTypeIds).toEqual([w.pnm.id]);
    const n = (await accessOf(w, nobody.id)).access;
    expect(n.accountTypeId).toBeNull();
    expect(n.accountTypeIds).toEqual([]);
  });

  it("Confirm the check still finishes when a loop is somehow in the data", async () => {
    const w = await chain();
    await w.client.query(
      "update account_types set builds_on_id = $1 where id = $2",
      [w.active.id, w.pnm.id],
    );
    const m = await w.member();
    await w.give(m.id, w.spring.id, w.active.id);
    const { access } = await accessOf(w, m.id);
    expect([...access.accountTypeIds].sort()).toEqual(
      [w.active.id, w.pnm.id].sort(),
    );
  });
});

describe("Who may change account types, and the chapter-setup switch", () => {
  async function ready() {
    const w = await chain();
    const calls = (who: unknown) => [
      () =>
        w.actions.createAccountType(w.db, who, {
          name: "Associate",
          pluralName: "Associates",
        }),
      () =>
        w.actions.editAccountType(w.db, who, {
          id: w.alumni.id,
          name: "Alumnus",
          pluralName: "Alumni",
          buildsOnId: null,
        }),
      () =>
        w.actions.moveAccountType(w.db, who, {
          id: w.alumni.id,
          direction: "up",
        }),
      () => w.actions.deleteAccountType(w.db, who, { id: w.alumni.id }),
    ];
    const unchanged = async () => {
      expect(await w.names()).toEqual([
        "Potential New Member",
        "Active",
        "Alumni",
      ]);
      expect(await w.deletedAt(w.alumni.id)).toBeNull();
    };
    return { ...w, calls, unchanged };
  }

  it("Confirm a member without 'Change chapter settings' is refused every action, even with 'Change the menu', and nothing changes or is audited", async () => {
    const w = await ready();
    const other = await w.grantedOnly("change-the-menu");
    const audit = (await w.auditRows()).length;
    for (const call of w.calls({ memberId: other.id })) {
      expect(await call()).toEqual({ ok: false, error: "forbidden" });
    }
    await w.unchanged();
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm nobody signed in can change account types", async () => {
    const w = await ready();
    for (const call of w.calls(null)) {
      expect((await call()).error).toBe("not-signed-in");
    }
    await w.unchanged();
  });

  it("Confirm an admin can change account types", async () => {
    const w = await ready();
    const boss = await w.admin();
    const r = await w.actions.createAccountType(
      w.db,
      { memberId: boss.id },
      { name: "Associate", pluralName: "Associates" },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("Confirm every action answers not found while the chapter-setup switch is off, even for an admin, and nothing changes", async () => {
    const w = await ready();
    await w.client.query("update feature_switch set state = 'off'");
    // The app keeps the switch list for a minute, so drop the cached list.
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const boss = await w.admin();
    for (const call of w.calls({ memberId: boss.id })) {
      expect((await call()).error).toBe("not-found");
    }
    await w.unchanged();
  });
});

// ---- what changing "builds on" would change --------------------------------

/**
 * Associate builds on From and is about to build on To. From and To both
 * build on Root, so whatever is Root's stays. Three members are Associates
 * this term; a fourth was only in a past term.
 */
async function moving() {
  const w = await world();
  const root = await w.create("Root", "Roots");
  const from = await w.create("From", "Froms", root.id);
  const to = await w.create("To", "Tos", root.id);
  const type = await w.create("Associate", "Associates", from.id);
  for (let i = 0; i < 3; i++) {
    await w.give((await w.member()).id, w.spring.id, type.id);
  }
  await w.give((await w.member()).id, w.fall.id, type.id);

  const change = (
    buildsOnId: string | null,
    who: unknown = w.actor,
    over: { id?: string; name?: string } = {},
  ) =>
    w.actions.readBuildsOnChange(w.db, who, {
      id: type.id,
      name: "Associate",
      pluralName: "Associates",
      buildsOnId,
      ...over,
    });
  const read = async (buildsOnId: string | null = to.id) => {
    const r = await change(buildsOnId);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  };
  /** A requirement set for a term, with each listed type's own amount. */
  const requirement = async (
    name: string,
    kind: "hours" | "count" | "percentage",
    amounts: [{ id: string }, number][],
    termId = w.spring.id,
  ) => {
    const req = await w.insert(w.s.requirements, {
      name,
      kind,
      color: "blue",
    });
    await w.insert(w.s.requirementTerms, { requirementId: req.id, termId });
    for (const [t, amount] of amounts) {
      await w.insert(w.s.requirementTargets, {
        requirementId: req.id,
        termId,
        accountTypeId: t.id,
        amount,
      });
    }
  };
  /** A term's dues, in cents, for each listed type. */
  const dues = async (
    amounts: [{ id: string }, number][],
    termId = w.spring.id,
  ) => {
    await w.insert(w.s.duesTerms, { termId, dueOn: "2027-03-19" });
    for (const [t, cents] of amounts) {
      await w.insert(w.s.duesAmounts, {
        termId,
        accountTypeId: t.id,
        cents,
      });
    }
  };
  /** A member with this name, an Associate this term unless told otherwise. */
  const named = async (
    firstName: string,
    lastName: string,
    typeId = type.id,
  ) => {
    const m = await w.insert(w.s.members, {
      firstName,
      lastName,
      email: `${firstName.toLowerCase()}@example.test`,
    });
    await w.give(m.id, w.spring.id, typeId);
    return m;
  };
  const paid = (memberId: string, cents: number, termId = w.spring.id) =>
    w.insert(w.s.duesPayments, {
      id: randomUUID(),
      memberId,
      cents,
      paidOn: "2027-02-01",
      duesTermId: termId,
    });
  const ownDues = (memberId: string, cents: number) =>
    w.insert(w.s.memberDues, {
      memberId,
      termId: w.spring.id,
      cents,
      note: "Joined late",
    });
  /** A role granted to each of these types for a term. */
  const role = async (
    name: string,
    types: { id: string }[],
    termId = w.spring.id,
  ) => {
    const r = await w.insert(w.s.roles, { name });
    for (const t of types) {
      await w.insert(w.s.grants, {
        roleId: r.id,
        termId,
        accountTypeId: t.id,
      });
    }
  };
  const turnOff = async (...features: string[]) => {
    for (const name of features) {
      await w.insert(w.s.featureSwitches, { name, state: "off" });
    }
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  return {
    ...w,
    root,
    from,
    to,
    type,
    change,
    read,
    requirement,
    dues,
    named,
    paid,
    ownDues,
    role,
    turnOff,
  };
}

type Moving = Awaited<ReturnType<typeof moving>>;
const fall2027 = (w: Moving) =>
  w.insert(w.s.terms, {
    name: "Fall 2027",
    startsOn: "2027-08-23",
    endsOn: "2027-12-17",
    isCurrent: false,
  });
const remove = (w: Moving, memberId: string) =>
  w.client.query("update members set removed_at = now() where id = $1", [
    memberId,
  ]);

describe("What changing what a type builds on would change", () => {
  it("Confirm the members counted are those with the type this term, and a type nobody has this term counts none", async () => {
    const w = await moving();
    expect((await w.read()).members).toBe(3);

    const empty = await w.create("Empty", "Empties", w.from.id);
    await w.give((await w.member()).id, w.fall.id, empty.id);
    const r = await w.change(w.to.id, w.actor, {
      id: empty.id,
      name: "Empty",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.members).toBe(0);
  });

  it("Confirm the required amounts listed are only those that change this term, with none for what isn't owed, and never an amount set on the type itself", async () => {
    const w = await moving();
    await w.requirement("Service", "hours", [
      [w.from, 600],
      [w.to, 900],
    ]);
    await w.requirement("Meetings", "count", [[w.to, 4]]);
    await w.requirement("Events", "percentage", [[w.from, 75]]);
    // From takes Root's amount; To has its own.
    await w.requirement("Fellowship", "count", [
      [w.root, 2],
      [w.to, 3],
    ]);
    // None of these change for an Associate.
    await w.requirement("Shared", "count", [[w.root, 3]]);
    await w.requirement("Same", "count", [
      [w.from, 5],
      [w.to, 5],
    ]);
    await w.requirement("Own", "hours", [
      [w.from, 60],
      [w.to, 120],
      [w.type, 300],
    ]);
    await w.requirement(
      "Last term",
      "count",
      [
        [w.from, 1],
        [w.to, 9],
      ],
      w.fall.id,
    );

    const { amounts } = await w.read();
    expect(amounts).toHaveLength(4);
    expect(amounts).toEqual(
      expect.arrayContaining([
        { requirement: "Service", kind: "hours", from: 600, to: 900 },
        { requirement: "Meetings", kind: "count", from: null, to: 4 },
        { requirement: "Events", kind: "percentage", from: 75, to: null },
        { requirement: "Fellowship", kind: "count", from: 2, to: 3 },
      ]),
    );
  });

  it("Confirm the dues given are this term's, before and after, when they change", async () => {
    const w = await moving();
    await w.dues([
      [w.from, 12000],
      [w.to, 8500],
    ]);
    await w.dues(
      [
        [w.from, 100],
        [w.to, 200],
      ],
      w.fall.id,
    );
    const data = await w.read();
    expect(data.dues).toEqual({ from: 12000, to: 8500 });
    // Last term's is listed apart, since one of them had the type then.
    expect(data.otherDues).toEqual([{ term: "Fall 2026", from: 100, to: 200 }]);
    // Building on nothing, they have no dues.
    expect((await w.read(null)).dues).toEqual({ from: 12000, to: null });
  });

  it("Confirm a type that starts paying dues through what it builds on is shown as going from no dues", async () => {
    const w = await moving();
    await w.dues([[w.to, 8500]]);
    expect((await w.read()).dues).toEqual({ from: null, to: 8500 });
  });

  it("Confirm no dues change is given when the amount stays the same, is set on the type itself, or nobody has dues", async () => {
    const same = await moving();
    await same.dues([
      [same.from, 5000],
      [same.to, 5000],
    ]);
    expect((await same.read()).dues).toBeNull();

    const own = await moving();
    await own.dues([
      [own.from, 12000],
      [own.to, 8500],
      [own.type, 7000],
    ]);
    expect((await own.read()).dues).toBeNull();

    const none = await moving();
    expect((await none.read()).dues).toBeNull();
  });

  it("Confirm the roles counted are those the members gain and lose this term, not ones they keep", async () => {
    const w = await moving();
    await w.role("Gained", [w.to]);
    await w.role("Lost", [w.from]);
    await w.role("Lost too", [w.from]);
    // Kept: from the shared type, from both, or given to the type itself.
    await w.role("Everyone's", [w.root]);
    await w.role("Both", [w.from, w.to]);
    await w.role("Also their own", [w.from, w.type]);
    // Not in force this term.
    await w.role("Old gained", [w.to], w.fall.id);
    await w.role("Old lost", [w.from], w.fall.id);

    expect((await w.read()).roles).toEqual({ added: 1, removed: 2 });
  });

  it("Confirm what's meant for them counts what starts or stops reaching the type, not what reaches it before and after", async () => {
    const w = await moving();
    const { root, from, to, type } = w;
    const ids = (t: { id: string }[]) => t.map((x) => x.id);
    const targets = (...t: { id: string }[]) => ({
      accountTypeIds: ids(t),
      groupIds: [],
      positionIds: [],
    });

    const announce = (audience: object) =>
      w.insert(w.s.announcements, {
        postedBy: w.me.id,
        text: "News",
        audience,
        postedAt: new Date("2027-02-01T20:00:00Z"),
      });
    const forTypes = (...t: { id: string }[]) => ({
      kind: "account-types",
      accountTypeIds: ids(t),
    });
    await announce(forTypes(from));
    await announce(forTypes(to));
    await announce({ kind: "custom", ...targets(to), memberIds: [] });
    await announce(forTypes(root));
    await announce(forTypes(from, to));
    await announce(forTypes(from, type));
    await announce(forTypes(type));
    await announce({ kind: "everyone" });

    const task = async (
      title: string,
      picks: { id: string }[],
      over: object = {},
    ) => {
      const row = await w.insert(w.s.tasks, {
        title,
        termId: w.spring.id,
        dueOn: "2027-03-01",
        ...over,
      });
      for (const t of picks) {
        await w.insert(w.s.taskAudiences, {
          taskId: row.id,
          accountTypeId: t.id,
        });
      }
    };
    await task("Stops", [from]);
    await task("Starts", [to]);
    await task("Shared", [root]);
    await task("Both", [from, to]);
    await task("Last term", [from], {
      termId: w.fall.id,
      dueOn: "2026-10-01",
    });
    await task("Spring 2027 dues", [from], {
      how: "dues",
      duesTermId: w.spring.id,
    });

    const event = (
      title: string,
      picks: { id: string }[] | null,
      over: object = {},
    ) =>
      w.insert(w.s.events, {
        title,
        startsAt: new Date("2027-03-01T20:00:00Z"),
        endsAt: new Date("2027-03-01T22:00:00Z"),
        whoCanSee: picks && targets(...picks),
        whoCanSignUp: picks && targets(...picks),
        ...over,
      });
    await event("Stops", [from]);
    await event("Starts", [to]);
    await event("Shared", [root]);
    await event("Both", [from, to]);
    await event("Everyone", null);
    await event("Cancelled", [from], {
      cancelledAt: new Date("2027-02-05T20:00:00Z"),
    });
    await event("Over", [from], {
      startsAt: new Date("2027-02-01T20:00:00Z"),
      endsAt: new Date("2027-02-01T22:00:00Z"),
    });

    const calendar = async (name: string, picks: { id: string }[]) => {
      const row = await w.insert(w.s.calendars, { name, color: "blue" });
      for (const t of picks) {
        await w.insert(w.s.calendarAudiences, {
          calendarId: row.id,
          accountTypeId: t.id,
        });
      }
    };
    await calendar("Starts calendar", [to]);
    await calendar("Shared calendar", [root]);
    await calendar("Both calendar", [from, to]);
    await calendar("Open calendar", []);

    const field = (name: string, pick: { id: string }, sortOrder: number) =>
      w.insert(w.s.profileFields, {
        name,
        kind: "short-text",
        visibility: "some",
        audience: targets(pick),
        whoDecides: "chapter",
        whoEdits: "member-and-officers",
        sortOrder,
      });
    await field("Stops field", from, 901);
    await field("Shared field", root, 902);

    expect((await w.read()).meantFor).toEqual({
      announcements: 3,
      tasks: 2,
      events: 2,
      calendars: 1,
      profileFields: 1,
    });
  });

  it("Confirm members who have paid more than they'd then owe are listed with what they paid and how much over", async () => {
    const w = await moving();
    await w.dues([
      [w.from, 12000],
      [w.to, 8500],
    ]);
    await w.dues([[w.type, 100]], w.fall.id);
    const ethan = await w.named("Ethan", "Nguyen");
    await w.paid(ethan.id, 12000);
    const ana = await w.named("Ana", "Reyes");
    await w.paid(ana.id, 6000);
    await w.paid(ana.id, 4000);
    // Paid no more than the new amount; a past term's payment doesn't count.
    const bea = await w.named("Bea", "Park");
    await w.paid(bea.id, 8500);
    await w.paid(bea.id, 100, w.fall.id);
    // Their own dues never cost more than the type pays, so these drop too.
    const cal = await w.named("Cal", "Ito");
    await w.ownDues(cal.id, 11000);
    await w.paid(cal.id, 11000);
    // Their own lowered dues are under the new amount and stay: they're over
    // by the same amount before and after.
    const fay = await w.named("Fay", "Cole");
    await w.ownDues(fay.id, 8000);
    await w.paid(fay.id, 9000);
    // Not an Associate, so nothing changes for them.
    const other = await w.named("Gus", "Hall", w.from.id);
    await w.paid(other.id, 12000);

    const { overpaid } = await w.read();
    expect(overpaid).toHaveLength(1);
    expect(overpaid[0].term).toBe("Spring 2027");
    expect(overpaid[0].members).toHaveLength(3);
    expect(overpaid[0].members).toEqual(
      expect.arrayContaining([
        { name: "Ethan Nguyen", paidCents: 12000, overCents: 3500 },
        { name: "Ana Reyes", paidCents: 10000, overCents: 1500 },
        { name: "Cal Ito", paidCents: 11000, overCents: 2500 },
      ]),
    );
  });

  it("Confirm a change that leaves no dues at all counts everything paid as over, and one that raises dues lists nobody", async () => {
    const w = await moving();
    await w.dues([
      [w.from, 12000],
      [w.to, 15000],
    ]);
    const ethan = await w.named("Ethan", "Nguyen");
    await w.paid(ethan.id, 12000);

    expect((await w.read()).overpaid).toEqual([]);
    expect((await w.read(null)).overpaid).toEqual([
      {
        term: "Spring 2027",
        members: [{ name: "Ethan Nguyen", paidCents: 12000, overCents: 12000 }],
      },
    ]);
  });

  it("Confirm the changes for a feature that's off are left empty", async () => {
    const w = await moving();
    await w.requirement("Service", "hours", [
      [w.from, 600],
      [w.to, 900],
    ]);
    await w.dues([
      [w.from, 12000],
      [w.to, 8500],
    ]);
    await w.paid((await w.named("Ethan", "Nguyen")).id, 12000);
    await w.insert(w.s.announcements, {
      postedBy: w.me.id,
      text: "News",
      audience: { kind: "account-types", accountTypeIds: [w.to.id] },
      postedAt: new Date("2027-02-01T20:00:00Z"),
    });
    const task = await w.insert(w.s.tasks, {
      title: "Waiver",
      termId: w.spring.id,
      dueOn: "2027-03-01",
    });
    await w.insert(w.s.taskAudiences, {
      taskId: task.id,
      accountTypeId: w.to.id,
    });
    await w.insert(w.s.events, {
      title: "Social",
      startsAt: new Date("2027-03-01T20:00:00Z"),
      endsAt: new Date("2027-03-01T22:00:00Z"),
      whoCanSee: {
        accountTypeIds: [w.to.id],
        groupIds: [],
        positionIds: [],
      },
    });
    await w.turnOff("requirements", "dues", "announcements", "tasks", "events");

    const data = await w.read();
    expect(data.amounts).toEqual([]);
    expect(data.dues).toBeNull();
    expect(data.otherDues).toEqual([]);
    expect(data.overpaid).toEqual([]);
    expect(data.meantFor).toMatchObject({
      announcements: 0,
      tasks: 0,
      events: 0,
    });
  });

  it("Confirm working out the change alters nothing and writes no audit entry", async () => {
    const w = await moving();
    const rows = await w.audited(() => w.read());
    expect(rows).toHaveLength(0);
    expect((await w.readers.getAccountType(w.db, w.type.id)).buildsOnId).toBe(
      w.from.id,
    );
  });

  it("Confirm working out the change is refused just as saving it would be: a taken name, a loop or a type that doesn't exist", async () => {
    const w = await moving();
    const cases: [string, string, { id?: string; name?: string }][] = [
      ["a taken name", w.to.id, { name: "To" }],
      ["a loop", w.type.id, {}],
      ["an unknown base", UNKNOWN_ID, {}],
      ["an unknown type", w.to.id, { id: UNKNOWN_ID }],
    ];
    for (const [what, buildsOnId, over] of cases) {
      const read = await w.change(buildsOnId, w.actor, over);
      expect(read.ok, what).toBe(false);
      const save = await w.actions.editAccountType(w.db, w.actor, {
        id: w.type.id,
        name: "Associate",
        pluralName: "Associates",
        buildsOnId,
        ...over,
      });
      expect(read, what).toEqual(save);
    }
  });

  it("Confirm only someone who can change chapter settings can ask what would change, and not while chapter setup is off", async () => {
    const w = await moving();
    const other = await w.grantedOnly("change-the-menu");
    expect(await w.change(w.to.id, { memberId: other.id })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.change(w.to.id, null)).error).toBe("not-signed-in");

    await w.client.query("update feature_switch set state = 'off'");
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect((await w.change(w.to.id)).error).toBe("not-found");
  });

  it("Confirm a past term whose dues drop is listed, with who had the type then and has paid more, even when this term's dues don't change", async () => {
    // This term's dues are either not set yet, or the same either way.
    for (const thisTerm of ["unset", "unchanged"] as const) {
      const w = await moving();
      if (thisTerm === "unchanged") {
        await w.dues([
          [w.from, 5000],
          [w.to, 5000],
        ]);
      }
      await w.dues(
        [
          [w.from, 12000],
          [w.to, 8500],
        ],
        w.fall.id,
      );
      // An Associate both terms.
      const ethan = await w.named("Ethan", "Nguyen");
      await w.give(ethan.id, w.fall.id, w.type.id);
      await w.paid(ethan.id, 12000, w.fall.id);
      // An Associate last term only: that term's dues still move for them.
      const gus = await w.named("Gus", "Hall", w.from.id);
      await w.give(gus.id, w.fall.id, w.type.id);
      await w.paid(gus.id, 10000, w.fall.id);
      // An Associate only now: last term's dues don't move for them.
      const ana = await w.named("Ana", "Reyes");
      await w.give(ana.id, w.fall.id, w.from.id);
      await w.paid(ana.id, 12000, w.fall.id);

      const data = await w.read();
      expect(data.dues, thisTerm).toBeNull();
      expect(data.otherDues, thisTerm).toEqual([
        { term: "Fall 2026", from: 12000, to: 8500 },
      ]);
      expect(data.overpaid, thisTerm).toHaveLength(1);
      expect(data.overpaid[0].term).toBe("Fall 2026");
      expect(data.overpaid[0].members).toHaveLength(2);
      expect(data.overpaid[0].members).toEqual(
        expect.arrayContaining([
          { name: "Ethan Nguyen", paidCents: 12000, overCents: 3500 },
          { name: "Gus Hall", paidCents: 10000, overCents: 1500 },
        ]),
      );
    }
  });

  it("Confirm a past term whose dues rise is listed, with nobody paid over", async () => {
    const w = await moving();
    await w.dues(
      [
        [w.from, 8500],
        [w.to, 12000],
      ],
      w.fall.id,
    );
    const ethan = await w.named("Ethan", "Nguyen");
    await w.give(ethan.id, w.fall.id, w.type.id);
    await w.paid(ethan.id, 8500, w.fall.id);

    const data = await w.read();
    expect(data.dues).toBeNull();
    expect(data.otherDues).toEqual([
      { term: "Fall 2026", from: 8500, to: 12000 },
    ]);
    expect(data.overpaid).toEqual([]);
  });

  it("Confirm other terms and who has paid over are given in the terms' order, and a term nobody had the type in is left out", async () => {
    const w = await moving();
    const next = await fall2027(w);
    const old = await w.insert(w.s.terms, {
      name: "Fall 2025",
      startsOn: "2025-08-25",
      endsOn: "2025-12-19",
      isCurrent: false,
    });
    const amounts: [{ id: string }, number][] = [
      [w.from, 12000],
      [w.to, 8500],
    ];
    // Set latest first, so the order can't come from when they were set.
    await w.dues(amounts, next.id);
    await w.dues(amounts);
    await w.dues(amounts, w.fall.id);
    // Nobody was an Associate that term.
    await w.dues(amounts, old.id);
    const ethan = await w.named("Ethan", "Nguyen");
    for (const termId of [w.fall.id, next.id]) {
      await w.give(ethan.id, termId, w.type.id);
    }
    for (const termId of [next.id, w.spring.id, w.fall.id]) {
      await w.paid(ethan.id, 12000, termId);
    }

    const data = await w.read();
    expect(data.dues).toEqual({ from: 12000, to: 8500 });
    expect(data.otherDues).toEqual([
      { term: "Fall 2026", from: 12000, to: 8500 },
      { term: "Fall 2027", from: 12000, to: 8500 },
    ]);
    const over = {
      name: "Ethan Nguyen",
      paidCents: 12000,
      overCents: 3500,
    };
    expect(data.overpaid).toEqual(
      ["Fall 2026", "Spring 2027", "Fall 2027"].map((term) => ({
        term,
        members: [over],
      })),
    );
  });

  it("Confirm members removed from the chapter aren't counted or listed as paid over", async () => {
    const w = await moving();
    const amounts: [{ id: string }, number][] = [
      [w.from, 12000],
      [w.to, 8500],
    ];
    const next = await fall2027(w);
    await w.dues(amounts);
    await w.dues(amounts, w.fall.id);
    await w.dues(amounts, next.id);
    const gone = await w.named("Ethan", "Nguyen");
    await w.paid(gone.id, 12000);
    // Only they had the type in the later term.
    await w.give(gone.id, next.id, w.type.id);
    await w.paid(gone.id, 12000, next.id);
    await remove(w, gone.id);

    const data = await w.read();
    expect(data.members).toBe(3);
    expect(data.otherDues).toEqual([
      { term: "Fall 2026", from: 12000, to: 8500 },
    ]);
    expect(data.overpaid).toEqual([]);
  });

  it("Confirm a type only removed members have this term counts nobody and lists no other term", async () => {
    const w = await moving();
    const empty = await w.create("Empty", "Empties", w.from.id);
    await w.dues(
      [
        [w.from, 12000],
        [w.to, 8500],
      ],
      w.fall.id,
    );
    const gone = await w.named("Ethan", "Nguyen", empty.id);
    await remove(w, gone.id);
    // Someone still here had it last term.
    const was = await w.named("Ana", "Reyes", w.from.id);
    await w.give(was.id, w.fall.id, empty.id);
    await w.paid(was.id, 12000, w.fall.id);

    const r = await w.change(w.to.id, w.actor, {
      id: empty.id,
      name: "Empty",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toMatchObject({
      members: 0,
      dues: null,
      otherDues: [],
      overpaid: [],
    });
  });

  it("Confirm what's said about dues and who has paid over is what every term's accounts show once the change is saved", async () => {
    const w = await moving();
    const { loadAccounts } = await load("@root/server/dues.ts");
    const next = await fall2027(w);
    await w.dues([
      [w.from, 12000],
      [w.to, 8500],
    ]);
    await w.dues(
      [
        [w.from, 9000],
        [w.to, 10000],
      ],
      w.fall.id,
    );
    await w.dues([[w.from, 7000]], next.id);
    const all = [w.fall, w.spring, next];
    const names = new Map([
      [w.fall.id, "Fall 2026"],
      [w.spring.id, "Spring 2027"],
      [next.id, "Fall 2027"],
    ]);

    // Each an Associate every term, having paid this much toward each.
    const people: { id: string; name: string }[] = [];
    for (const [first, last, cents] of [
      ["Ethan", "Nguyen", 12000],
      ["Ana", "Reyes", 8500],
      ["Bea", "Park", 7000],
      ["Cal", "Ito", 9500],
    ] as const) {
      const m = await w.named(first, last);
      for (const term of all) {
        if (term.id !== w.spring.id) await w.give(m.id, term.id, w.type.id);
        await w.paid(m.id, cents, term.id);
      }
      people.push({ id: m.id, name: `${first} ${last}` });
    }
    // Pays nothing, so their charges show each term's amount for the type.
    const plain = await w.named("Fay", "Cole");
    for (const term of [w.fall, next]) {
      await w.give(plain.id, term.id, w.type.id);
    }

    type Charged = {
      charges: { kind: string; id: string; amountCents: number }[];
      payments: {
        amountCents: number;
        charge: { kind: string; id: string } | null;
      }[];
    };
    const accounts = async () =>
      (await loadAccounts(w.db, [...people.map((p) => p.id), plain.id])) as Map<
        string,
        Charged
      >;
    const usual = (a: Charged, termId: string) =>
      a.charges.find((c) => c.kind === "dues" && c.id === termId)
        ?.amountCents ?? null;
    const paidToward = (a: Charged, termId: string) =>
      a.payments
        .filter((p) => p.charge?.kind === "dues" && p.charge.id === termId)
        .reduce((sum, p) => sum + p.amountCents, 0);
    const over = (a: Charged, termId: string) =>
      Math.max(0, paidToward(a, termId) - (usual(a, termId) ?? 0));

    const before = await accounts();
    const said = await w.read();
    const saved = await w.actions.editAccountType(w.db, w.actor, {
      id: w.type.id,
      name: "Associate",
      pluralName: "Associates",
      buildsOnId: w.to.id,
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    const after = await accounts();

    const changed = all.flatMap((t) => {
      const from = usual(before.get(plain.id)!, t.id);
      const to = usual(after.get(plain.id)!, t.id);
      return from === to ? [] : [{ id: t.id, from, to }];
    });
    // All three move: down now, up last term, gone next term.
    expect(changed).toHaveLength(3);
    const now = changed.find((c) => c.id === w.spring.id)!;
    expect(said.dues).toEqual({ from: now.from, to: now.to });
    expect(said.otherDues).toEqual(
      changed
        .filter((c) => c.id !== w.spring.id)
        .map((c) => ({ term: names.get(c.id), from: c.from, to: c.to })),
    );

    const newlyOver = all.flatMap((t) => {
      const members = people
        .filter(
          (p) => over(after.get(p.id)!, t.id) > over(before.get(p.id)!, t.id),
        )
        .map((p) => ({
          name: p.name,
          paidCents: paidToward(after.get(p.id)!, t.id),
          overCents: over(after.get(p.id)!, t.id),
        }));
      return members.length ? [{ term: names.get(t.id), members }] : [];
    });
    expect(newlyOver.length).toBeGreaterThan(1);
    expect(said.overpaid).toEqual(
      newlyOver.map((t) => ({
        term: t.term,
        members: expect.arrayContaining(t.members),
      })),
    );
    expect(
      said.overpaid.map((t: { members: unknown[] }) => t.members.length),
    ).toEqual(newlyOver.map((t) => t.members.length));
  });
});
