// Acceptance tests for the one audience resolver. Vitest + PGlite.
//
// The interface these tests build to (written before any code):
//   server/audience.ts
//     reachedMembers(db, audience, termId: string | null) -> Promise<string[]>
//         Every member the audience reaches in that term, each once, never a
//         removed member. With a null term only member targets and "everyone"
//         reach anyone.
//     reachesMember(access, audience) -> boolean   (access from loadAccess, today's term)
//   An audience is any of: "everyone"; an array of rows
//   { accountTypeId, groupId, positionId, memberId } with one non-null each (an
//   empty array reaches nobody); { accountTypeIds, groupIds, positionIds, memberIds? };
//   or the announcements' tagged union.
//   Access gains onExecutiveBoard: boolean.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

const open: Opened[] = [];
beforeEach(() => {
  delete process.env.APP_SWITCHES;
});
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const fall = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const spring = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  // Potential New Member <- Active <- Alumni <- Associate, and Pledge, which
  // builds on nothing.
  const type = (name: string, sortOrder: number, buildsOnId?: string) =>
    insert(s.accountTypes, {
      name,
      pluralName: `${name}s`,
      sortOrder,
      buildsOnId: buildsOnId ?? null,
    });
  const pnm = await type("Potential New Member", 1);
  const active = await type("Active", 2, pnm.id);
  const alumni = await type("Alumni", 3, active.id);
  const associate = await type("Associate", 4, alumni.id);
  const outsider = await type("Outsider", 5);

  const board = await insert(s.groups, {
    name: "Executive board",
    isExecutiveBoard: true,
  });
  const service = await insert(s.groups, { name: "Service committee" });
  const president = await insert(s.positions, {
    groupId: board.id,
    name: "President",
  });
  const chair = await insert(s.positions, {
    groupId: service.id,
    name: "Service chair",
  });
  const helper = await insert(s.positions, {
    groupId: service.id,
    name: "Service helper",
  });
  const retired = await insert(s.positions, {
    groupId: service.id,
    name: "Retired role",
    deletedAt: new Date("2027-01-01T00:00:00Z"),
  });

  let n = 0;
  const member = async (
    typeId?: string,
    termId: string = spring.id,
  ): Promise<string> => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
    if (typeId) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId,
        accountTypeId: typeId,
      });
    }
    return m.id;
  };
  const holds = (memberId: string, positionId: string, termId = spring.id) =>
    insert(s.positionHolders, { memberId, positionId, termId });
  const remove = (memberId: string) =>
    db
      .update(s.members)
      .set({ removedAt: new Date("2027-02-01T00:00:00Z") })
      .where(eq(s.members.id, memberId));

  const audience = await load("@root/server/audience.ts");
  const check = await load("@root/server/permissions/check.ts");
  const reached = async (aud: unknown, termId: string | null = spring.id) =>
    ((await audience.reachedMembers(db, aud, termId)) as string[]).sort();
  const sorted = (...ids: string[]) => [...ids].sort();
  const rows = (
    r: Partial<{
      accountTypeId: string;
      groupId: string;
      positionId: string;
      memberId: string;
    }>[],
  ) =>
    r.map((x) => ({
      accountTypeId: null,
      groupId: null,
      positionId: null,
      memberId: null,
      ...x,
    }));
  const form = (
    p: Partial<{
      accountTypeIds: string[];
      groupIds: string[];
      positionIds: string[];
      memberIds: string[];
    }>,
  ) => ({
    accountTypeIds: [],
    groupIds: [],
    positionIds: [],
    memberIds: [],
    ...p,
  });

  return {
    db,
    s,
    insert,
    fall,
    spring,
    types: { pnm, active, alumni, associate, outsider },
    board,
    service,
    positions: { president, chair, helper, retired },
    member,
    holds,
    remove,
    audience,
    check,
    reached,
    sorted,
    rows,
    form,
  };
}

describe("audience resolver", () => {
  it("Confirm a group reaches the holders of its positions that term, and not its holders from another term or of a deleted position", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const lastTerm = await w.member();
    const gone = await w.member();
    const other = await w.member();
    await w.holds(a, w.positions.chair.id);
    await w.holds(b, w.positions.helper.id);
    await w.holds(lastTerm, w.positions.chair.id, w.fall.id);
    await w.holds(gone, w.positions.retired.id);
    await w.holds(other, w.positions.president.id);

    expect(await w.reached(w.rows([{ groupId: w.service.id }]))).toEqual(
      w.sorted(a, b),
    );
    expect(
      await w.reached(w.rows([{ groupId: w.service.id }]), w.fall.id),
    ).toEqual([lastTerm]);
  });

  it("Confirm a position reaches its holders that term, and a deleted position reaches nobody", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const gone = await w.member();
    await w.holds(a, w.positions.chair.id);
    await w.holds(b, w.positions.helper.id);
    await w.holds(gone, w.positions.retired.id);

    expect(
      await w.reached(w.rows([{ positionId: w.positions.chair.id }])),
    ).toEqual([a]);
    expect(
      await w.reached(w.rows([{ positionId: w.positions.retired.id }])),
    ).toEqual([]);
  });

  it("Confirm a member target reaches that member, even with no term", async () => {
    const w = await world();
    const a = await w.member();
    await w.member();
    expect(await w.reached(w.rows([{ memberId: a }]))).toEqual([a]);
    expect(await w.reached(w.rows([{ memberId: a }]), null)).toEqual([a]);
  });

  it("Confirm an account type reaches its members that term and those of every type that builds on it, however far down", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const act = await w.member(w.types.active.id);
    const alum = await w.member(w.types.alumni.id);
    const assoc = await w.member(w.types.associate.id);
    const out = await w.member(w.types.outsider.id);
    const lastTerm = await w.member(w.types.pnm.id, w.fall.id);

    expect(
      await w.reached(w.rows([{ accountTypeId: w.types.pnm.id }])),
    ).toEqual(w.sorted(p, act, alum, assoc));
    expect(
      await w.reached(w.rows([{ accountTypeId: w.types.active.id }])),
    ).toEqual(w.sorted(act, alum, assoc));
    expect(
      await w.reached(w.rows([{ accountTypeId: w.types.associate.id }])),
    ).toEqual([assoc]);
    expect(
      await w.reached(w.rows([{ accountTypeId: w.types.outsider.id }])),
    ).toEqual([out]);
    expect(
      await w.reached(w.rows([{ accountTypeId: w.types.pnm.id }]), w.fall.id),
    ).toEqual([lastTerm]);
  });

  it("Confirm with no term an account type, group or position reaches nobody", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const h = await w.member();
    await w.holds(h, w.positions.chair.id);
    expect(p).toBeTruthy();
    expect(
      await w.reached(
        w.rows([
          { accountTypeId: w.types.pnm.id },
          { groupId: w.service.id },
          { positionId: w.positions.chair.id },
        ]),
        null,
      ),
    ).toEqual([]);
  });

  it("Confirm a mix of targets reaches each member once, even one reached several ways", async () => {
    const w = await world();
    const both = await w.member(w.types.active.id);
    await w.holds(both, w.positions.chair.id);
    const typeOnly = await w.member(w.types.alumni.id);
    const named = await w.member();

    const aud = w.rows([
      { accountTypeId: w.types.active.id },
      { accountTypeId: w.types.pnm.id },
      { groupId: w.service.id },
      { positionId: w.positions.chair.id },
      { memberId: both },
      { memberId: named },
    ]);
    const found = await w.audience.reachedMembers(w.db, aud, w.spring.id);
    expect(found).toHaveLength(3);
    expect([...found].sort()).toEqual(w.sorted(both, typeOnly, named));
  });

  it("Confirm everyone reaches every member who isn't removed, with or without a term", async () => {
    const w = await world();
    const a = await w.member(w.types.pnm.id);
    const b = await w.member();
    const gone = await w.member(w.types.active.id);
    await w.remove(gone);
    expect(await w.reached("everyone")).toEqual(w.sorted(a, b));
    expect(await w.reached("everyone", null)).toEqual(w.sorted(a, b));
    expect(gone).toBeTruthy();
  });

  it("Confirm an empty audience of rows reaches nobody", async () => {
    const w = await world();
    await w.member(w.types.pnm.id);
    expect(await w.reached([])).toEqual([]);
    expect(await w.reached(w.form({}))).toEqual([]);
  });

  it("Confirm a removed member is never reached, however the audience names them", async () => {
    const w = await world();
    const gone = await w.member(w.types.active.id);
    await w.holds(gone, w.positions.chair.id);
    const stays = await w.member(w.types.active.id);
    await w.remove(gone);

    expect(
      await w.reached(
        w.rows([
          { accountTypeId: w.types.pnm.id },
          { groupId: w.service.id },
          { positionId: w.positions.chair.id },
          { memberId: gone },
        ]),
      ),
    ).toEqual([stays]);
    expect(await w.reached(w.rows([{ memberId: gone }]), null)).toEqual([]);
  });

  it("Confirm the form shape and the stored jsonb shape reach the same people as rows", async () => {
    const w = await world();
    const act = await w.member(w.types.active.id);
    const chair = await w.member();
    await w.holds(chair, w.positions.chair.id);
    const helper = await w.member();
    await w.holds(helper, w.positions.helper.id);
    const named = await w.member();

    const asForm = w.form({
      accountTypeIds: [w.types.active.id],
      groupIds: [w.service.id],
      memberIds: [named],
    });
    expect(await w.reached(asForm)).toEqual(
      w.sorted(act, chair, helper, named),
    );
    // memberIds are optional in the stored shape.
    const stored = {
      accountTypeIds: [w.types.active.id],
      groupIds: [],
      positionIds: [w.positions.chair.id],
    };
    expect(await w.reached(stored)).toEqual(w.sorted(act, chair));
  });

  it("Confirm the announcement kinds reach everyone, the account types and builds-on types, a custom mix, and the executive board with the admins", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const act = await w.member(w.types.active.id);
    const president = await w.member();
    await w.holds(president, w.positions.president.id);
    const chair = await w.member();
    await w.holds(chair, w.positions.chair.id);
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin });
    const removedAdmin = await w.member();
    await w.insert(w.s.admins, { memberId: removedAdmin });
    await w.remove(removedAdmin);
    const named = await w.member();

    expect(await w.reached({ kind: "everyone" })).toEqual(
      w.sorted(p, act, president, chair, admin, named),
    );
    expect(await w.reached({ kind: "executive-board" })).toEqual(
      w.sorted(president, admin),
    );
    expect(
      await w.reached({
        kind: "account-types",
        accountTypeIds: [w.types.pnm.id],
      }),
    ).toEqual(w.sorted(p, act));
    expect(
      await w.reached({
        kind: "custom",
        accountTypeIds: [w.types.active.id],
        groupIds: [w.service.id],
        positionIds: [],
        memberIds: [named],
      }),
    ).toEqual(w.sorted(act, chair, named));
  });

  it("Confirm reachesMember answers the same as reachedMembers for today's term across every shape", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const act = await w.member(w.types.active.id);
    const alum = await w.member(w.types.alumni.id);
    const out = await w.member(w.types.outsider.id);
    const president = await w.member();
    await w.holds(president, w.positions.president.id);
    const chair = await w.member(w.types.active.id);
    await w.holds(chair, w.positions.chair.id);
    const retired = await w.member();
    await w.holds(retired, w.positions.retired.id);
    const lastTerm = await w.member();
    await w.holds(lastTerm, w.positions.helper.id, w.fall.id);
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin });
    const nobody = await w.member();
    const everyone = [
      p,
      act,
      alum,
      out,
      president,
      chair,
      retired,
      lastTerm,
      admin,
      nobody,
    ];

    const audiences: unknown[] = [
      "everyone",
      [],
      w.rows([{ accountTypeId: w.types.pnm.id }]),
      w.rows([{ accountTypeId: w.types.alumni.id }]),
      w.rows([{ groupId: w.service.id }]),
      w.rows([{ positionId: w.positions.retired.id }]),
      w.rows([{ memberId: nobody }, { accountTypeId: w.types.outsider.id }]),
      w.form({ accountTypeIds: [w.types.active.id], groupIds: [w.board.id] }),
      w.form({ positionIds: [w.positions.helper.id], memberIds: [p] }),
      { kind: "everyone" },
      { kind: "executive-board" },
      { kind: "account-types", accountTypeIds: [w.types.pnm.id] },
      {
        kind: "custom",
        accountTypeIds: [w.types.outsider.id],
        groupIds: [w.service.id],
        positionIds: [w.positions.president.id],
        memberIds: [nobody],
      },
    ];
    for (const aud of audiences) {
      const reached = new Set(await w.reached(aud));
      for (const id of everyone) {
        const access = await w.check.loadAccess(w.db, id);
        expect(
          w.audience.reachesMember(access, aud),
          `${JSON.stringify(aud)} for ${id}`,
        ).toBe(reached.has(id));
      }
    }
  });

  it("Confirm loadAccess marks a member who holds a position in the executive board group", async () => {
    const w = await world();
    const president = await w.member();
    await w.holds(president, w.positions.president.id);
    const chair = await w.member();
    await w.holds(chair, w.positions.chair.id);
    expect((await w.check.loadAccess(w.db, president)).onExecutiveBoard).toBe(
      true,
    );
    expect((await w.check.loadAccess(w.db, chair)).onExecutiveBoard).toBe(
      false,
    );
  });

  it("Confirm tasks reach the same people as before, from the rows a task stores", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const act = await w.member(w.types.active.id);
    const chair = await w.member();
    await w.holds(chair, w.positions.chair.id);
    const gone = await w.member(w.types.active.id);
    await w.remove(gone);
    const named = await w.member();
    const task = await w.insert(w.s.tasks, {
      title: "Bring a dish",
      termId: w.spring.id,
      dueOn: "2027-03-01",
    });
    for (const target of [
      { accountTypeId: w.types.pnm.id },
      { groupId: w.service.id },
      { positionId: w.positions.chair.id },
      { memberId: named },
    ]) {
      await w.insert(w.s.taskAudiences, { taskId: task.id, ...target });
    }
    const tasks = await load("@root/server/tasks.ts");
    const expected = w.sorted(p, act, chair, named);
    expect((await tasks.taskAudience(w.db, task.id)).sort()).toEqual(expected);

    const stored = await w.db.select().from(w.s.taskAudiences);
    expect(await w.reached(stored)).toEqual(expected);
  });
});

describe("events, announcements and free time use it", () => {
  it("Confirm an event for Potential New Members can be seen and signed up for by Actives, whose type builds on it", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const act = await w.member(w.types.active.id);
    const out = await w.member(w.types.outsider.id);
    const events = await load("@root/server/events.ts");
    const aud = {
      accountTypeIds: [w.types.pnm.id],
      groupIds: [],
      positionIds: [],
    };
    const event = {
      whoCanSee: aud,
      calendarWhoCanSee: "everyone",
      whoCanSignUp: "everyone-who-can-see",
      organiserId: out,
      chairIds: [],
    };
    for (const [id, expected] of [
      [p, true],
      [act, true],
    ] as const) {
      const access = await w.check.loadAccess(w.db, id);
      expect(events.canSeeEvent(access, event)).toBe(expected);
      expect(events.mayJoinEvent(access, event)).toBe(expected);
    }
    const outsider = await w.member(w.types.outsider.id);
    expect(
      events.canSeeEvent(await w.check.loadAccess(w.db, outsider), event),
    ).toBe(false);
  });

  it("Confirm an announcement for Potential New Members notifies Actives too", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const act = await w.member(w.types.active.id);
    const out = await w.member(w.types.outsider.id);
    const announcements = await load("@root/server/announcements.ts");
    const found = await announcements.audienceMembers(w.db, {
      kind: "account-types",
      accountTypeIds: [w.types.pnm.id],
    });
    expect([...found].sort()).toEqual(w.sorted(p, act));
    expect(found).not.toContain(out);
  });

  it("Confirm a free-time search for Potential New Members counts Actives too", async () => {
    const w = await world();
    const p = await w.member(w.types.pnm.id);
    const act = await w.member(w.types.active.id);
    const out = await w.member(w.types.outsider.id);
    const freeTime = await load("@root/server/free-time.ts");
    const found = await freeTime.resolveAudience(w.db, {
      accountTypeIds: [w.types.pnm.id],
      groupIds: [],
      positionIds: [],
    });
    expect([...found].sort()).toEqual(w.sorted(p, act));
    expect(found).not.toContain(out);
  });
});
