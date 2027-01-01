/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for "Assign roles", server side. Vitest + PGlite.
// The screens are in assign-roles.spec.ts (Playwright).
//
// The interface these tests build to, all from the ticket:
//   - server/permissions/list.ts has the permission "assign-roles", labelled
//     "Assign roles", under the heading "Chapter", given to the executive
//     board to start.
//   - grantRole, removeGrant (server/actions/roles.ts), addAdmin and
//     removeAdmin (server/actions/admins.ts) need "assign-roles", and no
//     longer need "change-permissions". Someone without it is { ok: false,
//     error: "forbidden" } and nothing is saved.
//   - Giving a role to oneself, directly or through a position, group or
//     account type that covers oneself, or making oneself an admin, is
//     { ok: false, error: "invalid-input" } whose messages hold
//     "You can't assign a role to yourself." (or "You can't make yourself an
//     admin.", or "You can't assign a role to {holder}, because it covers
//     you.") and "Another person who can assign roles has to do it."
//   - Making someone an admin tells every other current admin once, a row in
//     `notifications` of kind "admin-made" whose text names who was made an
//     admin and by whom. The new admin and whoever made them aren't told.
//   - createRole, updateRole and the position overrides still need only
//     "change-permissions".
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> };

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = {
    APP_SWITCHES: process.env.APP_SWITCHES,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  };
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
});

const open: Opened[] = [];
afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const ANOTHER = "Another person who can assign roles has to do it.";
const LAST_ADMIN = (name: string) =>
  `The app can't do this. ${name} is the only person who can change permissions.`;

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date("2027-02-10T20:00:00Z"));
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const spring = {
    ...(await insert(s.terms, {
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })),
    name: "Spring 2027",
  };
  for (const name of ["roles-and-grants", "notifications"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }

  let n = 0;
  const member = async (firstName = "Pat") => {
    n++;
    const m = await insert(s.members, {
      firstName,
      lastName: `Rivera${n}`,
      email: `person${n}@example.test`,
    });
    return { id: m.id, name: `${firstName} Rivera${n}` };
  };
  const admin = async () => {
    const m = await member("Diego");
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  /** A member whose only way to anything is a role with these permissions. */
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member("Gina");
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    const grant = await insert(s.grants, {
      roleId: role.id,
      termId: spring.id,
      memberId: m.id,
    });
    return { ...m, roleId: role.id, grantId: grant.id };
  };
  const role = async (permissions = ["edit-all-calendars"]) => {
    const name = `Role ${++n}`;
    const r = await insert(s.roles, { name });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: r.id, permission });
    }
    return { ...r, name };
  };
  const group = async () => {
    const name = `Committee ${++n}`;
    return { ...(await insert(s.groups, { name })), name };
  };
  const position = (groupId: string) =>
    insert(s.positions, { groupId, name: `Chair ${++n}` });
  const hold = (positionId: string, memberId: string) =>
    insert(s.positionHolders, { positionId, memberId, termId: spring.id });

  const snapshot = async () => ({
    admins: (await db.select().from(s.admins))
      .map((a: any) => a.memberId)
      .sort(),
    grants: (await db.select().from(s.grants)).map((g: any) => g.id).sort(),
    roles: (await db.select().from(s.rolePermissions))
      .map((r: any) => `${r.roleId}:${r.permission}`)
      .sort(),
    audit: (await db.select().from(s.auditLog)).length,
    notifications: (await db.select().from(s.notifications)).length,
  });
  const auditRows = async () => (await db.select().from(s.auditLog)) as any[];
  const adminMade = async () =>
    ((await db.select().from(s.notifications)) as any[]).filter(
      (r) => r.kind === "admin-made",
    );

  const admins = await load("@root/server/actions/admins.ts");
  const roleActions = await load("@root/server/actions/roles.ts");
  const groupActions = await load("@root/server/actions/groups.ts");
  const check = await load("@root/server/permissions/check.ts");
  const has = async (memberId: string, permission: string) =>
    check.can(await check.loadAccess(db, memberId), permission) as boolean;

  return {
    ...t,
    s,
    insert,
    spring,
    member,
    admin,
    grantedOnly,
    role,
    group,
    position,
    hold,
    snapshot,
    auditRows,
    adminMade,
    admins,
    roleActions,
    groupActions,
    has,
  };
}

function expectRefusedWith(result: any, ...lines: string[]) {
  expect(result).toMatchObject({ ok: false, error: "invalid-input" });
  const text = JSON.stringify(result.fieldErrors);
  for (const line of lines) expect(text).toContain(line);
}

describe("the permission", () => {
  it("Confirm the permissions list has Assign roles in the Chapter group, and the executive board has it to start", async () => {
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const found = PERMISSIONS.find((p: any) => p.name === "assign-roles");
    expect(found).toMatchObject({ label: "Assign roles", heading: "Chapter" });
    expect(found.defaultHolders).toContain("executive-board");
    const chapter = PERMISSIONS.filter((p: any) => p.heading === "Chapter");
    expect(chapter.map((p: any) => p.name)).toContain("change-permissions");
  });
});

describe("giving and taking away roles", () => {
  it("Confirm someone with Assign roles gives and takes away a role to a member, a position and a group, and the admin role, and each is saved and audited with who did it", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const actor = { memberId: me.id };
    const r = await w.role();
    const person = await w.member();
    const g = await w.group();
    const p = await w.position((await w.group()).id);

    const grantIds: string[] = [];
    for (const holder of [
      { memberId: person.id },
      { positionId: p.id },
      { groupId: g.id },
    ]) {
      const before = (await w.auditRows()).length;
      const made = await w.roleActions.grantRole(w.db, actor, {
        roleId: r.id,
        termId: w.spring.id,
        ...holder,
      });
      expect(made.ok, JSON.stringify(made)).toBe(true);
      grantIds.push(made.data.id);
      const rows = (await w.auditRows()).slice(before);
      expect(rows).toHaveLength(1);
      expect(rows[0].actorMemberId).toBe(me.id);
    }
    expect(await w.has(person.id, "edit-all-calendars")).toBe(true);

    for (const grantId of grantIds) {
      const before = (await w.auditRows()).length;
      const gone = await w.roleActions.removeGrant(w.db, actor, { grantId });
      expect(gone.ok, JSON.stringify(gone)).toBe(true);
      const rows = (await w.auditRows()).slice(before);
      expect(rows).toHaveLength(1);
      expect(rows[0].actorMemberId).toBe(me.id);
    }
    expect(await w.has(person.id, "edit-all-calendars")).toBe(false);

    const target = await w.member();
    const before = (await w.auditRows()).length;
    const added = await w.admins.addAdmin(w.db, actor, {
      memberId: target.id,
    });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    expect(await w.has(target.id, "change-permissions")).toBe(true);
    const removed = await w.admins.removeAdmin(w.db, actor, {
      memberId: target.id,
    });
    expect(removed.ok, JSON.stringify(removed)).toBe(true);
    expect(await w.has(target.id, "change-permissions")).toBe(false);
    const rows = (await w.auditRows())
      .slice(before)
      .filter((a) => /^admins\./.test(a.action));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.actorMemberId).toBe(me.id);
      expect(row.recordId).toBe(target.id);
    }
  });

  it("Confirm someone without Assign roles, with Change permissions or with nothing, is refused when they give or take away a role or the admin role, and nothing changes", async () => {
    const w = await world();
    const keeper = await w.admin();
    const other = await w.admin();
    const holder = await w.member();
    const r = await w.role();
    const existing = await w.insert(w.s.grants, {
      roleId: r.id,
      termId: w.spring.id,
      memberId: holder.id,
    });
    const changer = await w.grantedOnly("change-permissions");
    const plain = await w.member();
    const target = await w.member();
    const before = await w.snapshot();

    for (const who of [changer, plain]) {
      const actor = { memberId: who.id };
      const results = [
        await w.roleActions.grantRole(w.db, actor, {
          roleId: r.id,
          termId: w.spring.id,
          memberId: target.id,
        }),
        await w.roleActions.removeGrant(w.db, actor, { grantId: existing.id }),
        await w.admins.addAdmin(w.db, actor, { memberId: target.id }),
        await w.admins.removeAdmin(w.db, actor, { memberId: other.id }),
      ];
      for (const res of results) {
        expect(res).toEqual({ ok: false, error: "forbidden" });
      }
    }
    expect(keeper.id).toBeTruthy();
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm Change permissions alone still creates and edits roles and adds position overrides, but can't give the role it made", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("change-permissions");
    const actor = { memberId: me.id };
    const made = await w.roleActions.createRole(w.db, actor, {
      name: "Poster",
      permissions: ["edit-all-calendars"],
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const edited = await w.roleActions.updateRole(w.db, actor, {
      roleId: made.data.id,
      name: "Poster 2",
      permissions: ["edit-all-calendars", "close-events"],
    });
    expect(edited.ok, JSON.stringify(edited)).toBe(true);
    const p = await w.position((await w.group()).id);
    const o = await w.groupActions.addPositionOverride(w.db, actor, {
      positionId: p.id,
      permission: "close-events",
      effect: "add",
    });
    expect(o.ok, JSON.stringify(o)).toBe(true);

    const other = await w.member();
    const before = await w.snapshot();
    const refused = await w.roleActions.grantRole(w.db, actor, {
      roleId: made.data.id,
      termId: w.spring.id,
      memberId: other.id,
    });
    expect(refused).toEqual({ ok: false, error: "forbidden" });
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm Assign roles doesn't let someone create or edit roles", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const r = await w.role();
    const before = await w.snapshot();
    const results = [
      await w.roleActions.createRole(
        w.db,
        { memberId: me.id },
        { name: "Sneaky", permissions: ["edit-all-calendars"] },
      ),
      await w.roleActions.updateRole(
        w.db,
        { memberId: me.id },
        { roleId: r.id, name: "Renamed", permissions: ["close-events"] },
      ),
    ];
    for (const res of results) {
      expect(res).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm Change permissions changing which positions have Assign roles works like for any permission, and its holders can then give roles", async () => {
    const w = await world();
    await w.admin();
    const changer = await w.grantedOnly("change-permissions");
    const p = await w.position((await w.group()).id);
    const holder = await w.member();
    await w.hold(p.id, holder.id);
    expect(await w.has(holder.id, "assign-roles")).toBe(false);

    const added = await w.groupActions.addPositionOverride(
      w.db,
      { memberId: changer.id },
      { positionId: p.id, permission: "assign-roles", effect: "add" },
    );
    expect(added.ok, JSON.stringify(added)).toBe(true);
    expect(await w.has(holder.id, "assign-roles")).toBe(true);

    const r = await w.role();
    const target = await w.member();
    const made = await w.roleActions.grantRole(
      w.db,
      { memberId: holder.id },
      { roleId: r.id, termId: w.spring.id, memberId: target.id },
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);
  });
});

describe("a role is assigned once", () => {
  it("Confirm assigning a role the member already has for that term is refused naming the role, the member and the term, and nothing is saved", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const r = await w.role();
    const person = await w.member();
    const actor = { memberId: me.id };
    const first = await w.roleActions.grantRole(w.db, actor, {
      roleId: r.id,
      termId: w.spring.id,
      memberId: person.id,
    });
    expect(first.ok, JSON.stringify(first)).toBe(true);
    const before = await w.snapshot();
    const again = await w.roleActions.grantRole(w.db, actor, {
      roleId: r.id,
      termId: w.spring.id,
      memberId: person.id,
    });
    expectRefusedWith(
      again,
      `${r.name} is already granted to `,
      `for ${w.spring.name}.`,
    );
    expect(await w.snapshot()).toEqual(before);
  });
});

describe("nobody gives a role to themselves", () => {
  it("Confirm assigning a role to oneself is refused with a line saying another person has to do it, and nothing is saved", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const r = await w.role();
    const before = await w.snapshot();
    const res = await w.roleActions.grantRole(
      w.db,
      { memberId: me.id },
      { roleId: r.id, termId: w.spring.id, memberId: me.id },
    );
    expectRefusedWith(res, "You can't assign a role to yourself.", ANOTHER);
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm assigning a role to a position, a group or an account type that covers oneself is refused naming it, and a position or group that doesn't is fine", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const actor = { memberId: me.id };
    const r = await w.role();
    const group = await w.group();
    const mine = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Treasurer",
    });
    await w.hold(mine.id, me.id);
    const status = await w.insert(w.s.accountTypes, { name: "Active" });
    await w.insert(w.s.memberAccountTypes, {
      memberId: me.id,
      termId: w.spring.id,
      accountTypeId: status.id,
    });
    const before = await w.snapshot();

    for (const [holder, name] of [
      [{ positionId: mine.id }, "Treasurer"],
      [{ groupId: group.id }, group.name],
      [{ accountTypeId: status.id }, "Active"],
    ] as const) {
      const res = await w.roleActions.grantRole(w.db, actor, {
        roleId: r.id,
        termId: w.spring.id,
        ...holder,
      });
      expectRefusedWith(res, "because it covers you.", ANOTHER);
      expect(JSON.stringify(res.fieldErrors)).toContain(name);
    }
    expect(await w.snapshot()).toEqual(before);

    // Someone else's position and group aren't refused.
    const otherGroup = await w.group();
    const otherPosition = await w.position(otherGroup.id);
    for (const holder of [
      { positionId: otherPosition.id },
      { groupId: otherGroup.id },
    ]) {
      const ok = await w.roleActions.grantRole(w.db, actor, {
        roleId: r.id,
        termId: w.spring.id,
        ...holder,
      });
      expect(ok.ok, JSON.stringify(ok)).toBe(true);
    }
  });

  it("Confirm making oneself an admin is refused with a line saying another person has to do it, and someone else can make them one", async () => {
    const w = await world();
    const giver = await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const before = await w.snapshot();
    const res = await w.admins.addAdmin(
      w.db,
      { memberId: me.id },
      { memberId: me.id },
    );
    expectRefusedWith(res, "You can't make yourself an admin.", ANOTHER);
    expect(await w.snapshot()).toEqual(before);

    const other = await w.grantedOnly("assign-roles");
    const done = await w.admins.addAdmin(
      w.db,
      { memberId: other.id },
      { memberId: me.id },
    );
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(giver.id).toBeTruthy();
  });

  it("Confirm taking away a role from oneself isn't refused for that reason", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const r = await w.role();
    const own = await w.insert(w.s.grants, {
      roleId: r.id,
      termId: w.spring.id,
      memberId: me.id,
    });
    const res = await w.roleActions.removeGrant(
      w.db,
      { memberId: me.id },
      { grantId: own.id },
    );
    expect(res.ok, JSON.stringify(res)).toBe(true);
  });
});

describe("the last admin", () => {
  it("Confirm taking the admin role from the last admin is refused with the last-admin message even for someone with Assign roles, and a second admin makes it possible", async () => {
    const w = await world();
    const only = await w.admin();
    const me = await w.grantedOnly("assign-roles");
    const before = await w.snapshot();
    const res = await w.admins.removeAdmin(
      w.db,
      { memberId: me.id },
      { memberId: only.id },
    );
    expectRefusedWith(
      res,
      LAST_ADMIN(only.name),
      "Make someone else an admin first.",
    );
    expect(await w.snapshot()).toEqual(before);

    const second = await w.admin();
    const ok = await w.admins.removeAdmin(
      w.db,
      { memberId: me.id },
      { memberId: only.id },
    );
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(second.id).toBeTruthy();
  });
});

describe("telling the admins", () => {
  it("Confirm making someone an admin tells every other current admin once, who was made an admin and by whom, and not the new admin or the one who did it", async () => {
    const w = await world();
    const a = await w.admin();
    const b = await w.admin();
    const giver = await w.grantedOnly("assign-roles");
    const target = await w.member("Hannah");
    const res = await w.admins.addAdmin(
      w.db,
      { memberId: giver.id },
      { memberId: target.id },
    );
    expect(res.ok, JSON.stringify(res)).toBe(true);

    const rows = await w.adminMade();
    expect(rows.map((r: any) => r.memberId).sort()).toEqual(
      [a.id, b.id].sort(),
    );
    for (const row of rows) {
      const text = row.parts.map((p: any) => p.text).join("");
      expect(text).toContain(target.name);
      expect(text).toContain("was made an admin by");
      expect(text).toContain(giver.name);
    }

    // Asking again changes nothing, so nobody is told again.
    const again = await w.admins.addAdmin(
      w.db,
      { memberId: giver.id },
      { memberId: target.id },
    );
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(await w.adminMade()).toHaveLength(2);
  });

  it("Confirm an admin who makes another admin isn't told about it, the other admins are, and the new admin is told when the next one is made", async () => {
    const w = await world();
    const a = await w.admin();
    const b = await w.admin();
    const first = await w.member();
    const second = await w.member();
    await w.admins.addAdmin(w.db, { memberId: a.id }, { memberId: first.id });
    let told = (await w.adminMade()).map((r: any) => r.memberId);
    expect(told).toEqual([b.id]);

    await w.admins.addAdmin(w.db, { memberId: a.id }, { memberId: second.id });
    told = (await w.adminMade()).map((r: any) => r.memberId).sort();
    expect(told).toEqual([b.id, b.id, first.id].sort());
  });

  it("Confirm a refused attempt tells nobody", async () => {
    const w = await world();
    await w.admin();
    const me = await w.grantedOnly("assign-roles");
    await w.admins.addAdmin(w.db, { memberId: me.id }, { memberId: me.id });
    expect(await w.adminMade()).toHaveLength(0);
  });
});

describe("checking a corrected address, and keeping Messages in step, for someone with only Assign roles", () => {
  /** Someone with no account whose address an officer corrected. */
  async function corrected(w: Awaited<ReturnType<typeof world>>) {
    const officer = await w.admin();
    const pat = await w.member("Pat");
    await w.db
      .update(w.s.members)
      .set({ emailCorrectedByMemberId: officer.id })
      .where((await load("drizzle-orm")).eq(w.s.members.id, pat.id));
    const status = await w.insert(w.s.accountTypes, { name: "Regular" });
    await w.insert(w.s.memberAccountTypes, {
      memberId: pat.id,
      termId: w.spring.id,
      accountTypeId: status.id,
    });
    return pat;
  }

  it("Confirm assigning a role to a member with a corrected address, with only Assign roles, asks about the address first and saves once it's checked", async () => {
    const w = await world();
    const me = await w.grantedOnly("assign-roles");
    const pat = await corrected(w);
    const r = await w.role(["change-permissions"]);
    const give = (options?: { askFirst: true }) =>
      w.roleActions.grantRole(
        w.db,
        { memberId: me.id },
        { roleId: r.id, termId: w.spring.id, memberId: pat.id },
        options,
      );
    const before = await w.snapshot();

    const asked = await give({ askFirst: true });
    expect(asked).toMatchObject({
      ok: false,
      check: [{ memberId: pat.id }],
    });
    expect(await w.snapshot()).toEqual(before);

    const saved = await give();
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
  });

  it("Confirm making an admin of a member with a corrected address, with only Assign roles, asks about the address first and saves once it's checked", async () => {
    const w = await world();
    const me = await w.grantedOnly("assign-roles");
    const pat = await corrected(w);
    const before = await w.snapshot();

    const asked = await w.admins.addAdmin(
      w.db,
      { memberId: me.id },
      { memberId: pat.id },
      { askFirst: true },
    );
    expect(asked).toMatchObject({
      ok: false,
      check: [{ memberId: pat.id }],
    });
    expect(await w.snapshot()).toEqual(before);

    const saved = await w.admins.addAdmin(
      w.db,
      { memberId: me.id },
      { memberId: pat.id },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    expect(await w.has(pat.id, "change-permissions")).toBe(true);
  });

  it("Confirm making an admin, with only Assign roles, tells the messages service when that costs them Messages until they set up two-step sign-in", async () => {
    const w = await world();
    const { createStandIn, STAND_IN_SECRETS } = await load(
      "@root/lib/messages/stand-in.ts",
    );
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    const { saveTwoStepSettings } = await load("@root/server/two-step.ts");
    const { eq } = await load("drizzle-orm");
    const vitest = await import("vitest");
    const service = createStandIn({ start: null, now: () => Date.now() });
    vitest.vi.stubGlobal("fetch", service.fetch);
    process.env.MESSAGES_URL = "https://messages.test";
    process.env.MESSAGES_SECRET = STAND_IN_SECRETS.current;
    try {
      for (const name of ["messages", "two-step-sign-in"]) {
        await w.insert(w.s.featureSwitches, { name, state: "everyone" });
      }
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      const withAccount = async (name: string) => {
        const m = await w.member(name);
        const [row] = await w.db
          .insert(w.s.accounts)
          .values({
            id: `acct-${m.id}`,
            name: m.name,
            email: `${m.id}@example.test`,
          })
          .returning();
        await w.db
          .update(w.s.members)
          .set({ accountId: row.id })
          .where(eq(w.s.members.id, m.id));
        return m;
      };
      const me = await withAccount("Gina");
      const role = await w.insert(w.s.roles, { name: "Assigner" });
      await w.insert(w.s.rolePermissions, {
        roleId: role.id,
        permission: "assign-roles",
      });
      await w.insert(w.s.grants, {
        roleId: role.id,
        termId: w.spring.id,
        memberId: me.id,
      });
      await w.admin();
      const ben = await withAccount("Ben");
      await saveTwoStepSettings(w.db, {
        everyone: "off",
        admins: "required",
        app: true,
        email: false,
      });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      await processOutbox(w.db, handlers);
      const queuedBefore = (await w.db.select().from(w.s.outbox)).length;

      const made = await w.admins.addAdmin(
        w.db,
        { memberId: me.id },
        { memberId: ben.id },
      );
      expect(made.ok, JSON.stringify(made)).toBe(true);

      const told = (await w.db.select().from(w.s.outbox))
        .slice(queuedBefore)
        .filter((row: any) => /^messages-/.test(row.kind));
      expect(JSON.stringify(told)).toContain(ben.id);
    } finally {
      vitest.vi.unstubAllGlobals();
      delete process.env.MESSAGES_URL;
      delete process.env.MESSAGES_SECRET;
    }
  });
});

describe("telling the admins of an admin who accepted an invitation", () => {
  it("Confirm accepting a system admin's invitation to be an admin tells every other current admin, and not the new admin", async () => {
    const w = await world();
    const a = await w.admin();
    const b = await w.admin();
    const invited = await w.member("Hannah");
    const { newInvitationToken } = await load("@root/server/invitations.ts");
    const { acceptInvitation } = await load(
      "@root/server/actions/onboarding.ts",
    );
    const { token, tokenHash } = newInvitationToken();
    await w.insert(w.s.invitations, {
      memberId: invited.id,
      tokenHash,
      sentAt: new Date("2027-02-10T20:00:00Z"),
      expiresAt: new Date("2027-02-17T20:00:00Z"),
      adminBySystemAdmin: "Sam Systems",
    });

    const res = await acceptInvitation(
      w.db,
      { memberId: invited.id },
      { token, password: "a-long-enough-password" },
    );
    expect(res.ok, JSON.stringify(res)).toBe(true);

    expect(await w.has(invited.id, "change-permissions")).toBe(true);
    const rows = await w.adminMade();
    expect(rows.map((r: any) => r.memberId).sort()).toEqual(
      [a.id, b.id].sort(),
    );
    for (const row of rows) {
      const text = row.parts.map((p: any) => p.text).join("");
      expect(text).toContain(invited.name);
      expect(text).toContain("was made an admin by");
      expect(text).toContain("Sam Systems");
    }
  }, 120_000);
});
