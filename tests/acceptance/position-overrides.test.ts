/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for overrides on a single position, server side. Vitest +
// PGlite. The position's page is in position-overrides.spec.ts (Playwright).
//
// The interface these tests build to. Actions are called as
// action(db, { memberId }, input), need "change-permissions", sit behind the
// "roles-and-grants" feature switch (off: "not-found") and refuse bad input as
// { ok: false, error: "invalid-input" } with nothing saved.
//
//   server/actions/groups.ts
//     addPositionOverride    { positionId, permission, effect }  data { id }
//         effect is "add" (holders get the permission on top of their roles)
//         or "take-away" (holders lose it even if a role gives it). A
//         permission not in server/permissions/list.ts is refused. One
//         override per position and permission: setting the other effect for
//         the same permission replaces it. One audit entry, action starting
//         "groups.", recordId the position's id.
//     removePositionOverride { overrideId }
//         Deletes it. One audit entry. An unknown id is "not-found".
//
//   server/groups.ts
//     listPositionOverrides(db, positionId) -> { id, permission, effect,
//       setBy: { id, name } | null, setAt: Date }[], oldest first.
//
//   The permission check (server/permissions/check.ts) applies overrides to
//   the holders of that position this term: "take-away" beats every role and
//   grant that reaches the position; "add" gives the permission. Other
//   positions, even in the same group, are unaffected.
//
//   Last-admin protection: an override that would leave nobody who can change
//   permissions is refused inside its transaction as { ok: false, error:
//   "invalid-input" } whose message holds both lines of the one refusal copy
//   ("The app can't do this. {Name} is the only person who can change
//   permissions." and "Make someone else an admin first."), and nothing
//   changes: no override, no audit entry. whoCanChangePermissions
//   (server/permissions/last-admin.ts) takes overrides into account.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> };

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  // The e2e run sets APP_SWITCHES=on, which overrides the switch table.
  delete process.env.APP_SWITCHES;
});

const open: Opened[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

const LINE_1 = (name: string) =>
  `The app can't do this. ${name} is the only person who can change permissions.`;
const LINE_2 = "Make someone else an admin first.";

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );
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
  await insert(s.featureSwitches, {
    name: "roles-and-grants",
    state: "everyone",
  });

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
  const role = async (name: string, permissions: string[]) => {
    const r = await insert(s.roles, { name: `${name} ${++n}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: r.id, permission });
    }
    return r;
  };
  const group = async () => insert(s.groups, { name: `Committee ${++n}` });
  const position = async (groupId: string) =>
    insert(s.positions, { groupId, name: `Chair ${++n}` });
  const hold = async (positionId: string) => {
    const m = await member();
    await insert(s.positionHolders, {
      positionId,
      memberId: m.id,
      termId: spring.id,
    });
    return m;
  };
  const grantTo = (roleId: string, holder: Record<string, string>) =>
    insert(s.grants, { roleId, termId: spring.id, ...holder });

  const groupActions = await load("@root/server/actions/groups.ts");
  const read = await load("@root/server/groups.ts");
  const check = await load("@root/server/permissions/check.ts");
  const has = async (memberId: string, permission: string) =>
    check.can(await check.loadAccess(db, memberId), permission) as boolean;
  const auditCount = async () => (await db.select().from(s.auditLog)).length;

  const me = await admin();
  const actor = { memberId: me.id };
  const override = async (
    positionId: string,
    permission: string,
    effect: "add" | "take-away",
  ) => {
    const r = await groupActions.addPositionOverride(db, actor, {
      positionId,
      permission,
      effect,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };

  return {
    ...t,
    s,
    insert,
    spring,
    member,
    admin,
    role,
    group,
    position,
    hold,
    grantTo,
    groupActions,
    read,
    check,
    has,
    auditCount,
    me,
    actor,
    override,
  };
}

describe("taking a permission away from one position", () => {
  it("Confirm an override taking Edit all calendars from one position stops its holders creating events while another position in the group, given it by the group's role, still can", async () => {
    const w = await world();
    const g = await w.group();
    const chair = await w.position(g.id);
    const other = await w.position(g.id);
    const chairHolder = await w.hold(chair.id);
    const otherHolder = await w.hold(other.id);
    const organiser = await w.role("Organiser", ["edit-all-calendars"]);
    await w.grantTo(organiser.id, { groupId: g.id });
    expect(await w.has(chairHolder.id, "edit-all-calendars")).toBe(true);
    expect(await w.has(otherHolder.id, "edit-all-calendars")).toBe(true);

    const before = await w.auditCount();
    await w.override(chair.id, "edit-all-calendars", "take-away");

    expect(await w.has(chairHolder.id, "edit-all-calendars")).toBe(false);
    expect(await w.has(otherHolder.id, "edit-all-calendars")).toBe(true);
    expect(await w.auditCount()).toBe(before + 1);
  });

  it("Confirm removing the override gives the position's holders the permission back", async () => {
    const w = await world();
    const g = await w.group();
    const chair = await w.position(g.id);
    const holder = await w.hold(chair.id);
    const organiser = await w.role("Organiser", ["edit-all-calendars"]);
    await w.grantTo(organiser.id, { positionId: chair.id });
    const id = await w.override(chair.id, "edit-all-calendars", "take-away");
    expect(await w.has(holder.id, "edit-all-calendars")).toBe(false);

    const r = await w.groupActions.removePositionOverride(w.db, w.actor, {
      overrideId: id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.has(holder.id, "edit-all-calendars")).toBe(true);
    expect(await w.read.listPositionOverrides(w.db, chair.id)).toHaveLength(0);
  });
});

describe("giving one position an extra permission", () => {
  it("Confirm an override adding a permission gives it to the position's holders and no one else, including other positions in the group", async () => {
    const w = await world();
    const g = await w.group();
    const chair = await w.position(g.id);
    const other = await w.position(g.id);
    const holder = await w.hold(chair.id);
    const otherHolder = await w.hold(other.id);
    expect(await w.has(holder.id, "edit-all-calendars")).toBe(false);

    await w.override(chair.id, "edit-all-calendars", "add");

    expect(await w.has(holder.id, "edit-all-calendars")).toBe(true);
    expect(await w.has(otherHolder.id, "edit-all-calendars")).toBe(false);
  });
});

describe("listing a position's overrides", () => {
  it("Confirm a position's overrides are listed with the permission, whether it adds or takes away, who set it and when", async () => {
    const w = await world();
    const g = await w.group();
    const chair = await w.position(g.id);
    await w.override(chair.id, "edit-all-calendars", "add");
    await w.override(chair.id, "manage-the-ledger", "take-away");

    const rows = await w.read.listPositionOverrides(w.db, chair.id);
    expect(rows).toHaveLength(2);
    const byPermission = (name: string) =>
      rows.find((r: any) => r.permission === name);
    expect(byPermission("edit-all-calendars")).toMatchObject({
      permission: "edit-all-calendars",
      effect: "add",
      setBy: { id: w.me.id, name: w.me.name },
    });
    expect(byPermission("manage-the-ledger")).toMatchObject({
      permission: "manage-the-ledger",
      effect: "take-away",
    });
    expect(
      new Date(byPermission("edit-all-calendars").setAt).getTime(),
    ).toBeCloseTo(new Date("2027-02-10T20:00:00Z").getTime(), -4);
    expect(
      await w.read.listPositionOverrides(w.db, (await w.position(g.id)).id),
    ).toHaveLength(0);
  });

  it("Confirm an override for a permission that isn't in HQ's list, or by someone without Change permissions, or while the feature is off, is refused and nothing is saved", async () => {
    const w = await world();
    const g = await w.group();
    const chair = await w.position(g.id);
    const before = await w.auditCount();

    const bad = await w.groupActions.addPositionOverride(w.db, w.actor, {
      positionId: chair.id,
      permission: "fly-the-moon",
      effect: "add",
    });
    expect(bad).toMatchObject({ ok: false, error: "invalid-input" });

    const nobody = await w.member();
    const denied = await w.groupActions.addPositionOverride(
      w.db,
      { memberId: nobody.id },
      { positionId: chair.id, permission: "edit-all-calendars", effect: "add" },
    );
    expect(denied.ok).toBe(false);

    await w.db.$client.query(
      `update feature_switch set state = 'off' where name = 'roles-and-grants'`,
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const off = await w.groupActions.addPositionOverride(w.db, w.actor, {
      positionId: chair.id,
      permission: "edit-all-calendars",
      effect: "add",
    });
    expect(off).toMatchObject({ ok: false, error: "not-found" });

    expect(await w.read.listPositionOverrides(w.db, chair.id)).toHaveLength(0);
    expect(await w.auditCount()).toBe(before);
  });
});

describe("last-admin protection", () => {
  it("Confirm an override taking Change permissions from the only person who has it is refused with the last-admin message and nothing is saved", async () => {
    const w = await world();
    // Nobody is an admin: the one person who can change permissions has it
    // only through the role their position carries.
    await w.db.$client.query(`delete from admins`);
    const g = await w.group();
    const chair = await w.position(g.id);
    const holder = await w.hold(chair.id);
    const keys = await w.role("Keys", ["change-permissions"]);
    await w.grantTo(keys.id, { positionId: chair.id });
    expect(await w.has(holder.id, "change-permissions")).toBe(true);
    const before = await w.auditCount();

    const r = await w.groupActions.addPositionOverride(
      w.db,
      { memberId: holder.id },
      {
        positionId: chair.id,
        permission: "change-permissions",
        effect: "take-away",
      },
    );

    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    const text = JSON.stringify(r.fieldErrors);
    expect(text).toContain(LINE_1(holder.name));
    expect(text).toContain(LINE_2);
    expect(await w.read.listPositionOverrides(w.db, chair.id)).toHaveLength(0);
    expect(await w.has(holder.id, "change-permissions")).toBe(true);
    expect(await w.auditCount()).toBe(before);
  });

  it("Confirm the same override is allowed when an admin can still change permissions", async () => {
    const w = await world();
    const g = await w.group();
    const chair = await w.position(g.id);
    const holder = await w.hold(chair.id);
    const keys = await w.role("Keys", ["change-permissions"]);
    await w.grantTo(keys.id, { positionId: chair.id });

    await w.override(chair.id, "change-permissions", "take-away");
    expect(await w.has(holder.id, "change-permissions")).toBe(false);
  });

  it("Confirm removing an override that took Change permissions away is never refused as a last-admin loss", async () => {
    const w = await world();
    await w.db.$client.query(`delete from admins`);
    const g = await w.group();
    const chair = await w.position(g.id);
    const holder = await w.hold(chair.id);
    const other = await w.position(g.id);
    const otherHolder = await w.hold(other.id);
    const keys = await w.role("Keys", ["change-permissions"]);
    await w.grantTo(keys.id, { groupId: g.id });
    // Two people can change permissions now; taking it from one is fine.
    const added = await w.groupActions.addPositionOverride(
      w.db,
      { memberId: otherHolder.id },
      {
        positionId: chair.id,
        permission: "change-permissions",
        effect: "take-away",
      },
    );
    expect(added.ok, JSON.stringify(added)).toBe(true);
    const id = added.data.id as string;
    expect(await w.has(holder.id, "change-permissions")).toBe(false);
    expect(await w.has(otherHolder.id, "change-permissions")).toBe(true);
    // The actor for these calls is otherHolder, the only one left: giving the
    // permission back is never a refusal.
    const r = await w.groupActions.removePositionOverride(
      w.db,
      { memberId: otherHolder.id },
      { overrideId: id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.has(holder.id, "change-permissions")).toBe(true);
  });

  it("Confirm adding the only person who can change permissions to a position whose override takes it away is refused with the last-admin message and nothing changes", async () => {
    const w = await world();
    await w.db.$client.query(`delete from admins`);
    await w.insert(w.s.featureSwitches, {
      name: "groups-and-positions",
      state: "everyone",
    });
    const person = await w.member();
    const role = await w.role("Keys", [
      "change-permissions",
      "manage-groups-and-positions",
    ]);
    await w.grantTo(role.id, { memberId: person.id });
    const g = await w.group();
    const x = await w.position(g.id);
    await w.insert(w.s.positionOverrides, {
      positionId: x.id,
      permission: "change-permissions",
      effect: "take-away",
      setByMemberId: person.id,
    });
    expect(await w.has(person.id, "change-permissions")).toBe(true);
    const holdersBefore = (await w.db.select().from(w.s.positionHolders))
      .length;
    const before = await w.auditCount();

    const r = await w.groupActions.addHolders(
      w.db,
      { memberId: person.id },
      { positionId: x.id, termId: w.spring.id, memberIds: [person.id] },
    );

    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    const text = JSON.stringify(r.fieldErrors);
    expect(text).toContain(LINE_1(person.name));
    expect(text).toContain(LINE_2);
    expect((await w.db.select().from(w.s.positionHolders)).length).toBe(
      holdersBefore,
    );
    expect(await w.auditCount()).toBe(before);
    expect(await w.has(person.id, "change-permissions")).toBe(true);
  });
});
