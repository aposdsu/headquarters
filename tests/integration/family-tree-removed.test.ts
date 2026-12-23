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
import { setBigs } from "@/server/actions/family-tree.ts";
import {
  loadMemberFamilies,
  loadTree,
  profileFamily,
} from "@/server/family-tree.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import type { Permission } from "@/server/permissions/list.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";

// Someone removed from the chapter keeps their place in the family tree, by
// name only. A deleted account keeps the place and nothing that says whose it was.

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
  return indexTree((await loadTree(t.db, viewer))!);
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
  // Every field, so nothing else about them is sent without this noticing.
  expect(tree.people.get(priya)).toEqual({
    id: priya,
    name: "Priya Test",
    firstName: "Priya",
    initials: "PT",
    pronouns: null,
    photoUrl: null,
    status: null,
    pnmClass: null,
    classStart: null,
    order: expect.any(Number),
    gone: { deleted: false, profile: false },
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
      deleted: false,
      profile: true,
    });
  }
  await t.db
    .update(featureSwitches)
    .set({ state: "off" })
    .where(eq(featureSwitches.name, "remove-members"));
  clearSwitchCache();
  expect((await treeFor("remove-members")).people.get(priya)!.gone).toEqual({
    deleted: false,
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
  const { of } = (await loadMemberFamilies(t.db, [priya, alex], alex))!;
  expect(of).toEqual({ [priya]: phoenix, [alex]: phoenix });
});

/** Marks a member's account deleted, as deleting it leaves their record. */
const deleted = (id: string) =>
  t.db
    .update(members)
    .set({
      removedAt: new Date("2027-02-01T20:00:00Z"),
      deletedAt: new Date("2027-02-01T20:00:00Z"),
      pronouns: null,
    })
    .where(eq(members.id, id));

it("sends nothing that says who a deleted account was, whoever is looking, and keeps their line and family whole", async () => {
  await t.db
    .update(members)
    .set({ firstName: "Zebulon", lastName: "Quill" })
    .where(eq(members.id, ben));
  await deleted(ben);
  for (const permissions of [[], ["delete-an-account"]] as Permission[][]) {
    const tree = await treeFor(...permissions);
    const sent = JSON.stringify(tree.data);
    expect(sent).not.toMatch(/Zebulon|Quill|ZQ/);
    expect(tree.people.get(ben)).toEqual({
      id: ben,
      name: "Former member",
      firstName: "Former member",
      initials: "",
      pronouns: null,
      photoUrl: null,
      status: null,
      pnmClass: null,
      classStart: null,
      order: expect.any(Number),
      gone: { deleted: true, profile: false },
    });
    expect(tree.pathTo(alex)).toEqual([ben, priya, alex]);
    expect(tree.familyOf(alex)?.name).toBe("Phoenix");
  }
});

it("keeps a deleted account's place among its brothers and sisters", async () => {
  // Same class, so they're in order of first name: Cara, Mia, Priya.
  const cara = await person("Cara");
  const mia = await person("Mia");
  for (const littleId of [mia, cara]) {
    await t.db.insert(familyLinks).values({ bigId: ben, littleId });
  }
  await deleted(mia);
  expect((await treeFor()).officialLittlesOf(ben)).toEqual([cara, mia, priya]);
});

it("doesn't name a deleted account on their little's profile or in a refusal", async () => {
  await deleted(ben);
  expect(await profileFamily(t.db, priya, alex)).toEqual({
    line: "Phoenix family · Former member's line",
    bigs: ["Former member"],
  });
  const editor = await person("Editor");
  const [role] = await t.db.insert(roles).values({ name: "Tree" }).returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "edit-the-family-tree" });
  await t.db
    .insert(grants)
    .values({ roleId: role.id, termId, memberId: editor });
  const refused = await setBigs(
    t.db,
    { memberId: editor },
    { memberId: ben, bigs: [{ memberId: alex, official: true }] },
  );
  expect(refused).toMatchObject({ ok: false, error: "invalid-input" });
  expect(JSON.stringify(refused)).toContain(
    "Alex Test can't be Former member's big",
  );
  expect(JSON.stringify(refused)).not.toContain("Ben");
});
