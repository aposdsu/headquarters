import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  deleteAccount,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import { eq } from "drizzle-orm";
import {
  admins,
  featureSwitches,
  grants,
  groupEmails,
  groupEmailSkipped,
  members,
  outbox,
  rolePermissions,
  roles,
  storedFiles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { countRemoved, listRemoved } from "@/server/members/removal.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import {
  DELETE_OBJECT_KIND,
  deleteStoredObject,
} from "@/server/storage/files.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";

// Deleting an account: the name everyone saw stays while the full names
// behind it go, the deleted member keeps no admin role or roles of their own
// this term, past terms' roles stay, the Removed tab leaves it out, and
// nobody restores it. The photo's objects go only once the deletion commits.

let t: Awaited<ReturnType<typeof createTestDb>>;
let saved: string | undefined;
let ids: {
  officer: string;
  jordan: string;
  other: string;
  fall: string;
  spring: string;
};
let r2: ReturnType<typeof createFakeR2>;

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  r2 = createFakeR2({ now });
  setStorage(r2.storage);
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
  await db.insert(rolePermissions).values([
    { roleId: role.id, permission: "delete-an-account" },
    { roleId: role.id, permission: "remove-members" },
  ]);
  await db.insert(grants).values([
    { roleId: role.id, termId: spring.id, memberId: officer.id },
    { roleId: role.id, termId: spring.id, memberId: jordan.id },
    { roleId: role.id, termId: fall.id, memberId: jordan.id },
  ]);
  // Two admins: deleting one takes another, and leaves someone who can change
  // permissions.
  await db
    .insert(admins)
    .values([{ memberId: jordan.id }, { memberId: officer.id }]);
  ids = {
    officer: officer.id,
    jordan: jordan.id,
    other: other.id,
    fall: fall.id,
    spring: spring.id,
  };
});

afterEach(async () => {
  resetStorage();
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

it("forgets which group emails skipped them, and keeps the emails' counts", async () => {
  const id = randomUUID();
  await t.db.insert(groupEmails).values({
    id,
    subject: "Meeting moved",
    body: "<p>Hi</p>",
    recipientCount: 5,
    skippedBounced: 1,
    skippedNoEmail: 1,
  });
  await t.db.insert(groupEmailSkipped).values([
    { groupEmailId: id, memberId: ids.jordan, reason: "no-email" },
    { groupEmailId: id, memberId: ids.other, reason: "bounces" },
  ]);
  await deleteAccount(t.db, officer(), { memberId: ids.jordan });
  const left = await t.db.select().from(groupEmailSkipped);
  expect(left.map((r) => r.memberId)).toEqual([ids.other]);
  const [email] = await t.db.select().from(groupEmails);
  expect(email).toMatchObject({ skippedBounced: 1, skippedNoEmail: 1 });
});

it("leaves a deleted account out of the Removed tab and its count", async () => {
  await removeMember(t.db, officer(), { memberId: ids.other });
  await deleteAccount(t.db, officer(), { memberId: ids.jordan });
  expect((await listRemoved(t.db)).map((r) => r.id)).toEqual([ids.other]);
  expect(await countRemoved(t.db)).toBe(1);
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

/** Gives Jordan a profile photo: two stored files, each with its object. */
async function photo() {
  for (const size of [512, 128]) {
    const key = `profile-photo/${ids.jordan}-${size}`;
    r2.put(key, "jpeg");
    await t.db.insert(storedFiles).values({
      key,
      bucket: r2.storage.bucket,
      kind: "profile-photo",
      size: 4,
      contentType: "image/jpeg",
      uploadedBy: ids.jordan,
      belongsToType: `member-photo-${size}`,
      belongsToId: ids.jordan,
      confirmedAt: new Date("2027-02-01T00:00:00Z"),
    });
  }
  return r2.keys();
}

it("deletes the photo's objects only once the deletion has committed", async () => {
  const keys = await photo();
  expect(
    (await deleteAccount(t.db, officer(), { memberId: ids.jordan })).ok,
  ).toBe(true);
  const files = await t.db.select().from(storedFiles);
  expect(files.every((f) => f.deletedAt)).toBe(true);
  // Still in R2 until the queued work runs.
  expect(r2.keys()).toEqual(keys);
  const queued = await t.db.select().from(outbox);
  expect(queued.map((q) => q.kind)).toEqual([
    DELETE_OBJECT_KIND,
    DELETE_OBJECT_KIND,
  ]);

  await processOutbox(t.db, { [DELETE_OBJECT_KIND]: deleteStoredObject });
  expect(r2.keys()).toEqual([]);
});

it("leaves the photo and its objects alone when the only admin's deletion is refused", async () => {
  await t.db.delete(admins).where(eq(admins.memberId, ids.officer));
  const keys = await photo();
  expect(
    await deleteAccount(t.db, officer(), { memberId: ids.jordan }),
  ).toMatchObject({ ok: false, error: "invalid-input" });
  const files = await t.db.select().from(storedFiles);
  expect(files.every((f) => f.deletedAt === null)).toBe(true);
  expect(r2.keys()).toEqual(keys);
  expect(await t.db.select().from(outbox)).toEqual([]);
});
