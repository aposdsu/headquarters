// Acceptance tests for roles and grants, server side. Vitest + PGlite. The
// screens are in roles-and-grants.spec.ts (Playwright). Everything that makes
// or removes a role or grant is tested here, not in the browser, because every
// e2e spec shares one seeded database whose roles and grants other specs rely
// on.
//
// The interface these tests build to. Actions are called as
// action(db, { memberId }, input), need "change-permissions", and sit behind
// the "roles-and-grants" feature switch (off: "not-found"). A refusal for input
// is { ok: false, error: "invalid-input" } and nothing is saved.
//
//   server/actions/roles.ts
//     createRole  { name, permissions: string[] }        data { id }
//     updateRole  { roleId, name, permissions }          the role's permissions
//                 become exactly the ones listed
//     deleteRole  { roleId }                             its grants go with it
//     grantRole   { roleId, termId, groupId? | positionId? | accountTypeId? |
//                   memberId? }                          data { id }
//                 exactly one holder; the same role to the same holder for
//                 the same term twice is refused
//     removeGrant { grantId }
//   Permission names are the ones in server/permissions/list.ts ("edit-all-calendars").
//   A role needs a name (not blank) that no other role has, and at least one
//   permission, every one from that list.
//
//   server/roles.ts (readers, all take the database first)
//     listRoles(db)         { id, name, permissions: string[], grantCount }[]
//     listGrants(db, termId) { id, roleId, roleName, termId,
//                              holder: { kind: "group" | "position" |
//                                        "account-type" | "member",
//                                        id, name } }[]
//
//   server/menu.ts: the Permissions page has the feature "roles-and-grants",
//     so buildMenu leaves it out while the switch is off.
//
// A migrated, empty database already has the role "Event organiser", whether
// the seed ran or not.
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
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

const SWITCH = "roles-and-grants";

// Dates: Fall 2026 is over, Spring 2027 is the term "today" (2027-02-10) is in.
async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });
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
  /** A member whose only way to anything is a role with these permissions. */
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    const grant = await insert(s.grants, {
      roleId: role.id,
      termId: spring.id,
      memberId: m.id,
    });
    return { ...m, grantId: grant.id };
  };
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as { action: string }[];

  const actions = await load("@root/server/actions/roles.ts");
  const read = await load("@root/server/roles.ts");
  const check = await load("@root/server/permissions/check.ts");

  await insert(s.featureSwitches, { name: SWITCH, state: "everyone" });
  const me = await admin();
  const actor = { memberId: me.id };

  /** Whether a member has a permission today, read fresh as every request does. */
  const has = async (memberId: string, permission: string) =>
    check.can(await check.loadAccess(db, memberId), permission) as boolean;

  const makeRole = async (name: string, permissions: string[]) => {
    const r = await actions.createRole(db, actor, { name, permissions });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };

  const position = async (groupName = "Service Committee") => {
    const g = await insert(s.groups, { name: `${groupName} ${++n}` });
    const name = `Chair ${n}`;
    const p = await insert(s.positions, { groupId: g.id, name });
    return { group: g, position: p, name };
  };
  const holdPosition = (positionId: string, memberId: string, termId: string) =>
    insert(s.positionHolders, { positionId, memberId, termId });

  return {
    ...t,
    s,
    insert,
    fall,
    spring,
    member,
    admin,
    grantedOnly,
    auditRows,
    actions,
    read,
    check,
    me,
    actor,
    has,
    makeRole,
    position,
    holdPosition,
  };
}

const names = (xs: { name: string }[]) => xs.map((x) => x.name).sort();

// ---------------------------------------------------------------------------

describe("the starter role", () => {
  it("Confirm a new chapter's database already has the role Event organiser, with no seed needed and no Create events, which no longer exists", async () => {
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const t: Opened = await createTestDb();
    open.push(t);
    const { rows } = await (
      t.db as {
        $client: { query: (q: string) => Promise<{ rows: unknown[] }> };
      }
    ).$client.query(
      `select r.name, p.permission from roles r
         left join role_permissions p on p.role_id = r.id
        where r.name = 'Event organiser'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(
      (rows as { permission: string }[]).map((r) => r.permission),
    ).not.toContain("create-events");

    const read = await load("@root/server/roles.ts");
    const listed = (await read.listRoles(t.db)).find(
      (r: { name: string }) => r.name === "Event organiser",
    );
    expect(listed.permissions).not.toContain("create-events");
    expect(listed.grantCount).toBe(0);
  });
});

describe("creating and changing roles", () => {
  it("Confirm an admin who creates a role with permissions chosen from HQ's list sees it saved with exactly those permissions and one audit entry", async () => {
    const w = await world();
    const before = (await w.auditRows()).length;
    const id = await w.makeRole("Money team", [
      "manage-dues-and-fees",
      "manage-the-ledger",
    ]);
    const listed = (await w.read.listRoles(w.db)).find(
      (r: { id: string }) => r.id === id,
    );
    expect(listed.name).toBe("Money team");
    expect([...listed.permissions].sort()).toEqual([
      "manage-dues-and-fees",
      "manage-the-ledger",
    ]);
    expect(listed.grantCount).toBe(0);
    const added = (await w.auditRows())
      .slice(before)
      .filter((a) => /^roles\./.test(a.action));
    expect(added).toHaveLength(1);
  });

  it("Confirm a role with no name, no permissions, a permission that isn't in HQ's list or a name another role has is refused and nothing is saved", async () => {
    const w = await world();
    await w.makeRole("Money team", ["manage-the-ledger"]);
    const before = await w.read.listRoles(w.db);
    const auditBefore = await w.auditRows();
    for (const input of [
      { name: "", permissions: ["manage-the-ledger"] },
      { name: "   ", permissions: ["manage-the-ledger"] },
      { name: "No permissions", permissions: [] },
      { name: "Typo", permissions: ["manage-the-ledgr"] },
      { name: "Half right", permissions: ["manage-the-ledger", "fly-a-plane"] },
      { name: "Money team", permissions: ["edit-all-calendars"] },
    ]) {
      const r = await w.actions.createRole(w.db, w.actor, input);
      expect(r, JSON.stringify(input)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    }
    expect(await w.read.listRoles(w.db)).toEqual(before);
    expect(await w.auditRows()).toEqual(auditBefore);
  });

  it("Confirm changing a role replaces its name and permissions, refuses the same mistakes, and reaches the people it's granted to on their next check", async () => {
    const w = await world();
    const id = await w.makeRole("Event helpers", ["edit-all-calendars"]);
    const other = await w.makeRole("Other role", ["view-reports"]);
    const person = await w.member();
    await w.actions.grantRole(w.db, w.actor, {
      roleId: id,
      termId: w.spring.id,
      memberId: person.id,
    });
    expect(await w.has(person.id, "edit-all-calendars")).toBe(true);
    expect(await w.has(person.id, "close-events")).toBe(false);

    for (const input of [
      { roleId: id, name: "", permissions: ["close-events"] },
      { roleId: id, name: "Event helpers", permissions: [] },
      { roleId: id, name: "Event helpers", permissions: ["nope"] },
      { roleId: id, name: "Other role", permissions: ["close-events"] },
    ]) {
      const r = await w.actions.updateRole(w.db, w.actor, input);
      expect(r, JSON.stringify(input)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    }
    expect(await w.has(person.id, "edit-all-calendars")).toBe(true);

    const r = await w.actions.updateRole(w.db, w.actor, {
      roleId: id,
      name: "Event team",
      permissions: ["close-events", "share-calendars"],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const listed = await w.read.listRoles(w.db);
    const changed = listed.find((x: { id: string }) => x.id === id);
    expect(changed.name).toBe("Event team");
    expect([...changed.permissions].sort()).toEqual([
      "close-events",
      "share-calendars",
    ]);
    expect(changed.grantCount).toBe(1);
    expect(
      listed.find((x: { id: string }) => x.id === other).permissions,
    ).toEqual(["view-reports"]);
    expect(await w.has(person.id, "edit-all-calendars")).toBe(false);
    expect(await w.has(person.id, "close-events")).toBe(true);
    expect(await w.has(person.id, "share-calendars")).toBe(true);
    // Saving a role under its own name isn't a duplicate.
    expect(
      (
        await w.actions.updateRole(w.db, w.actor, {
          roleId: id,
          name: "Event team",
          permissions: ["close-events"],
        })
      ).ok,
    ).toBe(true);
  });

  it("Confirm deleting a role removes it and its grants, and the people it covered lose its permissions", async () => {
    const w = await world();
    const id = await w.makeRole("Event helpers", ["edit-all-calendars"]);
    const keep = await w.makeRole("Keeper", ["view-reports"]);
    const person = await w.member();
    await w.actions.grantRole(w.db, w.actor, {
      roleId: id,
      termId: w.spring.id,
      memberId: person.id,
    });
    await w.actions.grantRole(w.db, w.actor, {
      roleId: keep,
      termId: w.spring.id,
      memberId: person.id,
    });
    expect(await w.has(person.id, "edit-all-calendars")).toBe(true);

    const r = await w.actions.deleteRole(w.db, w.actor, { roleId: id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(
      (await w.read.listRoles(w.db)).map((x: { id: string }) => x.id),
    ).not.toContain(id);
    expect(
      (await w.read.listGrants(w.db, w.spring.id)).map(
        (g: { roleId: string }) => g.roleId,
      ),
    ).not.toContain(id);
    expect(await w.has(person.id, "edit-all-calendars")).toBe(false);
    expect(await w.has(person.id, "view-reports")).toBe(true);
    expect((await w.actions.deleteRole(w.db, w.actor, { roleId: id })).ok).toBe(
      false,
    );
  });
});

describe("granting a role", () => {
  it("Confirm granting a role to a group, a position, an account type or one member gives exactly the people it covers its permissions for that term only", async () => {
    const w = await world();
    const role = await w.makeRole("Event helpers", ["edit-all-calendars"]);
    const [viaGroup, viaPosition, viaType, direct, outsider] = [
      await w.member(),
      await w.member(),
      await w.member(),
      await w.member(),
      await w.member(),
    ];
    const g = await w.position();
    await w.holdPosition(g.position.id, viaGroup.id, w.spring.id);
    const p = await w.position();
    await w.holdPosition(p.position.id, viaPosition.id, w.spring.id);
    const type = await w.insert(w.s.accountTypes, { name: "Active" });
    await w.insert(w.s.memberAccountTypes, {
      memberId: viaType.id,
      termId: w.spring.id,
      accountTypeId: type.id,
    });
    for (const m of [viaGroup, viaPosition, viaType, direct, outsider]) {
      expect(await w.has(m.id, "edit-all-calendars")).toBe(false);
    }

    const holders = [
      { groupId: g.group.id },
      { positionId: p.position.id },
      { accountTypeId: type.id },
      { memberId: direct.id },
    ];
    const made: string[] = [];
    for (const holder of holders) {
      const r = await w.actions.grantRole(w.db, w.actor, {
        roleId: role,
        termId: w.spring.id,
        ...holder,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      made.push(r.data.id);
    }
    for (const m of [viaGroup, viaPosition, viaType, direct]) {
      expect(await w.has(m.id, "edit-all-calendars")).toBe(true);
    }
    expect(await w.has(outsider.id, "edit-all-calendars")).toBe(false);

    const listed = await w.read.listGrants(w.db, w.spring.id);
    const mine = listed.filter((x: { id: string }) => made.includes(x.id));
    expect(mine).toHaveLength(4);
    expect(
      mine.map((x: { holder: { kind: string } }) => x.holder.kind).sort(),
    ).toEqual(["account-type", "group", "member", "position"]);
    expect(
      mine.find(
        (x: { holder: { kind: string } }) => x.holder.kind === "position",
      ).holder.name,
    ).toBe(p.name);
    expect(
      mine.find((x: { holder: { kind: string } }) => x.holder.kind === "group")
        .roleName,
    ).toBe("Event helpers");
    // Another term lists none of them.
    expect(
      (await w.read.listGrants(w.db, w.fall.id)).filter((x: { id: string }) =>
        made.includes(x.id),
      ),
    ).toEqual([]);

    // A grant for a past term gives nothing today.
    const past = await w.member();
    const r = await w.actions.grantRole(w.db, w.actor, {
      roleId: role,
      termId: w.fall.id,
      memberId: past.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.has(past.id, "edit-all-calendars")).toBe(false);

    const grantAudit = (await w.auditRows()).filter((a) =>
      /^grants\./.test(a.action),
    );
    expect(grantAudit).toHaveLength(5);
  });

  it("Confirm a grant with no holder or with two holders, or the same role to the same holder for the same term twice, is refused and nothing is saved", async () => {
    const w = await world();
    const role = await w.makeRole("Event helpers", ["edit-all-calendars"]);
    const person = await w.member();
    const g = await w.position();
    const first = await w.actions.grantRole(w.db, w.actor, {
      roleId: role,
      termId: w.spring.id,
      memberId: person.id,
    });
    expect(first.ok).toBe(true);
    const before = await w.read.listGrants(w.db, w.spring.id);
    const auditBefore = await w.auditRows();

    for (const input of [
      { roleId: role, termId: w.spring.id },
      {
        roleId: role,
        termId: w.spring.id,
        memberId: person.id,
        groupId: g.group.id,
      },
      { roleId: role, termId: w.spring.id, memberId: person.id },
    ]) {
      const r = await w.actions.grantRole(w.db, w.actor, input);
      expect(r, JSON.stringify(input)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    }
    expect(await w.read.listGrants(w.db, w.spring.id)).toEqual(before);
    expect(await w.auditRows()).toEqual(auditBefore);

    // The same role to the same person in another term is a different grant.
    const other = await w.actions.grantRole(w.db, w.actor, {
      roleId: role,
      termId: w.fall.id,
      memberId: person.id,
    });
    expect(other.ok, JSON.stringify(other)).toBe(true);
  });

  it("Confirm removing a grant takes its permissions from the people it covered on their next check, and a permission-gated action is refused, unless another grant gives the same ones", async () => {
    const w = await world();
    const person = await w.grantedOnly("change-permissions");
    const actor = { memberId: person.id };
    const probe = () =>
      w.actions.createRole(w.db, actor, {
        name: `Probe ${Math.random()}`,
        permissions: ["edit-all-calendars"],
      });
    expect((await probe()).ok).toBe(true);
    expect(await w.has(person.id, "change-permissions")).toBe(true);

    const r = await w.actions.removeGrant(w.db, w.actor, {
      grantId: person.grantId,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.has(person.id, "change-permissions")).toBe(false);
    expect(await probe()).toEqual({ ok: false, error: "forbidden" });
    expect(
      (await w.read.listGrants(w.db, w.spring.id)).map(
        (g: { id: string }) => g.id,
      ),
    ).not.toContain(person.grantId);

    // A second grant that gives the same permission keeps it.
    const a = await w.makeRole("Event helpers", ["edit-all-calendars"]);
    const b = await w.makeRole("Event team", ["edit-all-calendars"]);
    const m = await w.member();
    const [ga, gb] = [
      await w.actions.grantRole(w.db, w.actor, {
        roleId: a,
        termId: w.spring.id,
        memberId: m.id,
      }),
      await w.actions.grantRole(w.db, w.actor, {
        roleId: b,
        termId: w.spring.id,
        memberId: m.id,
      }),
    ];
    await w.actions.removeGrant(w.db, w.actor, { grantId: ga.data.id });
    expect(await w.has(m.id, "edit-all-calendars")).toBe(true);
    await w.actions.removeGrant(w.db, w.actor, { grantId: gb.data.id });
    expect(await w.has(m.id, "edit-all-calendars")).toBe(false);
    expect(
      (await w.actions.removeGrant(w.db, w.actor, { grantId: gb.data.id })).ok,
    ).toBe(false);
  });
});

describe("who can change roles and grants", () => {
  it("Confirm someone without Change permissions is refused every roles and grants action, and nothing is saved", async () => {
    const w = await world();
    const role = await w.makeRole("Event helpers", ["edit-all-calendars"]);
    const target = await w.member();
    const made = await w.actions.grantRole(w.db, w.actor, {
      roleId: role,
      termId: w.spring.id,
      memberId: target.id,
    });
    const outsider = await w.grantedOnly(
      "edit-all-calendars",
      "manage-the-roster",
    );
    const actor = { memberId: outsider.id };
    const rolesBefore = await w.read.listRoles(w.db);
    const grantsBefore = await w.read.listGrants(w.db, w.spring.id);
    const auditBefore = await w.auditRows();
    for (const r of [
      await w.actions.createRole(w.db, actor, {
        name: "Nope",
        permissions: ["edit-all-calendars"],
      }),
      await w.actions.updateRole(w.db, actor, {
        roleId: role,
        name: "Nope",
        permissions: ["edit-all-calendars"],
      }),
      await w.actions.deleteRole(w.db, actor, { roleId: role }),
      await w.actions.grantRole(w.db, actor, {
        roleId: role,
        termId: w.spring.id,
        memberId: outsider.id,
      }),
      await w.actions.removeGrant(w.db, actor, { grantId: made.data.id }),
    ]) {
      expect(r).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.read.listRoles(w.db)).toEqual(rolesBefore);
    expect(await w.read.listGrants(w.db, w.spring.id)).toEqual(grantsBefore);
    expect(await w.auditRows()).toEqual(auditBefore);
  });

  it("Confirm a member who was granted Change permissions through a role can change roles and grants", async () => {
    const w = await world();
    const person = await w.grantedOnly("change-permissions");
    const r = await w.actions.createRole(
      w.db,
      { memberId: person.id },
      { name: "Made by a grantee", permissions: ["edit-all-calendars"] },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(names(await w.read.listRoles(w.db))).toContain("Made by a grantee");
  });
});

describe("the menu entry", () => {
  const holder = { isAdmin: false, can: () => true };
  const hrefs = (menu: { items: { href: string }[] }[]) =>
    menu.flatMap((g) => g.items.map((i) => i.href));

  it("Confirm Permissions is in the Admin group of the menu while the switch is on", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const menu = buildMenu({ ...holder, isOn: () => true });
    expect(
      menu.find((g: { items: { href: string }[] }) =>
        g.items.some((i) => i.href === "/permissions"),
      )?.heading,
    ).toBe("Admin");
  });

  it("Confirm the menu has no Permissions entry while the switch is off, even for someone who can change permissions", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const off = buildMenu({
      ...holder,
      isOn: (feature: string) => feature !== SWITCH,
    });
    expect(hrefs(off)).not.toContain("/permissions");
  });
});

describe("the roles-and-grants feature switch", () => {
  it("Confirm every roles and grants action answers not found while the switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const role = await w.makeRole("Event helpers", ["edit-all-calendars"]);
    const target = await w.member();
    const made = await w.actions.grantRole(w.db, w.actor, {
      roleId: role,
      termId: w.spring.id,
      memberId: target.id,
    });
    await w.db.$client.query(
      `update feature_switch set state = 'off' where name = $1`,
      [SWITCH],
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const rolesBefore = await w.read.listRoles(w.db);
    const grantsBefore = await w.read.listGrants(w.db, w.spring.id);
    const auditBefore = await w.auditRows();
    for (const r of [
      await w.actions.createRole(w.db, w.actor, {
        name: "Nope",
        permissions: ["edit-all-calendars"],
      }),
      await w.actions.updateRole(w.db, w.actor, {
        roleId: role,
        name: "Nope",
        permissions: ["edit-all-calendars"],
      }),
      await w.actions.deleteRole(w.db, w.actor, { roleId: role }),
      await w.actions.grantRole(w.db, w.actor, {
        roleId: role,
        termId: w.spring.id,
        memberId: w.me.id,
      }),
      await w.actions.removeGrant(w.db, w.actor, { grantId: made.data.id }),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.read.listRoles(w.db)).toEqual(rolesBefore);
    expect(await w.read.listGrants(w.db, w.spring.id)).toEqual(grantsBefore);
    expect(await w.auditRows()).toEqual(auditBefore);
  });
});
