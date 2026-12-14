// Acceptance tests for ticket #49 (account types), server side: the
// migration's new columns, the five account type actions, the two readers, and
// what "builds on" does to the permission check. Vitest + PGlite. The screens
// are in 49-account-types.spec.ts (Playwright). Everything that changes data is
// tested here, not in the browser, because every e2e spec shares one seeded
// database; the specs only create and delete types of their own.
//
// Names follow DESIGN.md > Chapter settings > Account types (2026-12-09).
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
//
// "This term" for a member count and for the delete check: a term whose dates
// include today in the chapter's time zone, or the term marked current.
//
// Manual checks left out (not automatable here):
//   - The "See them on the roster" link in the delete refusal dialog (the roster
//     isn't built yet).
//   - That a member's roster tab order follows the order set here (no roster yet).
//   - Setting a member's account type, and the graduation order column: out of
//     scope for this ticket.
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

  it("Confirm sending the same id twice makes one type", async () => {
    const w = await world();
    const input = { id: UNKNOWN_ID, name: "Active", pluralName: "Actives" };
    const first = await w.actions.createAccountType(w.db, w.actor, input);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect(first.data.id).toBe(UNKNOWN_ID);
    await w.actions.createAccountType(w.db, w.actor, input);
    expect(await w.names()).toEqual(["Active"]);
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
      "52 members have it this term. Give them another account type first.",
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
      "1 member has it this term. Give them another account type first.",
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

  it("Confirm 'this term' is any term whose dates include today, or the term marked current, whichever it is", async () => {
    // Today is 2027-02-10. A term of its own that includes today but isn't
    // current, and a current term that doesn't include today: each counts.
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
    // Fall 2026 is over but is made the current term.
    await sql("update terms set is_current = true where id = $1", [w.fall.id]);
    await w.give(m2.id, w.fall.id, b.id);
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
      "1 member has it this term. Give them another account type first.",
    ]);
    const second = await w.actions.deleteAccountType(w.db, w.actor, {
      id: b.id,
    });
    expect(second.fieldErrors?.id).toEqual([
      "1 member has it this term. Give them another account type first.",
    ]);
    expect(
      (await w.actions.deleteAccountType(w.db, w.actor, { id: c.id })).ok,
    ).toBe(true);
    const counts = Object.fromEntries(
      (await w.list()).map((t) => [t.name, t.memberCount]),
    );
    expect(counts).toEqual({ "Includes today": 1, "Marked current": 1 });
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
      "1 member has it this term. Give them another account type first.",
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
    // The app keeps the switch list for a minute (docs/adr/0013).
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const boss = await w.admin();
    for (const call of w.calls({ memberId: boss.id })) {
      expect((await call()).error).toBe("not-found");
    }
    await w.unchanged();
  });
});
