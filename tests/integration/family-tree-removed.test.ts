import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { indexTree } from "@/lib/family-tree.ts";
import {
  accountTypes,
  families,
  familyLinks,
  featureSwitches,
  grants,
  lineFamilies,
  memberAccountTypes,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { loadMemberFamilies, loadTree } from "@/server/family-tree.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import type { Permission } from "@/server/permissions/list.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";

// Someone removed from the chapter, or whose account was deleted, keeps their
// place in the family tree, by name only.

let t: Awaited<ReturnType<typeof createTestDb>>;
let saved: string | undefined;
let termId: string;
let typeId: string;
let phoenix: string;
let ben: string;
let priya: string;
let alex: string;

async function person(firstName: string) {
  const [m] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Test", pronouns: "they/them" })
    .returning();
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: m.id, termId, accountTypeId: typeId });
  return m.id;
}

async function treeFor(...permissions: Permission[]) {
  const id = await person("Viewer");
  if (permissions.length) {
    const [role] = await t.db
      .insert(roles)
      .values({ name: `Role ${id}` })
      .returning();
    await t.db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role.id, permission })),
      );
    await t.db.insert(grants).values({ roleId: role.id, termId, memberId: id });
  }
  const viewer = await profileViewer(t.db, await loadAccess(t.db, id));
  return indexTree(await loadTree(t.db, viewer));
}

const removed = (id: string) =>
  t.db
    .update(members)
    .set({ removedAt: new Date("2027-02-01T20:00:00Z") })
    .where(eq(members.id, id));

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  for (const name of ["family-tree", "remove-members"]) {
    await t.db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  clearSwitchCache();
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term.id;
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  typeId = type.id;
  [ben, priya, alex] = [
    await person("Ben"),
    await person("Priya"),
    await person("Alex"),
  ];
  await t.db.insert(familyLinks).values({ bigId: ben, littleId: priya });
  await t.db.insert(familyLinks).values({ bigId: priya, littleId: alex });
  const [family] = await t.db
    .insert(families)
    .values({ name: "Phoenix" })
    .returning();
  phoenix = family.id;
  await t.db.insert(lineFamilies).values({ rootId: ben, familyId: phoenix });
});

afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

it("keeps the line and its family whole when the member it starts with, or one in its middle, is removed", async () => {
  await removed(ben);
  await removed(priya);
  const tree = await treeFor();
  expect(tree.pathTo(alex)).toEqual([ben, priya, alex]);
  expect(tree.familyOf(alex)?.name).toBe("Phoenix");
  expect(tree.linesOf("none")).toEqual([]);
});

it("sends only a removed member's name and initials, and leaves them out of the counts", async () => {
  await removed(priya);
  const tree = await treeFor();
  expect(tree.people.get(priya)).toMatchObject({
    name: "Priya Test",
    initials: "PT",
    pronouns: null,
    photoUrl: null,
    status: null,
    pnmClass: null,
    gone: { profile: false },
  });
  expect(tree.people.get(ben)!.gone).toBeUndefined();
  expect(tree.count(tree.membersOf(phoenix))).toBe(2);
});

it("offers a removed member's profile only to someone who may open it", async () => {
  await removed(priya);
  for (const permission of [
    "remove-members",
    "delete-an-account",
    "manage-the-roster",
  ] as const) {
    expect((await treeFor(permission)).people.get(priya)!.gone).toEqual({
      profile: true,
    });
  }
  await t.db
    .update(featureSwitches)
    .set({ state: "off" })
    .where(eq(featureSwitches.name, "remove-members"));
  clearSwitchCache();
  expect((await treeFor("remove-members")).people.get(priya)!.gone).toEqual({
    profile: false,
  });
});

it("leaves out a removed member who is nobody's big or little", async () => {
  const sam = await person("Sam");
  await removed(sam);
  expect((await treeFor()).people.has(sam)).toBe(false);
});

it("still finds a member's family for the Members filter when a big above them is removed", async () => {
  await removed(ben);
  const { of } = await loadMemberFamilies(t.db, [priya, alex]);
  expect(of).toEqual({ [priya]: phoenix, [alex]: phoenix });
});
