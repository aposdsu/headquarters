import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { removeMember, restoreMember } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  auditLog,
  featureSwitches,
  grants,
  groups,
  invitations,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  listInvitations,
  newInvitationToken,
  readInvitationLink,
} from "@/server/invitations.ts";
import { loadRoster } from "@/server/members/roster.ts";
import {
  countMembers,
  countRemoved,
  listRemoved,
  lostStatuses,
} from "@/server/members/removal.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { search } from "@/server/search.ts";
import { createTestDb } from "../support/db.ts";

// Removing a member: what the confirmation lists, who the roster and search
// still show, the Removed tab's list, and repeats that change nothing.

let t: Awaited<ReturnType<typeof createTestDb>>;
let saved: string | undefined;
let ids: {
  officer: string;
  jordan: string;
  past: string;
  spring: string;
  fall: string;
};

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const db = t.db;
  for (const name of ["remove-members", "roster"]) {
    await db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  const [past, spring, fall] = await db
    .insert(terms)
    .values([
      { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-11" },
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
      { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-10" },
    ])
    .returning();
  const [officer, jordan] = await db
    .insert(members)
    .values([
      { firstName: "Diego", lastName: "Flores" },
      { firstName: "Jordan", lastName: "Lee" },
    ])
    .returning();
  const [role] = await db.insert(roles).values({ name: "Remover" }).returning();
  await db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "remove-members" });
  await db
    .insert(grants)
    .values({ roleId: role.id, termId: spring.id, memberId: officer.id });
  const [group] = await db
    .insert(groups)
    .values({ name: "Service" })
    .returning();
  const [historian, treasurer, gone] = await db
    .insert(positions)
    .values([
      { groupId: group.id, name: "Historian" },
      { groupId: group.id, name: "Treasurer" },
      { groupId: group.id, name: "Old post", deletedAt: new Date() },
    ])
    .returning();
  await db.insert(positionHolders).values([
    { positionId: historian.id, memberId: jordan.id, termId: past.id },
    { positionId: treasurer.id, memberId: jordan.id, termId: fall.id },
    { positionId: historian.id, memberId: jordan.id, termId: spring.id },
    { positionId: gone.id, memberId: jordan.id, termId: spring.id },
  ]);
  ids = {
    officer: officer.id,
    jordan: jordan.id,
    past: past.id,
    spring: spring.id,
    fall: fall.id,
  };
});

afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

const officer = () => ({ memberId: ids.officer });
const viewer = () => ({
  memberId: ids.officer,
  isAdmin: false,
  onExecutiveBoard: false,
  managesRoster: true,
  isOfficer: false,
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
});

it("ends the positions in terms that haven't ended and keeps past ones", async () => {
  expect(
    (await removeMember(t.db, officer(), { memberId: ids.jordan })).ok,
  ).toBe(true);
  const held = await t.db.select().from(positionHolders);
  expect(held.map((h) => h.termId)).toEqual([ids.past]);
});

it("takes a removed member out of the roster and search, and puts them on the Removed list with who removed them", async () => {
  await removeMember(t.db, officer(), { memberId: ids.jordan });

  const roster = await loadRoster(t.db, viewer());
  expect(roster.members.map((m) => m.name)).toEqual(["Diego Flores"]);
  const found = await search(t.db, await loadAccess(t.db, ids.officer), {
    q: "Jordan",
    types: ["members"],
  });
  expect(JSON.stringify(found)).not.toContain(ids.jordan);

  const removed = await listRemoved(t.db);
  expect(removed).toMatchObject([
    { id: ids.jordan, name: "Jordan Lee", removedBy: "Diego Flores" },
  ]);
  expect(await countRemoved(t.db)).toBe(1);
  expect(await countMembers(t.db)).toBe(1);
});

it("refuses an officer removing themself", async () => {
  expect(
    await removeMember(t.db, officer(), { memberId: ids.officer }),
  ).toEqual({ ok: false, error: "forbidden" });
  expect(await countRemoved(t.db)).toBe(0);
});

it("writes no audit entry for removing someone already removed, or restoring someone who isn't", async () => {
  await removeMember(t.db, officer(), { memberId: ids.jordan });
  const before = (await t.db.select().from(auditLog)).length;

  expect(
    (await removeMember(t.db, officer(), { memberId: ids.jordan })).ok,
  ).toBe(true);
  expect(
    (await restoreMember(t.db, officer(), { memberId: ids.officer })).ok,
  ).toBe(true);

  expect(await t.db.select().from(auditLog)).toHaveLength(before);
});

it("restoring puts them back on the roster and clears who removed them", async () => {
  await removeMember(t.db, officer(), { memberId: ids.jordan });
  await restoreMember(t.db, officer(), { memberId: ids.jordan });

  expect(await listRemoved(t.db)).toEqual([]);
  const roster = await loadRoster(t.db, viewer());
  expect(roster.members.map((m) => m.name)).toContain("Jordan Lee");
});

it("stops a removed member's unaccepted invitation link working, and leaves them off the Invitations list until restored", async () => {
  const [invited] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Ortiz", email: "sam@example.test" })
    .returning();
  const { token, tokenHash } = newInvitationToken();
  await t.db.insert(invitations).values({
    memberId: invited.id,
    tokenHash,
    sentAt: new Date("2027-02-09T20:00:00Z"),
    expiresAt: new Date("2027-02-16T20:00:00Z"),
  });
  expect((await readInvitationLink(t.db, token)).state).toBe("open");

  await removeMember(t.db, officer(), { memberId: invited.id });
  expect((await readInvitationLink(t.db, token)).state).toBe("expired");
  expect(await listInvitations(t.db)).toEqual([]);

  await restoreMember(t.db, officer(), { memberId: invited.id });
  expect((await readInvitationLink(t.db, token)).state).toBe("open");
  expect((await listInvitations(t.db)).map((i) => i.memberId)).toEqual([
    invited.id,
  ]);
});

/** Jordan removed while an Associate, which has been deleted since. */
async function removedWithADeletedStatus() {
  const db = t.db;
  const [gone, active] = await db
    .insert(accountTypes)
    .values([{ name: "Associate" }, { name: "Active" }])
    .returning();
  await db.insert(memberAccountTypes).values(
    [ids.past, ids.spring, ids.fall].map((termId) => ({
      memberId: ids.jordan,
      termId,
      accountTypeId: gone.id,
    })),
  );
  await removeMember(db, officer(), { memberId: ids.jordan });
  await db
    .update(accountTypes)
    .set({ deletedAt: new Date("2027-02-09T20:00:00Z") })
    .where(eq(accountTypes.id, gone.id));
  return { gone, active };
}
const mayChangeStatuses = async () => {
  const [role] = await t.db
    .select()
    .from(roles)
    .where(eq(roles.name, "Remover"));
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "change-a-members-status" });
};

it("asks for another status when theirs was deleted while they were gone, gives it in every term that hasn't ended, and records it", async () => {
  const db = t.db;
  const { gone, active } = await removedWithADeletedStatus();
  await mayChangeStatuses();
  const actor = officer();
  const refusal = {
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      accountTypeId: ["Choose a status."],
    },
  };
  const restore = (accountTypeId?: string) =>
    restoreMember(db, actor, { memberId: ids.jordan, accountTypeId });
  expect(await restore()).toEqual(refusal);
  expect(await restore(gone.id)).toEqual(refusal);
  const [still] = await db
    .select()
    .from(members)
    .where(eq(members.id, ids.jordan));
  expect(still.removedAt).not.toBeNull();

  const r = await restore(active.id);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  const types = new Map(
    (
      await db
        .select()
        .from(memberAccountTypes)
        .where(eq(memberAccountTypes.memberId, ids.jordan))
    ).map((row) => [row.termId, row.accountTypeId]),
  );
  expect(types.get(ids.past)).toBe(gone.id);
  expect(types.get(ids.spring)).toBe(active.id);
  expect(types.get(ids.fall)).toBe(active.id);
  const entries = await db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "members.restore"));
  expect(entries.map((e) => [e.summary, e.recordId]).sort()).toEqual([
    ["Changed a member's status to Active", ids.jordan],
    ["Restored a removed member", ids.jordan],
  ]);
});

it("gives nobody a new status through someone who can't change one, and says who can", async () => {
  const { active } = await removedWithADeletedStatus();
  for (const accountTypeId of [undefined, active.id]) {
    expect(
      await restoreMember(t.db, officer(), {
        memberId: ids.jordan,
        accountTypeId,
      }),
    ).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        "": [
          "Their status, Associate, was deleted, and you can't give them another. Ask someone who can change members' statuses to restore them.",
        ],
      },
    });
  }
  const [still] = await t.db
    .select()
    .from(members)
    .where(eq(members.id, ids.jordan));
  expect(still.removedAt).not.toBeNull();
});

it("says it changed nothing for someone already restored, and keeps the status they were given", async () => {
  const { active } = await removedWithADeletedStatus();
  await mayChangeStatuses();
  const [other] = await t.db
    .insert(accountTypes)
    .values({ name: "Alumni" })
    .returning();
  const restore = (accountTypeId: string) =>
    restoreMember(t.db, officer(), { memberId: ids.jordan, accountTypeId });
  expect(await restore(active.id)).toMatchObject({
    ok: true,
    data: { changed: true },
  });
  expect(await restore(other.id)).toMatchObject({
    ok: true,
    data: { changed: false },
  });
  const now = await t.db
    .select()
    .from(memberAccountTypes)
    .where(eq(memberAccountTypes.termId, ids.spring));
  expect(now.map((n) => n.accountTypeId)).toEqual([active.id]);
});

it("restores someone whose status is still there without asking, and keeps it", async () => {
  const db = t.db;
  const [active, other] = await db
    .insert(accountTypes)
    .values([{ name: "Active" }, { name: "Associate" }])
    .returning();
  await db.insert(memberAccountTypes).values({
    memberId: ids.jordan,
    termId: ids.spring,
    accountTypeId: active.id,
  });
  const actor = { memberId: ids.officer };
  await removeMember(db, actor, { memberId: ids.jordan });
  const r = await restoreMember(db, actor, {
    memberId: ids.jordan,
    accountTypeId: other.id,
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  const [row] = await db.select().from(memberAccountTypes);
  expect(row.accountTypeId).toBe(active.id);
});

it("knows beforehand whose status was deleted, and offers another only to someone who can give one", async () => {
  const { active } = await removedWithADeletedStatus();
  const lost = async () =>
    lostStatuses(t.db, await loadAccess(t.db, ids.officer));
  expect([...(await lost())]).toEqual([
    [ids.jordan, { name: "Associate", choices: null }],
  ]);
  await mayChangeStatuses();
  expect((await lost()).get(ids.jordan)?.choices).toEqual([
    { id: active.id, name: "Active" },
  ]);
  // A term that's over keeps the old status, so it isn't missing.
  pinClock(new Date("2028-02-10T20:00:00Z"));
  expect((await lost()).size).toBe(0);
});
