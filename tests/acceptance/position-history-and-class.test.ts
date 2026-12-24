// What HQ keeps when someone is taken off a position while its term runs, and
// an officer's correction of a member's PNM class. Vitest + PGlite. The
// screens are in groups-and-positions.spec.ts and roster.spec.ts (Playwright);
// that another import leaves a correction alone is in apoonline-import.test.ts.
//
// The interface these tests build to:
//   server/chapter-settings.ts  showEndedPositions: boolean, true unless
//       changed with changeChapterSettings.
//   server/actions/groups.ts
//       removeHolder { positionId, termId, memberId, addedByMistake?: boolean }
//       setPositionHolders { termId, positions: [{ positionId, memberIds,
//           addedByMistake?: member ids }] }
//       removeEndedHolding { positionId, termId, memberId, until }, needs
//           "manage-groups-and-positions", as removeHolder does
//   server/actions/officer-table.ts
//       setMemberPositions { memberId, positionIds,
//           addedByMistake?: position ids }
//   server/position-holdings.ts
//       listEndedHoldings(db, positionId, termId) → { memberId, from, until }[],
//           empty while the setting is off
//   server/members/timeline.ts  a "position" entry has
//       held: { from: "yyyy-mm-dd" | null, until } only for an ended holding
//   server/actions/pnm-class.ts
//       correctPnmClass { memberId, correction: { termId | null } | null },
//           needs "manage-the-roster"; termId null is no class, correction
//           null goes back to what HQ works out
//
// Terms (the chapter's time zone is America/Los_Angeles): Fall 2026 runs, from
// Aug 24 to Dec 18. Members are added on Oct 2 and taken off on Nov 14.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const ADDED = new Date("2026-10-02T20:00:00Z");
const TAKEN_OFF = new Date("2026-11-14T20:00:00Z");
const HELD = { from: "2026-10-02", until: "2026-11-14" };
const PERMISSION = "manage-the-roster";

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("@root/server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(ADDED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };
  const term = (
    name: string,
    startsOn: string,
    endsOn: string,
    isCurrent = false,
  ) => insert(s.terms, { name, startsOn, endsOn, isCurrent });

  const fall2024 = await term("Fall 2024", "2024-08-26", "2024-12-13");
  const fall2025 = await term("Fall 2025", "2025-08-25", "2025-12-19");
  const past = await term("Spring 2026", "2026-01-20", "2026-05-15");
  const fall = await term("Fall 2026", "2026-08-24", "2026-12-18", true);
  const next = await term("Spring 2027", "2027-01-19", "2027-05-14");

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const me = await member();
  await insert(s.admins, { memberId: me.id });
  const actor = { memberId: me.id };

  const groups = await load("@root/server/actions/groups.ts");
  const table = await load("@root/server/actions/officer-table.ts");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ok = async (result: Promise<any>) => {
    const r = await result;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r;
  };

  const group = await ok(
    groups.createGroup(db, actor, {
      name: "Board",
      isExecutiveBoard: true,
    }),
  );
  const makePosition = async (name: string): Promise<string> =>
    (
      await ok(
        groups.createPosition(db, actor, { groupId: group.data.id, name }),
      )
    ).data.id;
  const position = await makePosition("Envoy");

  const assign = (
    positionId: string,
    memberIds: string[],
    termId = fall.id,
    extra: { addedByMistake?: string[] } = {},
  ) =>
    ok(
      groups.setPositionHolders(db, actor, {
        termId,
        positions: [{ positionId, memberIds, ...extra }],
      }),
    );
  const remove = (
    memberId: string,
    extra: { addedByMistake?: boolean; termId?: string } = {},
  ) =>
    ok(
      groups.removeHolder(db, actor, {
        positionId: position,
        termId: fall.id,
        memberId,
        ...extra,
      }),
    );
  /** A holder added on Oct 2; the clock is left at Nov 14. */
  const holderTakenOffLater = async () => {
    const m = await member();
    await assign(position, [m.id]);
    clock.pinClock(TAKEN_OFF);
    return m;
  };

  const records = async () =>
    (await db.select().from(s.endedPositionHoldings)) as unknown[];
  const holders = async () =>
    (await db.select().from(s.positionHolders)) as unknown[];
  const listed = async (positionId = position, termId = fall.id) =>
    (await load("@root/server/position-holdings.ts")).listEndedHoldings(
      db,
      positionId,
      termId,
    );
  /** The member's timeline entries for positions, as an officer sees them. */
  const onTimeline = async (memberId: string) =>
    (
      await (
        await load("@root/server/members/timeline.ts")
      ).loadTimeline(db, memberId, {
        memberId: me.id,
        managesRoster: true,
      })
    )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .flatMap((t: any) => t.entries)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((e: any) => e.kind === "position");
  const showEnded = async (showEndedPositions: boolean) => {
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    await ok(changeChapterSettings(db, actor, { showEndedPositions }));
  };

  return {
    db,
    s,
    insert,
    clock,
    fall2024,
    fall2025,
    past,
    fall,
    next,
    me,
    actor,
    member,
    ok,
    groups,
    table,
    position,
    makePosition,
    assign,
    remove,
    holderTakenOffLater,
    records,
    holders,
    listed,
    onTimeline,
    showEnded,
  };
}

describe("Taken off a position while its term runs", () => {
  it("Confirm someone taken off loses what the position gave them at once, while their timeline and the position keep that they held it, with dates", async () => {
    const w = await world();
    const role = await w.insert(w.s.roles, { name: "Door keys" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: PERMISSION,
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.fall.id,
      positionId: w.position,
    });
    const m = await w.holderTakenOffLater();
    const { loadAccess, can } = await load("@root/server/permissions/check.ts");
    const before = await loadAccess(w.db, m.id);
    expect(can(before, PERMISSION)).toBe(true);
    expect(before.onExecutiveBoard).toBe(true);
    expect((await w.onTimeline(m.id))[0].held).toBeUndefined();

    await w.remove(m.id);

    const after = await loadAccess(w.db, m.id);
    expect(can(after, PERMISSION)).toBe(false);
    expect(after.onExecutiveBoard).toBe(false);
    expect(await w.holders()).toEqual([]);
    expect(await w.listed()).toEqual([{ memberId: m.id, ...HELD }]);
    expect(await w.onTimeline(m.id)).toMatchObject([
      { name: "Envoy", group: "Board", held: HELD },
    ]);
  });

  it("Confirm Assign positions and the officer table keep the same record when they take someone off", async () => {
    const w = await world();
    const herald = await w.makePosition("Herald");
    const [a, b] = [await w.member(), await w.member()];
    await w.assign(w.position, [a.id]);
    await w.assign(herald, [b.id]);
    w.clock.pinClock(TAKEN_OFF);

    await w.assign(w.position, []);
    await w.ok(
      w.table.setMemberPositions(w.db, w.actor, {
        memberId: b.id,
        positionIds: [],
      }),
    );

    expect(await w.listed()).toEqual([{ memberId: a.id, ...HELD }]);
    expect(await w.listed(herald)).toEqual([{ memberId: b.id, ...HELD }]);
  });

  it("Confirm someone added by mistake leaves no record, however they're taken off and even while the setting is off", async () => {
    const w = await world();
    const [herald, scribe] = [
      await w.makePosition("Herald"),
      await w.makePosition("Scribe"),
    ];
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];
    await w.assign(w.position, [a.id]);
    await w.assign(herald, [b.id]);
    await w.assign(scribe, [c.id]);
    w.clock.pinClock(TAKEN_OFF);
    await w.showEnded(false);

    await w.remove(a.id, { addedByMistake: true });
    await w.assign(herald, [], w.fall.id, { addedByMistake: [b.id] });
    await w.ok(
      w.table.setMemberPositions(w.db, w.actor, {
        memberId: c.id,
        positionIds: [],
        addedByMistake: [scribe],
      }),
    );

    expect(await w.holders()).toEqual([]);
    expect(await w.records()).toEqual([]);
    await w.showEnded(true);
    for (const m of [a, b, c]) expect(await w.onTimeline(m.id)).toEqual([]);
  });

  it("Confirm with the setting off nothing shows that they held it, and turning it on shows what happened meanwhile", async () => {
    const w = await world();
    const { getChapterSettings } = await load(
      "@root/server/chapter-settings.ts",
    );
    expect((await getChapterSettings(w.db)).showEndedPositions).toBe(true);
    const m = await w.holderTakenOffLater();
    await w.showEnded(false);

    await w.remove(m.id);

    expect(await w.listed()).toEqual([]);
    expect(await w.onTimeline(m.id)).toEqual([]);
    await w.showEnded(true);
    expect(await w.listed()).toEqual([{ memberId: m.id, ...HELD }]);
    expect(await w.onTimeline(m.id)).toMatchObject([{ held: HELD }]);
  });

  it("Confirm someone added before the term began is shown as holding the position from the term's first day", async () => {
    const w = await world();
    const m = await w.member();
    w.clock.pinClock(new Date("2026-08-01T20:00:00Z"));
    await w.assign(w.position, [m.id]);
    w.clock.pinClock(TAKEN_OFF);
    await w.remove(m.id);
    expect(await w.listed()).toEqual([
      { memberId: m.id, from: "2026-08-24", until: HELD.until },
    ]);
  });

  it("Confirm a holding whose first day HQ doesn't know keeps only the day it ended", async () => {
    const w = await world();
    const m = await w.member();
    await w.insert(w.s.positionHolders, {
      positionId: w.position,
      memberId: m.id,
      termId: w.fall.id,
    });
    w.clock.pinClock(TAKEN_OFF);
    await w.remove(m.id);
    expect(await w.listed()).toEqual([
      { memberId: m.id, from: null, until: HELD.until },
    ]);
  });

  it("Confirm taking someone off a past term, or one that hasn't begun, keeps no record", async () => {
    const w = await world();
    const m = await w.member();
    for (const term of [w.past, w.next]) {
      await w.assign(w.position, [m.id], term.id);
      await w.remove(m.id, { termId: term.id });
      await w.assign(w.position, [m.id], term.id);
      await w.assign(w.position, [], term.id);
    }
    expect(await w.holders()).toEqual([]);
    expect(await w.records()).toEqual([]);
  });

  it("Confirm a record that someone held a position can be removed on a later day, only by someone who can manage positions, and the removal is audited without their name", async () => {
    const w = await world();
    const m = await w.holderTakenOffLater();
    await w.remove(m.id);
    w.clock.pinClock(new Date("2026-12-01T20:00:00Z"));
    const input = {
      positionId: w.position,
      termId: w.fall.id,
      memberId: m.id,
      until: HELD.until,
    };

    const other = await w.member();
    expect(
      await w.groups.removeEndedHolding(w.db, { memberId: other.id }, input),
    ).toMatchObject({ ok: false, error: "forbidden" });
    expect(await w.listed()).toEqual([{ memberId: m.id, ...HELD }]);

    await w.ok(w.groups.removeEndedHolding(w.db, w.actor, input));

    expect(await w.listed()).toEqual([]);
    expect(await w.onTimeline(m.id)).toEqual([]);
    const audited = (
      (await w.db.select().from(w.s.auditLog)) as { summary: string }[]
    ).filter(
      (r) => r.summary === "Removed the record that someone held a position",
    );
    expect(audited).toHaveLength(1);
    expect(JSON.stringify(audited)).not.toContain("Person");
  });

  it("Confirm after an early hand-over, taking off an outgoing holder keeps that they held it until the hand-over, and an incoming holder that they held it from then", async () => {
    const w = await world();
    const [outgoing, incoming] = [await w.member(), await w.member()];
    await w.assign(w.position, [outgoing.id]);
    await w.assign(w.position, [incoming.id], w.next.id);
    w.clock.pinClock(new Date("2026-11-01T20:00:00Z"));
    const [transition] = (await w.db
      .select()
      .from(w.s.positionTransitions)) as { id: string }[];
    const { completeTransition } = await load(
      "@root/server/actions/transitions.ts",
    );
    await w.ok(
      completeTransition(w.db, w.actor, { transitionId: transition.id }),
    );
    w.clock.pinClock(TAKEN_OFF);

    await w.remove(outgoing.id);
    expect(await w.listed()).toEqual([
      { memberId: outgoing.id, from: HELD.from, until: "2026-11-01" },
    ]);
    await w.remove(incoming.id, { termId: w.next.id });
    // Kept under the running term, when they had what the position gives.
    expect(await w.listed()).toContainEqual({
      memberId: incoming.id,
      from: "2026-11-01",
      until: HELD.until,
    });
  });
});

/** A member whose first term with an account type is Fall 2024. */
async function classWorld() {
  const w = await world();
  const type = await w.insert(w.s.accountTypes, { name: "Brother" });
  const member = await w.member();
  for (const term of [w.fall2024, w.fall]) {
    await w.insert(w.s.memberAccountTypes, {
      memberId: member.id,
      termId: term.id,
      accountTypeId: type.id,
    });
  }
  const officer = await w.member();
  const role = await w.insert(w.s.roles, { name: "Roster keeper" });
  await w.insert(w.s.rolePermissions, {
    roleId: role.id,
    permission: PERMISSION,
  });
  await w.insert(w.s.grants, {
    roleId: role.id,
    termId: w.fall.id,
    memberId: officer.id,
  });

  const correct = async (
    correction: { termId: string | null } | null,
    by = officer.id,
    memberId = member.id,
  ) => {
    const { correctPnmClass } = await load("@root/server/actions/pnm-class.ts");
    return correctPnmClass(w.db, { memberId: by }, { memberId, correction });
  };
  return { ...w, member, newMember: w.member, officer, correct };
}

/** The member's class on each screen that shows or filters it. */
async function classOn(w: Awaited<ReturnType<typeof classWorld>>) {
  const { loadRoster, loadProfile } = await load(
    "@root/server/members/roster.ts",
  );
  const { loadOfficerTable } = await load("@root/server/members/table.ts");
  const { matches, NO_FILTER } = await load(
    "@root/server/members/table-view.ts",
  );
  const { loadTree } = await load("@root/server/family-tree.ts");
  const { loadLeaderboards } = await load("@root/server/leaderboard.ts");
  const { loadTimeline } = await load("@root/server/members/timeline.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const { profileViewer } = await load("@root/server/profile-fields.ts");
  const access = await loadAccess(w.db, w.me.id);
  const viewer = await profileViewer(w.db, access);
  const id = w.member.id;
  const requirement = { id: randomUUID(), cap: null };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const find = (list: any[], key = "id") => list.find((m) => m[key] === id);
  const table = await loadOfficerTable(w.db, access, viewer);
  const offered: string[] = table.columns
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .find((c: any) => c.id === "pnm-class")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .options.map((o: any) => o.value);
  const boards = await loadLeaderboards(w.db, w.fall.id, [requirement]);
  const timeline = await loadTimeline(w.db, id, {
    memberId: w.me.id,
    managesRoster: true,
  });
  return {
    roster: find((await loadRoster(w.db, viewer)).members).pnmClass,
    profile: (await loadProfile(w.db, id, viewer)).pnmClass,
    table: find(table.members).values["pnm-class"] ?? null,
    filteredBy: offered.filter((name) =>
      matches(
        find(table.members),
        table.columns,
        { ...NO_FILTER, pnmClass: [name] },
        "",
        TAKEN_OFF.getTime(),
      ),
    ),
    leaderboard: find(boards.get(requirement.id), "memberId").pnmClass,
    familyTree: find((await loadTree(w.db, viewer)).people).pnmClass,
    timeline: timeline
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .flatMap((t: any) => t.entries)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .find((e: any) => e.kind === "joined").pnmClass,
  };
}

const everywhere = (name: string) => ({
  roster: name,
  profile: name,
  table: name,
  filteredBy: [name],
  leaderboard: name,
  familyTree: name,
  timeline: name,
});

describe("Correcting a PNM class", () => {
  it("Confirm an officer's corrected class wins over the one HQ works out and the imported one wherever class shows, and can be undone", async () => {
    const w = await classWorld();
    expect(await classOn(w)).toEqual(everywhere("Fall 2024"));

    await w.ok(w.correct({ termId: w.fall2025.id }));
    expect(await classOn(w)).toEqual(everywhere("Fall 2025"));

    await w.db.$client.query(
      "update members set imported_pnm_class = 'Spring 2026' where id = $1",
      [w.member.id],
    );
    expect(await classOn(w)).toEqual(everywhere("Fall 2025"));

    await w.ok(w.correct(null));
    expect(await classOn(w)).toEqual(everywhere("Spring 2026"));
  });

  it("Confirm an officer can set a member to no PNM class", async () => {
    const w = await classWorld();
    await w.ok(w.correct({ termId: null }));
    const none = await classOn(w);
    expect(none).toMatchObject({
      roster: null,
      profile: null,
      table: null,
      filteredBy: [],
      leaderboard: null,
      familyTree: null,
      timeline: null,
    });
  });

  it("Confirm each correction is audited without naming either class", async () => {
    const w = await classWorld();
    await w.ok(w.correct({ termId: w.fall2025.id }));
    await w.ok(w.correct({ termId: null }));
    await w.ok(w.correct(null));
    const rows = (await w.db.select().from(w.s.auditLog)) as {
      summary: string;
    }[];
    const summaries = rows
      .map((r) => r.summary)
      .filter((x) => x.includes("PNM class"));
    expect(summaries.sort()).toEqual([
      "Corrected a member's PNM class",
      "Corrected a member's PNM class",
      "Undid the correction to a member's PNM class",
    ]);
  });

  it("Confirm someone without 'Manage the roster' is refused, on their own record too, and nothing changes", async () => {
    const w = await classWorld();
    const other = await w.newMember();
    for (const by of [other.id, w.member.id]) {
      expect(await w.correct({ termId: w.fall2025.id }, by)).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.db.select().from(w.s.pnmClassCorrections)).toEqual([]);
    expect(await classOn(w)).toEqual(everywhere("Fall 2024"));
  });
});
