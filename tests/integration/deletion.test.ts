import { afterEach, beforeEach, expect, it } from "vitest";
import { deleteAccount, restoreMember } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  featureSwitches,
  grants,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { listRemoved } from "@/server/members/removal.ts";
import { createTestDb } from "../support/db.ts";

// Deleting an account: the name everyone saw stays while the full names
// behind it go, the deleted member keeps no admin role or roles of their own
// this term, past terms' roles stay, the Removed tab says who deleted it, and
// nobody restores it.

let t: Awaited<ReturnType<typeof createTestDb>>;
let saved: string | undefined;
let ids: { officer: string; jordan: string; fall: string; spring: string };

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const db = t.db;
  for (const name of ["remove-members", "roster"]) {
    await db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  const [fall, spring] = await db
    .insert(terms)
    .values([
      { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-11" },
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
    ])
    .returning();
  const [officer, jordan, other] = await db
    .insert(members)
    .values([
      { firstName: "Diego", lastName: "Flores" },
      {
        firstName: "Jordana",
        preferredFirstName: "Jordan",
        middleName: "Ann",
        lastName: "Lee",
      },
      { firstName: "Priya", lastName: "Raman" },
    ])
    .returning();
  const [role] = await db.insert(roles).values({ name: "Board" }).returning();
  await db
    .insert(rolePermissions)
    .values([
      { roleId: role.id, permission: "delete-an-account" },
      { roleId: role.id, permission: "remove-members" },
    ]);
  await db.insert(grants).values([
    { roleId: role.id, termId: spring.id, memberId: officer.id },
    { roleId: role.id, termId: spring.id, memberId: jordan.id },
    { roleId: role.id, termId: fall.id, memberId: jordan.id },
  ]);
  // Two admins, so deleting Jordan leaves someone who can change permissions.
  await db
    .insert(admins)
    .values([{ memberId: jordan.id }, { memberId: other.id }]);
  ids = {
    officer: officer.id,
    jordan: jordan.id,
    fall: fall.id,
    spring: spring.id,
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

it("keeps the name as shown and deletes the full first and middle names", async () => {
  const r = await deleteAccount(t.db, officer(), { memberId: ids.jordan });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  const [row] = (await t.db.select().from(members)).filter(
    (m) => m.id === ids.jordan,
  );
  expect(row).toMatchObject({
    firstName: "Jordan",
    preferredFirstName: null,
    middleName: null,
    lastName: "Lee",
    deletedByMemberId: ids.officer,
  });
  expect(row!.deletedAt).toBeTruthy();
});

it("takes away the admin role and this term's roles, and keeps past terms' roles", async () => {
  await deleteAccount(t.db, officer(), { memberId: ids.jordan });
  const theirs = (await t.db.select().from(grants)).filter(
    (g) => g.memberId === ids.jordan,
  );
  expect(theirs.map((g) => g.termId)).toEqual([ids.fall]);
  const adminIds = (await t.db.select().from(admins)).map((a) => a.memberId);
  expect(adminIds).not.toContain(ids.jordan);
});

it("lists the deleted account on the Removed tab with who deleted it", async () => {
  await deleteAccount(t.db, officer(), { memberId: ids.jordan });
  const [entry] = await listRemoved(t.db);
  expect(entry).toMatchObject({
    name: "Jordan Lee",
    removedBy: "Diego Flores",
    deleted: { by: "Diego Flores" },
  });
});

it("refuses to restore a deleted account, and deleting it again changes nothing", async () => {
  await deleteAccount(t.db, officer(), { memberId: ids.jordan });
  expect(
    await restoreMember(t.db, officer(), { memberId: ids.jordan }),
  ).toMatchObject({ ok: false, error: "forbidden" });
  const again = await deleteAccount(t.db, officer(), { memberId: ids.jordan });
  expect(again).toMatchObject({ ok: true, data: { changed: false } });
});

it("refuses to delete your own account", async () => {
  expect(
    await deleteAccount(t.db, officer(), { memberId: ids.officer }),
  ).toMatchObject({ ok: false, error: "forbidden" });
});
