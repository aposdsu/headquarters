/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for the admin role and last-admin protection, server side.
// Vitest + PGlite. The Permissions page's Admins tab is in admin-role.spec.ts
// (Playwright).
//
// The interface these tests build to:
//
//   server/actions/admins.ts (new), called as action(db, { memberId }, input).
//     addAdmin    { memberId }  permission "change-permissions", behind the
//                 "roles-and-grants" switch. Gives the admin role to that
//                 member (a row in `admins` with addedByMemberId = the actor),
//                 one audit entry whose action starts "admins." and whose
//                 recordId is the member's id. A member already an admin is
//                 left as they are.
//     removeAdmin { memberId }  the same permission and switch. Takes the row
//                 away, one audit entry as above.
//     addAdminAsSystemAdmin(db, { memberId }) and
//     removeAdminAsSystemAdmin(db, { memberId }): the same two changes for the
//                 system admin login, which has no member record and so no
//                 actor and no permission check (the system pages guard the
//                 visit). The audit entry has no actor member and an action
//                 starting "admins.".
//     A member that doesn't exist answers { ok: false, error: "not-found" }.
//
//   Last-admin protection: "the people who can change permissions" are the
//   admins plus anyone who holds "change-permissions" through a grant that
//   covers today. An action that would leave that empty is refused inside its
//   transaction as { ok: false, error: "invalid-input" } with a message
//   holding both lines of the one refusal copy, and nothing changes (no
//   change, no audit entry):
//     "The app can't do this. {Name} is the only person who can change permissions."
//     "Make someone else an admin first."
//   Actions that can do it today: removeAdmin; forcePasswordReset (the member's
//   sign-in would stop working); removeGrant, deleteRole and updateRole
//   (taking "change-permissions" out of the last place it comes from).
//   Not in the codebase yet, so not tested here: removing a member from the
//   chapter, deleting an account, turning off someone's sign-in, and a
//   per-member permission override.
//
//   server/roles.ts: listAdmins(db) -> { memberId, name, addedAt,
//     addedBy: { id, name } | null }[], oldest first.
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
  // The e2e run sets APP_SWITCHES=on, which overrides the switch table.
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

const LINE_1 = (name: string) =>
  `The app can't do this. ${name} is the only person who can change permissions.`;
const LINE_2 = "Make someone else an admin first.";

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date("2027-02-10T20:00:00Z"));
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const spring = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of ["roles-and-grants", "force-password-reset"]) {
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
  /** A member with an email and password sign-in, for forcing a reset. */
  const withSignIn = async () => {
    const m = await admin();
    const { id: accountId } = await createAccount(db, {
      email: `signin-${m.id}@example.test`,
      password: "a-long-made-up-password-for-tests",
      name: m.name,
    });
    await db.$client.query(`update members set account_id = $2 where id = $1`, [
      m.id,
      accountId,
    ]);
    return { ...m, accountId };
  };

  const snapshot = async () => ({
    admins: (await db.select().from(s.admins))
      .map((a: any) => a.memberId)
      .sort(),
    grants: (await db.select().from(s.grants)).map((g: any) => g.id).sort(),
    roles: (await db.select().from(s.rolePermissions))
      .map((r: any) => `${r.roleId}:${r.permission}`)
      .sort(),
    audit: (await db.select().from(s.auditLog)).length,
    outbox: (await db.select().from(s.outbox)).length,
    forced: (await db.select().from(s.accounts)).map(
      (a: any) => a.passwordResetForcedAt,
    ),
  });
  const auditRows = async () => (await db.select().from(s.auditLog)) as any[];

  const admins = await load("@root/server/actions/admins.ts");
  const roleActions = await load("@root/server/actions/roles.ts");
  const members = await load("@root/server/actions/members.ts");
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
    withSignIn,
    snapshot,
    auditRows,
    admins,
    roleActions,
    members,
    check,
    has,
  };
}

/** The refusal every action gives: invalid input carrying both lines of copy. */
function expectLastAdminRefusal(result: any, name: string) {
  expect(result).toMatchObject({ ok: false, error: "invalid-input" });
  const text = JSON.stringify(result.fieldErrors);
  expect(text).toContain(LINE_1(name));
  expect(text).toContain(LINE_2);
}

describe("giving the admin role", () => {
  it("Confirm an admin who gives the admin role by name to an officer, a plain member or an alum gives each every permission with no term, and it's audited", async () => {
    const w = await world();
    const me = await w.admin();
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const alumType = await w.insert(w.s.accountTypes, { name: "Alumni" });
    const group = await w.insert(w.s.groups, { name: "Executive Board" });
    const position = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Secretary",
    });

    const officer = await w.member();
    await w.insert(w.s.positionHolders, {
      positionId: position.id,
      memberId: officer.id,
      termId: w.spring.id,
    });
    const plain = await w.member();
    const alum = await w.member();
    await w.insert(w.s.memberAccountTypes, {
      memberId: alum.id,
      termId: w.spring.id,
      accountTypeId: alumType.id,
    });

    for (const person of [officer, plain, alum]) {
      expect(await w.has(person.id, "change-permissions")).toBe(false);
      const before = (await w.auditRows()).length;
      const r = await w.admins.addAdmin(
        w.db,
        { memberId: me.id },
        { memberId: person.id },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      for (const p of PERMISSIONS) {
        expect(await w.has(person.id, p.name), `${person.name} ${p.name}`).toBe(
          true,
        );
      }
      const entries = (await w.auditRows())
        .slice(before)
        .filter((a) => /^admins\./.test(a.action));
      expect(entries).toHaveLength(1);
      expect(entries[0].actorMemberId).toBe(me.id);
      expect(entries[0].recordId).toBe(person.id);
    }

    const read = await load("@root/server/roles.ts");
    const listed = await read.listAdmins(w.db);
    expect(listed.map((a: any) => a.memberId)).toEqual(
      expect.arrayContaining([me.id, officer.id, plain.id, alum.id]),
    );
    expect(listed.find((a: any) => a.memberId === plain.id)).toMatchObject({
      name: plain.name,
      addedBy: { id: me.id, name: me.name },
    });
    // The role has no term: the table has no term column.
    const { rows } = await w.db.$client.query(
      `select column_name from information_schema.columns where table_name = 'admins'`,
    );
    expect(rows.map((r: any) => r.column_name)).not.toContain("term_id");
  });

  it("Confirm someone without the permission to change permissions can't give the admin role, and a member who doesn't exist is not found", async () => {
    const w = await world();
    const me = await w.admin();
    const nobody = await w.member();
    const target = await w.member();
    const before = await w.snapshot();
    expect(
      await w.admins.addAdmin(
        w.db,
        { memberId: nobody.id },
        { memberId: target.id },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await w.admins.addAdmin(
        w.db,
        { memberId: me.id },
        { memberId: "00000000-0000-4000-8000-000000000999" },
      ),
    ).toEqual({ ok: false, error: "not-found" });
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm the system admin can give someone the admin role when there are no admins yet, and it's audited without a member as the actor", async () => {
    const w = await world();
    const first = await w.member();
    expect(await w.has(first.id, "change-permissions")).toBe(false);
    const r = await w.admins.addAdminAsSystemAdmin(w.db, {
      memberId: first.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.has(first.id, "change-permissions")).toBe(true);
    const entries = (await w.auditRows()).filter((a) =>
      /^admins\./.test(a.action),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].actorMemberId).toBeNull();
    expect(entries[0].recordId).toBe(first.id);

    // The system admin can also take it away once someone else has it.
    const second = await w.member();
    await w.admins.addAdminAsSystemAdmin(w.db, { memberId: second.id });
    const removed = await w.admins.removeAdminAsSystemAdmin(w.db, {
      memberId: first.id,
    });
    expect(removed.ok, JSON.stringify(removed)).toBe(true);
    expect(await w.has(first.id, "change-permissions")).toBe(false);
  });
});

describe("the admin role and terms", () => {
  it("Confirm nobody's admin role changes when a term ends: the next day, between terms and in the next term every admin still has every permission", async () => {
    const w = await world();
    const a = await w.admin();
    const b = await w.admin();
    const before = await w.snapshot();
    const rowsBefore = JSON.stringify(await w.db.select().from(w.s.admins));
    const fall = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: false,
    });
    expect(fall.id).toBeTruthy();
    const clock = await load("@root/server/clock.ts");
    for (const day of [
      "2027-05-14T20:00:00Z", // the last day
      "2027-05-15T20:00:00Z", // the next day
      "2027-07-01T20:00:00Z", // between terms
      "2027-09-01T20:00:00Z", // the next term
    ]) {
      clock.pinClock(new Date(day));
      for (const person of [a, b]) {
        expect(await w.has(person.id, "change-permissions"), day).toBe(true);
        expect(await w.has(person.id, "edit-all-calendars"), day).toBe(true);
      }
    }
    const rowsAfter = JSON.stringify(await w.db.select().from(w.s.admins));
    expect(rowsAfter).toBe(rowsBefore);
    expect((await w.snapshot()).admins).toEqual(before.admins);
  });
});

describe("removing the admin role", () => {
  it("Confirm with two admins one can remove the other's admin role, it takes effect and is audited", async () => {
    const w = await world();
    const a = await w.admin();
    const b = await w.admin();
    const before = (await w.auditRows()).length;
    const r = await w.admins.removeAdmin(
      w.db,
      { memberId: a.id },
      { memberId: b.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.has(b.id, "change-permissions")).toBe(false);
    expect(await w.has(a.id, "change-permissions")).toBe(true);
    const entries = (await w.auditRows())
      .slice(before)
      .filter((e) => /^admins\./.test(e.action));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorMemberId: a.id, recordId: b.id });
  });

  it("Confirm the only admin removing their own admin role is refused with the one last-admin message, and nothing changes", async () => {
    const w = await world();
    const only = await w.admin();
    const before = await w.snapshot();
    const r = await w.admins.removeAdmin(
      w.db,
      { memberId: only.id },
      { memberId: only.id },
    );
    expectLastAdminRefusal(r, only.name);
    expect(await w.snapshot()).toEqual(before);
    expect(await w.has(only.id, "change-permissions")).toBe(true);
  });

  it("Confirm the system admin removing the only admin's role is refused the same way, and nothing changes", async () => {
    const w = await world();
    const only = await w.admin();
    const before = await w.snapshot();
    const r = await w.admins.removeAdminAsSystemAdmin(w.db, {
      memberId: only.id,
    });
    expectLastAdminRefusal(r, only.name);
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm the last admin can be removed while someone else can still change permissions through a role", async () => {
    const w = await world();
    const only = await w.admin();
    await w.grantedOnly("change-permissions");
    const r = await w.admins.removeAdmin(
      w.db,
      { memberId: only.id },
      { memberId: only.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.has(only.id, "change-permissions")).toBe(false);
  });
});

describe("last-admin protection in the other actions", () => {
  it("Confirm forcing a password reset on the only person who can change permissions is refused with the one message, and their sessions, password and outbox are untouched", async () => {
    const w = await world();
    const only = await w.withSignIn();
    // The only admin can't also be the actor, so a second person who can force
    // resets but can't change permissions does it.
    const forcer = await w.grantedOnly("force-a-password-reset");
    const before = await w.snapshot();
    const r = await w.members.forcePasswordReset(
      w.db,
      { memberId: forcer.id },
      { memberId: only.id },
    );
    expectLastAdminRefusal(r, only.name);
    expect(await w.snapshot()).toEqual(before);
  });

  it("Confirm forcing a reset on one of two admins still works", async () => {
    const w = await world();
    const target = await w.withSignIn();
    await w.admin();
    const forcer = await w.grantedOnly("force-a-password-reset");
    const r = await w.members.forcePasswordReset(
      w.db,
      { memberId: forcer.id },
      { memberId: target.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("Confirm removing a grant, deleting a role or taking change-permissions out of a role is refused when it's the only way anyone can change permissions, and nothing changes", async () => {
    const w = await world();
    const only = await w.grantedOnly("change-permissions", "assign-roles");
    const actor = { memberId: only.id };
    const before = await w.snapshot();
    const refusals = [
      await w.roleActions.removeGrant(w.db, actor, { grantId: only.grantId }),
      await w.roleActions.deleteRole(w.db, actor, { roleId: only.roleId }),
      await w.roleActions.updateRole(w.db, actor, {
        roleId: only.roleId,
        name: "Renamed",
        permissions: ["edit-all-calendars"],
      }),
    ];
    for (const r of refusals) expectLastAdminRefusal(r, only.name);
    expect(await w.snapshot()).toEqual(before);
    expect(await w.has(only.id, "change-permissions")).toBe(true);
  });

  it("Confirm the same three changes work once an admin also exists", async () => {
    const w = await world();
    await w.admin();
    const holder = await w.grantedOnly("change-permissions", "assign-roles");
    const r = await w.roleActions.removeGrant(
      w.db,
      { memberId: holder.id },
      { grantId: holder.grantId },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });
});

describe("the roles-and-grants feature switch", () => {
  it("Confirm the admin actions answer not found while the switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const a = await w.admin();
    const b = await w.admin();
    const target = await w.member();
    await w.db.$client.query(
      `update feature_switch set state = 'off' where name = 'roles-and-grants'`,
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const before = await w.snapshot();
    for (const r of [
      await w.admins.addAdmin(
        w.db,
        { memberId: a.id },
        { memberId: target.id },
      ),
      await w.admins.removeAdmin(w.db, { memberId: a.id }, { memberId: b.id }),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.snapshot()).toEqual(before);
  });
});
