// Acceptance tests for groups, positions and the executive board, server side.
// Vitest + PGlite. The screens are in groups-and-positions.spec.ts
// (Playwright). Everything that marks the executive board, assigns holders or
// deletes is tested here, not in the browser, because every e2e spec shares
// one seeded database whose executive board other specs rely on.
//
// The interface these tests build to. Actions are called as
// action(db, { memberId }, input), need "manage-groups-and-positions", and sit
// behind the "groups-and-positions" feature switch (off: "not-found").
//
//   server/actions/groups.ts (renameGroup is already there)
//     createGroup     { name, isExecutiveBoard? }       data { id, name }
//     updateGroup     { groupId, name?, isExecutiveBoard? }
//                     marking a group makes it the only executive board
//     createPosition  { groupId, name }                  data { id, name }
//     setPositionHolders { termId, positions: [{ positionId, memberIds }] }
//                     what Assign positions saves: for each position listed,
//                     its holders in that term become exactly memberIds, other
//                     terms and unlisted positions are untouched
//     deletePosition  { positionId }
//   Input that names anything else (a "parentGroupId", say) is refused with
//   { ok: false, error: "invalid-input" } and nothing is saved.
//
//   server/groups.ts (readers, all take the database first)
//     listGroups(db, termId)  every group, the Testers group too:
//         { id, name, isExecutiveBoard, isTesters,
//           positions: { id, name, holderIds: string[] }[] }[]
//         a deleted position isn't listed
//     officerIds(db, termId)  member ids holding a position, in that term, in
//         the group marked as the executive board, whatever the position is called
//     emptyPositions(db, termId)  { id, name, groupId }[]: listed positions
//         with no holder in that term
//     positionDeleteImpact(db, positionId, termId)  { holders, grants }: how
//         many people hold it in that term and after, and how many grants name it
//     executiveBoardChange(db, groupId, termId)  { stopIds, startIds }: who
//         stops and who starts being an officer if that group were marked
//
//   server/menu.ts: the Groups and positions page has the feature
//     "groups-and-positions", so buildMenu leaves it out while the switch is off.
//
//   server/members/roster.ts
//     loadProfile(db, memberId, viewer).positionsHeld: this term's positions
//         then next term's, each with href: the position page's address when
//         this viewer's profile row links to it (their own profile, or they can
//         manage groups and positions), else null. Always null while the
//         "groups-and-positions" switch is off for the viewer, since that page
//         answers not found. (Tested here because the switched-off e2e server
//         has the roster off too, so it has no profile to look at.)
//
// Past terms keep their holders when a position is deleted: its position_holders
// rows stay and the position row they point at still has its name.
//
// Manual checks left out: none.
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
  while (open.length) await open.pop()!.close();
});

const SWITCH = "groups-and-positions";

async function world() {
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
    (await db.select().from(s.auditLog)) as { action: string }[];

  const actions = await load("@root/server/actions/groups.ts");
  const read = await load("@root/server/groups.ts");

  await switchState("everyone");
  const me = await admin();
  const actor = { memberId: me.id };

  const holdersOf = async (positionId: string, termId: string) =>
    (
      (await db.select().from(s.positionHolders)) as {
        positionId: string;
        memberId: string;
        termId: string;
      }[]
    )
      .filter((h) => h.positionId === positionId && h.termId === termId)
      .map((h) => h.memberId)
      .sort();

  /** A group with the named positions, made through the actions. */
  const makeGroup = async (
    name: string,
    positionNames: string[],
    isExecutiveBoard = false,
  ) => {
    const g = await actions.createGroup(db, actor, { name, isExecutiveBoard });
    expect(g.ok, JSON.stringify(g)).toBe(true);
    const made: { id: string; name: string }[] = [];
    for (const p of positionNames) {
      const r = await actions.createPosition(db, actor, {
        groupId: g.data.id,
        name: p,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      made.push(r.data);
    }
    return { id: g.data.id as string, name, positions: made };
  };

  const assign = (
    termId: string,
    positions: { positionId: string; memberIds: string[] }[],
  ) => actions.setPositionHolders(db, actor, { termId, positions });

  return {
    ...t,
    s,
    insert,
    fall,
    spring,
    member,
    admin,
    grantedOnly,
    switchState,
    auditRows,
    actions,
    read,
    me,
    actor,
    holdersOf,
    makeGroup,
    assign,
  };
}

const sorted = (xs: string[]) => [...xs].sort();

// ---------------------------------------------------------------------------

describe("creating groups and positions", () => {
  it("Confirm an admin who creates the Executive Board with positions President and Treasurer sees the group list those positions", async () => {
    const w = await world();
    const g = await w.makeGroup("Executive Board", ["President", "Treasurer"]);
    const groups = await w.read.listGroups(w.db, w.spring.id);
    const listed = groups.find((x: { id: string }) => x.id === g.id);
    expect(listed.name).toBe("Executive Board");
    expect(
      listed.positions.map((p: { name: string }) => p.name).sort(),
    ).toEqual(["President", "Treasurer"]);
    expect(
      (await w.auditRows()).filter((a) => /^groups\./.test(a.action)),
    ).toHaveLength(3);
  });

  it("Confirm someone without 'Manage groups and positions' is refused every groups action and nothing is saved", async () => {
    const w = await world();
    const g = await w.makeGroup("Service Committee", ["Service Chair"]);
    const outsider = await w.grantedOnly("change-permissions");
    const actor = { memberId: outsider.id };
    const before = await w.read.listGroups(w.db, w.spring.id);
    for (const r of [
      await w.actions.createGroup(w.db, actor, { name: "Nope" }),
      await w.actions.updateGroup(w.db, actor, {
        groupId: g.id,
        isExecutiveBoard: true,
      }),
      await w.actions.createPosition(w.db, actor, {
        groupId: g.id,
        name: "Nope",
      }),
      await w.actions.setPositionHolders(w.db, actor, {
        termId: w.spring.id,
        positions: [
          { positionId: g.positions[0]!.id, memberIds: [outsider.id] },
        ],
      }),
      await w.actions.deletePosition(w.db, actor, {
        positionId: g.positions[0]!.id,
      }),
    ]) {
      expect(r).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.read.listGroups(w.db, w.spring.id)).toEqual(before);
  });
});

describe("holders for a term", () => {
  it("Confirm assigning two members to a position for the current term makes both hold it that term only", async () => {
    const w = await world();
    const g = await w.makeGroup("Service Committee", ["Service Chair"]);
    const chair = g.positions[0]!;
    const [a, b] = [await w.member(), await w.member()];
    const r = await w.assign(w.spring.id, [
      { positionId: chair.id, memberIds: [a.id, b.id] },
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.holdersOf(chair.id, w.spring.id)).toEqual(
      sorted([a.id, b.id]),
    );
    expect(await w.holdersOf(chair.id, w.fall.id)).toEqual([]);
    const listed = (await w.read.listGroups(w.db, w.spring.id))
      .find((x: { id: string }) => x.id === g.id)
      .positions.find((p: { id: string }) => p.id === chair.id);
    expect(sorted(listed.holderIds)).toEqual(sorted([a.id, b.id]));
    const inFall = (await w.read.listGroups(w.db, w.fall.id))
      .find((x: { id: string }) => x.id === g.id)
      .positions.find((p: { id: string }) => p.id === chair.id);
    expect(inFall.holderIds).toEqual([]);
  });

  it("Confirm filling several positions in one save gives every position exactly its holders for that term, and leaves other terms and unlisted positions alone", async () => {
    const w = await world();
    const board = await w.makeGroup("Executive Board", [
      "President",
      "Treasurer",
    ]);
    const other = await w.makeGroup("Service Committee", ["Service Chair"]);
    const [president, treasurer] = board.positions;
    const chair = other.positions[0]!;
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];

    await w.assign(w.fall.id, [
      { positionId: president!.id, memberIds: [c.id] },
    ]);
    await w.assign(w.spring.id, [{ positionId: chair.id, memberIds: [c.id] }]);

    const r = await w.assign(w.spring.id, [
      { positionId: president!.id, memberIds: [a.id] },
      { positionId: treasurer!.id, memberIds: [b.id, c.id] },
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.holdersOf(president!.id, w.spring.id)).toEqual([a.id]);
    expect(await w.holdersOf(treasurer!.id, w.spring.id)).toEqual(
      sorted([b.id, c.id]),
    );
    expect(await w.holdersOf(president!.id, w.fall.id)).toEqual([c.id]);
    expect(await w.holdersOf(chair.id, w.spring.id)).toEqual([c.id]);

    // Saving again with fewer holders removes the others, for that term only.
    await w.assign(w.spring.id, [
      { positionId: treasurer!.id, memberIds: [b.id] },
    ]);
    expect(await w.holdersOf(treasurer!.id, w.spring.id)).toEqual([b.id]);
    expect(await w.holdersOf(president!.id, w.fall.id)).toEqual([c.id]);
  });

  it("Confirm the Testers group takes holders and loses them like any other group", async () => {
    const w = await world();
    const { TESTERS_GROUP_ID } = w.s;
    const listed = (await w.read.listGroups(w.db, w.spring.id)).find(
      (x: { id: string }) => x.id === TESTERS_GROUP_ID,
    );
    expect(listed.isTesters).toBe(true);

    const made = await w.actions.createPosition(w.db, w.actor, {
      groupId: TESTERS_GROUP_ID,
      name: "Early tester",
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const [a, b] = [await w.member(), await w.member()];
    await w.assign(w.spring.id, [
      { positionId: made.data.id, memberIds: [a.id, b.id] },
    ]);
    expect(await w.holdersOf(made.data.id, w.spring.id)).toEqual(
      sorted([a.id, b.id]),
    );
    await w.assign(w.spring.id, [
      { positionId: made.data.id, memberIds: [b.id] },
    ]);
    expect(await w.holdersOf(made.data.id, w.spring.id)).toEqual([b.id]);
  });
});

describe("the executive board and officers", () => {
  it("Confirm the people holding positions in the marked group are officers this term whatever the positions are called, and holders of a position called President in another group are not", async () => {
    const w = await world();
    const board = await w.makeGroup(
      "Executive Board",
      ["Historian", "Keeper of the Keys"],
      true,
    );
    const alumni = await w.makeGroup("Alumni Association", ["President"]);
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];
    await w.assign(w.spring.id, [
      { positionId: board.positions[0]!.id, memberIds: [a.id] },
      { positionId: board.positions[1]!.id, memberIds: [b.id] },
      { positionId: alumni.positions[0]!.id, memberIds: [c.id] },
    ]);
    expect(sorted(await w.read.officerIds(w.db, w.spring.id))).toEqual(
      sorted([a.id, b.id]),
    );
    // Only this term's holders count.
    expect(await w.read.officerIds(w.db, w.fall.id)).toEqual([]);
  });

  it("Confirm marking another group as the executive board makes it the only one and moves who is an officer, previewing who stops and starts first", async () => {
    const w = await world();
    const board = await w.makeGroup("Executive Board", ["President"], true);
    const service = await w.makeGroup("Service Committee", ["Service Chair"]);
    const [a, b] = [await w.member(), await w.member()];
    await w.assign(w.spring.id, [
      { positionId: board.positions[0]!.id, memberIds: [a.id] },
      { positionId: service.positions[0]!.id, memberIds: [b.id] },
    ]);

    const preview = await w.read.executiveBoardChange(
      w.db,
      service.id,
      w.spring.id,
    );
    expect(preview.stopIds).toEqual([a.id]);
    expect(preview.startIds).toEqual([b.id]);
    // Previewing changes nothing.
    expect(await w.read.officerIds(w.db, w.spring.id)).toEqual([a.id]);

    const r = await w.actions.updateGroup(w.db, w.actor, {
      groupId: service.id,
      isExecutiveBoard: true,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const groups = await w.read.listGroups(w.db, w.spring.id);
    expect(
      groups
        .filter((g: { isExecutiveBoard: boolean }) => g.isExecutiveBoard)
        .map((g: { id: string }) => g.id),
    ).toEqual([service.id]);
    expect(await w.read.officerIds(w.db, w.spring.id)).toEqual([b.id]);
  });

  it("Confirm with no group marked as the executive board nobody is an officer", async () => {
    const w = await world();
    const g = await w.makeGroup("Service Committee", ["Service Chair"]);
    const a = await w.member();
    await w.assign(w.spring.id, [
      { positionId: g.positions[0]!.id, memberIds: [a.id] },
    ]);
    expect(await w.read.officerIds(w.db, w.spring.id)).toEqual([]);
  });
});

describe("groups don't sit inside other groups", () => {
  it("Confirm creating or changing a group with another group to sit inside is refused, nothing is saved and the groups table has no column for it", async () => {
    const w = await world();
    const outer = await w.makeGroup("Executive Board", ["President"]);
    const before = await w.read.listGroups(w.db, w.spring.id);

    for (const key of ["parentGroupId", "parentId", "insideGroupId"]) {
      const made = await w.actions.createGroup(w.db, w.actor, {
        name: "Sub-committee",
        [key]: outer.id,
      });
      expect(made.ok, key).toBe(false);
      expect(made.error, key).toBe("invalid-input");
    }
    const moved = await w.actions.updateGroup(w.db, w.actor, {
      groupId: (await w.makeGroup("Service Committee", [])).id,
      parentGroupId: outer.id,
    });
    expect(moved).toMatchObject({ ok: false, error: "invalid-input" });

    const after = await w.read.listGroups(w.db, w.spring.id);
    expect(after.map((g: { name: string }) => g.name).sort()).toEqual(
      [
        ...before.map((g: { name: string }) => g.name),
        "Service Committee",
      ].sort(),
    );

    const columns = (
      await w.db.$client.query(
        `select column_name from information_schema.columns where table_name = 'groups'`,
      )
    ).rows.map((r: { column_name: string }) => r.column_name);
    expect(columns.filter((c: string) => /parent|inside|nest/.test(c))).toEqual(
      [],
    );
  });
});

describe("a position that goes", () => {
  it("Confirm the impact of deleting a position counts this term's holders and its grants before anything is deleted", async () => {
    const w = await world();
    const g = await w.makeGroup("Executive Board", ["Treasurer"], true);
    const treasurer = g.positions[0]!;
    const [a, b] = [await w.member(), await w.member()];
    await w.assign(w.spring.id, [
      { positionId: treasurer.id, memberIds: [a.id, b.id] },
    ]);
    const role = await w.insert(w.s.roles, { name: "Treasurer money" });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.spring.id,
      positionId: treasurer.id,
    });
    const impact = await w.read.positionDeleteImpact(
      w.db,
      treasurer.id,
      w.spring.id,
    );
    expect(impact).toEqual({ holders: 2, grants: 1 });
    expect(await w.holdersOf(treasurer.id, w.spring.id)).toHaveLength(2);
  });

  it("Confirm disabling a held position takes it off the groups page and ends what it gave this term, but past terms keep who held it and its name", async () => {
    const w = await world();
    const g = await w.makeGroup("Executive Board", ["Treasurer"], true);
    const treasurer = g.positions[0]!;
    const [past, now] = [await w.member(), await w.member()];
    await w.assign(w.fall.id, [
      { positionId: treasurer.id, memberIds: [past.id] },
    ]);
    await w.assign(w.spring.id, [
      { positionId: treasurer.id, memberIds: [now.id] },
    ]);
    expect(await w.read.officerIds(w.db, w.spring.id)).toEqual([now.id]);

    const { disablePosition } = await load(
      "@root/server/actions/position-changes.ts",
    );
    const r = await disablePosition(w.db, w.actor, {
      positionId: treasurer.id,
      holderIds: [now.id],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const listed = (await w.read.listGroups(w.db, w.spring.id)).find(
      (x: { id: string }) => x.id === g.id,
    );
    expect(listed.positions).toEqual([]);
    expect(await w.read.officerIds(w.db, w.spring.id)).toEqual([]);
    expect(await w.read.emptyPositions(w.db, w.spring.id)).toEqual([]);

    // The past term's record still exists and still names the position.
    const rows = (
      await w.db.$client.query(
        `select p.name from position_holders h
           join positions p on p.id = h.position_id
          where h.term_id = $1 and h.member_id = $2`,
        [w.fall.id, past.id],
      )
    ).rows;
    expect(rows).toEqual([{ name: "Treasurer" }]);
    expect(
      (await w.auditRows()).filter((a) => /^groups\./.test(a.action)).length,
    ).toBeGreaterThan(0);
  });
});

describe("positions with nobody this term", () => {
  it("Confirm positions with no holder this term are listed, and leave the list once they're filled", async () => {
    const w = await world();
    const g = await w.makeGroup("Executive Board", ["President", "Treasurer"]);
    const [president, treasurer] = g.positions;
    const named = async () =>
      (await w.read.emptyPositions(w.db, w.spring.id))
        .map((p: { name: string }) => p.name)
        .sort();
    expect(await named()).toEqual(["President", "Treasurer"]);

    const a = await w.member();
    await w.assign(w.spring.id, [
      { positionId: president!.id, memberIds: [a.id] },
    ]);
    expect(await named()).toEqual(["Treasurer"]);

    // Holding it in another term doesn't fill it for this one.
    await w.assign(w.fall.id, [
      { positionId: treasurer!.id, memberIds: [a.id] },
    ]);
    expect(await named()).toEqual(["Treasurer"]);

    await w.assign(w.spring.id, [
      { positionId: treasurer!.id, memberIds: [a.id] },
    ]);
    expect(await named()).toEqual([]);
  });
});

describe("the menu entry", () => {
  const holder = { isAdmin: false, can: () => true };

  it("Confirm Groups and positions sits in the Officer group, moves within it but can't be hidden", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const on = { ...holder, isOn: () => true };
    const find = (
      menu: { heading: string | null; items: { href: string }[] }[],
    ) => menu.find((g) => g.items.some((i) => i.href === "/groups"))?.heading;
    expect(find(buildMenu(on))).toBe("Officer");

    // Membership's address depends on which of its tabs are switched on.
    const membership = buildMenu(on)
      .flatMap((g: { items: { label: string; href: string }[] }) => g.items)
      .find((i: { label: string }) => i.label === "Membership").href;
    const moved = buildMenu(on, {
      order: ["/groups", membership],
      hidden: ["/groups"],
      links: [],
    });
    const officer = moved
      .find((g: { heading: string | null }) => g.heading === "Officer")
      .items.map((i: { href: string }) => i.href);
    expect(officer).toContain("/groups");
    expect(officer.indexOf("/groups")).toBeLessThan(
      officer.indexOf(membership),
    );
  });

  it("Confirm the menu has no Groups and positions entry while the switch is off, even for someone who can manage them", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const off = {
      ...holder,
      isOn: (feature: string) => feature !== SWITCH,
    };
    const hrefs = buildMenu(off).flatMap((g: { items: { href: string }[] }) =>
      g.items.map((i) => i.href),
    );
    expect(hrefs).not.toContain("/groups");
  });
});

describe("the groups-and-positions feature switch", () => {
  it("Confirm every groups action answers not found while the switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const g = await w.makeGroup("Executive Board", ["President"]);
    const a = await w.member();
    await w.db.$client.query(
      `update feature_switch set state = 'off' where name = $1`,
      [SWITCH],
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const before = await w.read.listGroups(w.db, w.spring.id);
    const auditBefore = await w.auditRows();
    for (const r of [
      await w.actions.createGroup(w.db, w.actor, { name: "Nope" }),
      await w.actions.updateGroup(w.db, w.actor, {
        groupId: g.id,
        isExecutiveBoard: true,
      }),
      await w.actions.createPosition(w.db, w.actor, {
        groupId: g.id,
        name: "Nope",
      }),
      await w.actions.setPositionHolders(w.db, w.actor, {
        termId: w.spring.id,
        positions: [{ positionId: g.positions[0]!.id, memberIds: [a.id] }],
      }),
      await w.actions.deletePosition(w.db, w.actor, {
        positionId: g.positions[0]!.id,
      }),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.read.listGroups(w.db, w.spring.id)).toEqual(before);
    expect(await w.auditRows()).toEqual(auditBefore);
  });
});

// ---------------------------------------------------------------------------
// Next term's holders, who has the position's permissions on which day, and a
// position's own chapter Google account.
//
// The interface these tests build to, in addition to the above:
//   positions.accountEmail (column account_email, text, nullable)
//   server/actions/groups.ts
//     setPositionAccount     { positionId, email }  saves the address
//     removePositionAccount  { positionId }         clears it
//     Both are for admins only, "Manage groups and positions" not being enough,
//     and need the "groups-and-positions" switch. An address outside the
//     chapter's Google Workspace domain (the chapter setting workspaceDomain;
//     none set means nothing is inside it) is
//     { ok: false, error: "invalid-input", fieldErrors: { email: [message] } }
//     with the message "Use an @example.org address. Accounts outside the
//     chapter's Google Workspace don't work here." and nothing is saved.

describe("permissions across terms", () => {
  afterEach(async () => {
    (await load("@root/server/clock.ts")).unpinClock();
  });

  const pin = async (iso: string) =>
    (await load("@root/server/clock.ts")).pinClock(new Date(iso));

  /** A position whose role ("edit-all-calendars") is granted to it in each of the terms. */
  async function grantedPosition(
    w: Awaited<ReturnType<typeof world>>,
    termIds: string[],
  ) {
    await w.insert(w.s.chapterSettings, {
      name: "timeZone",
      value: "America/Los_Angeles",
    });
    const g = await w.makeGroup("Leadership", ["Leadership Chair"]);
    const position = g.positions[0]!;
    const role = await w.insert(w.s.roles, { name: "Chair role" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "edit-all-calendars",
    });
    for (const termId of termIds) {
      await w.insert(w.s.grants, {
        roleId: role.id,
        termId,
        positionId: position.id,
      });
    }
    return position;
  }

  const allowed = async (
    w: Awaited<ReturnType<typeof world>>,
    memberId: string,
  ) => {
    const check = await load("@root/server/permissions/check.ts");
    return check.can(
      await check.loadAccess(w.db, memberId),
      "edit-all-calendars",
    ) as boolean;
  };

  it("Confirm next term's holders added early are listed for next term and get none of its permissions until next term starts", async () => {
    const w = await world();
    const position = await grantedPosition(w, [w.fall.id, w.spring.id]);
    const early = await w.member();
    await pin("2026-11-10T20:00:00Z");
    const r = await w.actions.addHolders(w.db, w.actor, {
      positionId: position.id,
      termId: w.spring.id,
      memberIds: [early.id],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const listed = (await w.read.listGroups(w.db, w.spring.id))
      .flatMap(
        (g: { positions: { id: string; holderIds: string[] }[] }) =>
          g.positions,
      )
      .find((p: { id: string }) => p.id === position.id);
    expect(listed.holderIds).toEqual([early.id]);
    // This term, the position still has no holders.
    const now = (await w.read.listGroups(w.db, w.fall.id))
      .flatMap(
        (g: { positions: { id: string; holderIds: string[] }[] }) =>
          g.positions,
      )
      .find((p: { id: string }) => p.id === position.id);
    expect(now.holderIds).toEqual([]);

    await pin("2026-11-10T20:00:00Z");
    expect(await allowed(w, early.id)).toBe(false);
    await pin("2026-12-18T20:00:00Z");
    expect(await allowed(w, early.id)).toBe(false);
    await pin("2027-01-19T20:00:00Z");
    expect(await allowed(w, early.id)).toBe(true);
  });

  it("Confirm without a transition the outgoing holder keeps the permissions through the term's last day and loses them the next day, and the next term's holder has them from its first day", async () => {
    const w = await world();
    const position = await grantedPosition(w, [w.fall.id, w.spring.id]);
    const outgoing = await w.member();
    const incoming = await w.member();
    // While Fall is running: adding to a term that's over only records it.
    await pin("2026-11-10T20:00:00Z");
    await w.assign(w.fall.id, [
      { positionId: position.id, memberIds: [outgoing.id] },
    ]);
    await w.assign(w.spring.id, [
      { positionId: position.id, memberIds: [incoming.id] },
    ]);

    await pin("2026-12-18T20:00:00Z"); // Fall's last day
    expect(await allowed(w, outgoing.id)).toBe(true);
    expect(await allowed(w, incoming.id)).toBe(false);
    await pin("2026-12-19T20:00:00Z"); // the next day
    expect(await allowed(w, outgoing.id)).toBe(false);
    expect(await allowed(w, incoming.id)).toBe(false);
    await pin("2027-01-18T20:00:00Z"); // the day before Spring
    expect(await allowed(w, incoming.id)).toBe(false);
    await pin("2027-01-19T20:00:00Z"); // Spring's first day
    expect(await allowed(w, incoming.id)).toBe(true);
    expect(await allowed(w, outgoing.id)).toBe(false);
  });

  it("Confirm a member holding the position in two back-to-back terms keeps its permissions on the last day and the first day of the next with no gap", async () => {
    const w = await world();
    const summer = await w.insert(w.s.terms, {
      name: "Summer 2027",
      startsOn: "2027-05-15",
      endsOn: "2027-08-20",
      isCurrent: false,
    });
    const position = await grantedPosition(w, [w.spring.id, summer.id]);
    const keeper = await w.member();
    await pin("2027-02-10T20:00:00Z");
    await w.assign(w.spring.id, [
      { positionId: position.id, memberIds: [keeper.id] },
    ]);
    await w.assign(summer.id, [
      { positionId: position.id, memberIds: [keeper.id] },
    ]);

    await pin("2027-05-14T20:00:00Z");
    expect(await allowed(w, keeper.id)).toBe(true);
    await pin("2027-05-15T20:00:00Z");
    expect(await allowed(w, keeper.id)).toBe(true);
  });
});

describe("a position's chapter Google account", () => {
  const MESSAGE =
    "Use an @example.org address. Accounts outside the chapter's Google Workspace don't work here.";

  afterEach(async () => {
    (await load("@root/server/clock.ts")).unpinClock();
  });

  async function accountWorld(domain: string | null = "example.org") {
    const w = await world();
    if (domain) {
      await w.insert(w.s.chapterSettings, {
        name: "workspaceDomain",
        value: domain,
      });
    }
    const g = await w.makeGroup("Leadership", ["Leadership Chair"]);
    const position = g.positions[0]!;
    const stored = async () =>
      (
        await w.db.$client.query(
          "select account_email from positions where id = $1",
          [position.id],
        )
      ).rows[0].account_email as string | null;
    return { w, position, stored };
  }

  it("Confirm an admin sets leadership@example.org as a position's account, it is saved with an audit entry, and removing it clears it", async () => {
    const { w, position, stored } = await accountWorld();
    const before = (await w.auditRows()).length;
    const r = await w.actions.setPositionAccount(w.db, w.actor, {
      positionId: position.id,
      email: "leadership@example.org",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await stored()).toBe("leadership@example.org");
    expect((await w.auditRows()).length).toBe(before + 1);

    // The domain is compared without regard to case.
    const again = await w.actions.setPositionAccount(w.db, w.actor, {
      positionId: position.id,
      email: "Chair@EXAMPLE.org",
    });
    expect(again.ok, JSON.stringify(again)).toBe(true);

    const gone = await w.actions.removePositionAccount(w.db, w.actor, {
      positionId: position.id,
    });
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
    expect(await stored()).toBeNull();
  });

  it("Confirm an address outside the chapter's Google Workspace domain is refused with the field error and nothing is saved", async () => {
    const { w, position, stored } = await accountWorld();
    await w.actions.setPositionAccount(w.db, w.actor, {
      positionId: position.id,
      email: "leadership@example.org",
    });
    for (const email of [
      "leadership@gmail.com",
      "leadership@evilexample.org",
      "leadership@example.org.example.com",
      "not an address",
    ]) {
      const r = await w.actions.setPositionAccount(w.db, w.actor, {
        positionId: position.id,
        email,
      });
      expect(r.ok, email).toBe(false);
      expect(r.error, email).toBe("invalid-input");
      expect(await stored(), email).toBe("leadership@example.org");
    }
    const outside = await w.actions.setPositionAccount(w.db, w.actor, {
      positionId: position.id,
      email: "leadership@gmail.com",
    });
    expect(outside.fieldErrors.email).toEqual([MESSAGE]);
  });

  it("Confirm with no Google Workspace domain set for the chapter no position account is accepted", async () => {
    const { w, position, stored } = await accountWorld(null);
    const r = await w.actions.setPositionAccount(w.db, w.actor, {
      positionId: position.id,
      email: "leadership@example.org",
    });
    expect(r.ok).toBe(false);
    expect(await stored()).toBeNull();
  });

  it("Confirm only an admin can set or remove a position account, even with 'Manage groups and positions', and with the switch off both are not found", async () => {
    const { w, position, stored } = await accountWorld();
    const set = await w.actions.setPositionAccount(w.db, w.actor, {
      positionId: position.id,
      email: "leadership@example.org",
    });
    expect(set.ok, JSON.stringify(set)).toBe(true);
    // A grant counts only inside its term, so today has to be in Spring.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-02-10T20:00:00Z"),
    );
    const manager = {
      memberId: (await w.grantedOnly("manage-groups-and-positions")).id,
    };
    const renamed = await w.actions.renamePosition(w.db, manager, {
      positionId: position.id,
      name: "Chair",
    });
    expect(renamed.ok, JSON.stringify(renamed)).toBe(true);
    const other = {
      memberId: (await w.grantedOnly("change-permissions")).id,
    };
    const audited = (await w.auditRows()).length;
    for (const [permission, outsider] of [
      ["manage-groups-and-positions", manager],
      ["change-permissions", other],
    ] as const) {
      expect(
        await w.actions.setPositionAccount(w.db, outsider, {
          positionId: position.id,
          email: "chair@example.org",
        }),
        permission,
      ).toEqual({ ok: false, error: "forbidden" });
      expect(
        await w.actions.removePositionAccount(w.db, outsider, {
          positionId: position.id,
        }),
        permission,
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await stored()).toBe("leadership@example.org");
    expect((await w.auditRows()).length).toBe(audited);

    await w.db.$client.query("update feature_switch set state = 'off'");
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(
      await w.actions.setPositionAccount(w.db, w.actor, {
        positionId: position.id,
        email: "leadership@example.org",
      }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(
      await w.actions.removePositionAccount(w.db, w.actor, {
        positionId: position.id,
      }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(await stored()).toBe("leadership@example.org");
  });
});

describe("position links on a profile", () => {
  afterEach(async () => {
    (await load("@root/server/clock.ts")).unpinClock();
  });

  it("Confirm profile position rows link for the member themselves and for a manager, not for others, and for nobody while groups-and-positions is off", async () => {
    const w = await world();
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2026-11-10T20:00:00Z"),
    );
    const g = await w.makeGroup("Service", ["Zed", "Abe"]);
    const [zed, abe] = g.positions;
    const holder = await w.member();
    const other = await w.member();
    await w.assign(w.fall.id, [
      { positionId: zed!.id, memberIds: [holder.id] },
    ]);
    await w.assign(w.spring.id, [
      { positionId: abe!.id, memberIds: [holder.id] },
    ]);

    const { loadProfile } = await load("@root/server/members/roster.ts");
    const { profileViewer } = await load("@root/server/profile-fields.ts");
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const rows = async (memberId: string) => {
      const viewer = await profileViewer(
        w.db,
        await loadAccess(w.db, memberId),
      );
      const profile = await loadProfile(w.db, holder.id, viewer);
      return profile.positionsHeld.map(
        (p: { name: string; href: string | null }) => [p.name, p.href],
      );
    };
    const linked = [
      ["Zed", `/groups/${g.id}/positions/${zed!.id}`],
      ["Abe", `/groups/${g.id}/positions/${abe!.id}`],
    ];
    const plain = [
      ["Zed", null],
      ["Abe", null],
    ];

    expect(await rows(holder.id)).toEqual(linked);
    expect(await rows(w.me.id)).toEqual(linked);
    expect(await rows(other.id)).toEqual(plain);

    await w.db.$client.query(
      `update feature_switch set state = 'off' where name = $1`,
      [SWITCH],
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await rows(holder.id)).toEqual(plain);
    expect(await rows(w.me.id)).toEqual(plain);
  });
});
