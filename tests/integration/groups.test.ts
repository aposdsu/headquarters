import { afterEach, beforeEach, expect, it } from "vitest";
import {
  addHolders,
  createGroup,
  createPosition,
  deleteGroup,
  removeHolder,
  renamePosition,
} from "@/server/actions/groups.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  featureSwitches,
  endedPositionHoldings,
  grants,
  members,
  positionHolders,
  positionOverrides,
  rolePermissions,
  roles,
  terms,
  TESTERS_GROUP_ID,
} from "@/server/db/schema.ts";
import { listGroups } from "@/server/groups.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// The groups actions the acceptance tests don't reach: deleting a group,
// adding and removing one holder, and renaming a position.

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let termId: string;
beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  pinClock(new Date("2027-02-01T20:00:00Z"));
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "groups-and-positions", state: "everyone" });
  const [me] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: me.id });
  actor = { memberId: me.id };
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
    })
    .returning();
  termId = term.id;
});
afterEach(() => {
  unpinClock();
  return t.close();
});

async function groupWithPosition(isExecutiveBoard = false) {
  const g = await createGroup(t.db, actor, {
    name: "Service",
    isExecutiveBoard,
  });
  if (!g.ok) throw new Error(JSON.stringify(g));
  const p = await createPosition(t.db, actor, {
    groupId: g.data.id,
    name: "Chair",
  });
  if (!p.ok) throw new Error(JSON.stringify(p));
  return { groupId: g.data.id, positionId: p.data.id };
}

it("deletes a group and its positions and grants, keeping who held them, and frees its name", async () => {
  const { groupId, positionId } = await groupWithPosition();
  await addHolders(t.db, actor, {
    positionId,
    termId,
    memberIds: [actor.memberId],
  });
  const [role] = await t.db
    .insert(roles)
    .values({ name: "Chairs" })
    .returning();
  await t.db.insert(grants).values([
    { roleId: role.id, termId, groupId },
    { roleId: role.id, termId, positionId },
  ]);

  expect((await deleteGroup(t.db, actor, { groupId })).ok).toBe(true);
  expect((await listGroups(t.db, termId)).map((g) => g.id)).toEqual([
    TESTERS_GROUP_ID,
  ]);
  expect(await t.db.select().from(grants)).toEqual([]);
  expect(await t.db.select().from(positionHolders)).toEqual([]);
  expect(await t.db.select().from(endedPositionHoldings)).toMatchObject([
    { positionId, memberId: actor.memberId, termId, positionDisabled: true },
  ]);
  expect((await createGroup(t.db, actor, { name: "Service" })).ok).toBe(true);
});

it("refuses to delete the executive board or the Testers group", async () => {
  const { groupId } = await groupWithPosition(true);
  for (const id of [groupId, TESTERS_GROUP_ID]) {
    const r = await deleteGroup(t.db, actor, { groupId: id });
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
  }
  expect(await listGroups(t.db, termId)).toHaveLength(2);
});

it("adds holders without dropping the others, and removes one", async () => {
  const { positionId } = await groupWithPosition();
  const [other] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Lee" })
    .returning();
  await addHolders(t.db, actor, {
    positionId,
    termId,
    memberIds: [actor.memberId],
  });
  await addHolders(t.db, actor, {
    positionId,
    termId,
    memberIds: [other.id, actor.memberId],
  });
  const holders = async () =>
    (await listGroups(t.db, termId))
      .flatMap((g) => g.positions)[0]
      .holderIds.sort();
  expect(await holders()).toEqual([actor.memberId, other.id].sort());

  const r = await removeHolder(t.db, actor, {
    positionId,
    termId,
    memberId: other.id,
  });
  expect(r.ok).toBe(true);
  expect(await holders()).toEqual([actor.memberId]);
});

it("takes a permission away from a position's holders whatever else gives it, except from admins", async () => {
  const { positionId } = await groupWithPosition();
  const [holder] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Ortiz" })
    .returning();
  // Sam has it by name too; Riley, who's an admin, holds the position with him.
  const [role] = await t.db
    .insert(roles)
    .values({ name: "Closer" })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "close-events" });
  await t.db
    .insert(grants)
    .values({ roleId: role.id, termId, memberId: holder.id });
  await addHolders(t.db, actor, {
    positionId,
    termId,
    memberIds: [holder.id, actor.memberId],
  });
  await t.db
    .update(terms)
    .set({ startsOn: "2000-01-01", endsOn: "2100-01-01" });
  const closes = async (memberId: string) =>
    can(await loadAccess(t.db, memberId), "close-events");
  expect([await closes(holder.id), await closes(actor.memberId)]).toEqual([
    true,
    true,
  ]);

  await t.db
    .insert(positionOverrides)
    .values({ positionId, permission: "close-events", effect: "take-away" });
  expect([await closes(holder.id), await closes(actor.memberId)]).toEqual([
    false,
    true,
  ]);
});

it("refuses a position name already in the group", async () => {
  const { groupId, positionId } = await groupWithPosition();
  const second = await createPosition(t.db, actor, {
    groupId,
    name: "Secretary",
  });
  if (!second.ok) throw new Error(JSON.stringify(second));
  const r = await renamePosition(t.db, actor, {
    positionId: second.data.id,
    name: "chair",
  });
  expect(r).toMatchObject({ ok: false, error: "invalid-input" });
  expect(
    (await renamePosition(t.db, actor, { positionId, name: "Lead" })).ok,
  ).toBe(true);
});
