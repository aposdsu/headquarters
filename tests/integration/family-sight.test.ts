import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setWhatPnmsSee } from "@/server/actions/family-tree.ts";
import { listAuditLog } from "@/server/audit-log.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  auditLog,
  chapterSettings,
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
import { familySight, pnmSightFor } from "@/server/family-sight.ts";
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

// The family tree, profiles, Members and the audit log follow who may see
// families and who may see lines, bigs and littles.

let t: Awaited<ReturnType<typeof createTestDb>>;
let saved: string | undefined;
let term: string;
let nextTerm: string;
let pnm: string;
let active: string;
let ben: string;
let alex: string;
let phoenix: string;

const NOTHING = { families: false, lines: false };
const EVERYTHING = { families: true, lines: true };

async function addTerm(name: string, startsOn: string, endsOn: string) {
  const [row] = await t.db
    .insert(terms)
    .values({ name, startsOn, endsOn, isCurrent: name === "Spring 2027" })
    .returning();
  return row!.id;
}

async function addType(name: string) {
  const [row] = await t.db.insert(accountTypes).values({ name }).returning();
  return row!.id;
}

async function person(
  typeId: string | null,
  { termId = term, can = [] as Permission[] } = {},
) {
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Test" })
    .returning();
  if (typeId) {
    await t.db
      .insert(memberAccountTypes)
      .values({ memberId: m!.id, termId, accountTypeId: typeId });
  }
  for (const permission of can) {
    const [role] = await t.db
      .insert(roles)
      .values({ name: `${permission} ${m!.id}` })
      .returning();
    await t.db.insert(rolePermissions).values({ roleId: role!.id, permission });
    await t.db
      .insert(grants)
      .values({ roleId: role!.id, termId: term, memberId: m!.id });
  }
  return m!.id;
}

const treeFor = async (id: string) =>
  loadTree(t.db, await profileViewer(t.db, await loadAccess(t.db, id)));

const show = async (what: "families" | "lines", shown = true) =>
  setWhatPnmsSee(
    t.db,
    { memberId: await person(active, { can: ["manage-families"] }) },
    { what, shown },
  );

const sightForOfficer = async () =>
  pnmSightFor(
    t.db,
    await loadAccess(t.db, await person(active, { can: ["manage-families"] })),
  );

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  for (const name of ["family-tree", "audit-log"]) {
    await t.db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  clearSwitchCache();
  term = await addTerm("Spring 2027", "2027-01-19", "2027-05-14");
  nextTerm = await addTerm("Fall 2027", "2027-08-24", "2027-12-17");
  pnm = await addType("Potential New Member");
  active = await addType("Active");
  [ben, alex] = [await person(active), await person(pnm)];
  await t.db.insert(familyLinks).values({ bigId: ben, littleId: alex });
  const [family] = await t.db
    .insert(families)
    .values({ name: "Phoenix" })
    .returning();
  phoenix = family!.id;
  await t.db.insert(lineFamilies).values({ rootId: ben, familyId: phoenix });
});

afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

it("starts with families, lines, bigs and littles hidden from PNMs, on their own profile too, and shown to everyone else", async () => {
  expect(await treeFor(alex)).toBeNull();
  expect(await profileFamily(t.db, alex, alex)).toBeNull();
  expect(await loadMemberFamilies(t.db, [alex, ben], alex)).toBeNull();

  expect((await treeFor(ben))!.families).toEqual([
    { id: phoenix, name: "Phoenix" },
  ]);
  expect(await profileFamily(t.db, alex, ben)).toEqual({
    line: "Phoenix family · Pat Test's line",
    bigs: ["Pat Test"],
  });
  expect((await loadMemberFamilies(t.db, [alex], ben))!.of).toEqual({
    [alex]: phoenix,
  });
});

it("shows PNMs family names without lines once only families are on", async () => {
  expect(await show("families")).toMatchObject({ ok: true });
  expect(await treeFor(alex)).toBeNull();
  expect(await profileFamily(t.db, alex, alex)).toEqual({
    line: "Phoenix family",
    bigs: null,
  });
  expect((await loadMemberFamilies(t.db, [alex], alex))!.of).toEqual({
    [alex]: phoenix,
  });
});

it("shows PNMs lines with no family in anything they're sent once only lines are on", async () => {
  await show("lines");
  const tree = (await treeFor(alex))!;
  expect(tree.links).toHaveLength(1);
  expect(tree).toMatchObject({
    families: [],
    lineFamilies: {},
    linesOnly: true,
  });
  expect(JSON.stringify(tree)).not.toContain(phoenix);
  expect(await profileFamily(t.db, alex, alex)).toEqual({
    line: "Pat Test's line",
    bigs: ["Pat Test"],
  });
  expect(await loadMemberFamilies(t.db, [alex], alex)).toBeNull();
});

it("hides them from PNMs again when they're turned off", async () => {
  await show("families");
  await show("lines");
  expect(await familySight(t.db, alex)).toEqual(EVERYTHING);
  await show("families", false);
  await show("lines", false);
  expect(await familySight(t.db, alex)).toEqual(NOTHING);
});

it("shows everything to a PNM who runs the family tree", async () => {
  for (const permission of [
    "manage-families",
    "edit-the-family-tree",
  ] as const) {
    const id = await person(pnm, { can: [permission] });
    expect(await familySight(t.db, id), permission).toEqual(EVERYTHING);
  }
});

it("counts someone as a PNM by their status this term, by the current term in a break, and by their nearest status when this term has none", async () => {
  // Active for next term only: still a PNM until it starts.
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: alex, termId: nextTerm, accountTypeId: active });
  expect(await familySight(t.db, alex)).toEqual(NOTHING);
  // Invited for a term that hasn't started.
  const early = await person(pnm, { termId: nextTerm });
  expect(await familySight(t.db, early)).toEqual(NOTHING);

  // The break after the term, which is still the current one.
  pinClock(new Date("2027-06-10T20:00:00Z"));
  expect(await familySight(t.db, alex)).toEqual(NOTHING);
  // Next term has started, and alex is an Active in it.
  pinClock(new Date("2027-09-10T20:00:00Z"));
  expect(await familySight(t.db, alex)).toEqual(EVERYTHING);
  // Nobody has set this one's status for the new term yet.
  const left = await person(pnm);
  expect(await familySight(t.db, left)).toEqual(NOTHING);
});

it("knows PNMs by the status's name or plural name, in any case, and by nothing else", async () => {
  const rename = (name: string, pluralName = "") =>
    t.db
      .update(accountTypes)
      .set({ name, pluralName })
      .where(eq(accountTypes.id, pnm));
  for (const [name, plural] of [
    ["pnm"],
    ["potential new members"],
    ["New", "PNMs"],
  ] as const) {
    await rename(name, plural);
    expect(await familySight(t.db, alex), name).toEqual(NOTHING);
    expect((await sightForOfficer())!.statuses, name).toEqual([name]);
  }
  // A place an older version gave it in an order counts for nothing.
  await rename("Pledge", "Pledges");
  for (const [id, graduationPlace] of [
    [pnm, 1],
    [active, 2],
  ] as const) {
    await t.db
      .update(accountTypes)
      .set({ graduationPlace })
      .where(eq(accountTypes.id, id));
  }
  expect(await familySight(t.db, alex)).toEqual(EVERYTHING);
  expect((await sightForOfficer())!.statuses).toEqual([]);
});

it("names the status the choices apply to, or none when it can't tell, for someone who may change them", async () => {
  expect(await sightForOfficer()).toEqual({
    ...NOTHING,
    statuses: ["Potential New Member"],
  });
  await t.db
    .update(accountTypes)
    .set({ name: "Pledge" })
    .where(eq(accountTypes.id, pnm));
  expect((await sightForOfficer())!.statuses).toEqual([]);
  expect(await pnmSightFor(t.db, await loadAccess(t.db, ben))).toBeNull();
});

it("refuses the setting without Manage families, and records each change once", async () => {
  const other = await person(active, { can: ["edit-the-family-tree"] });
  expect(
    await setWhatPnmsSee(
      t.db,
      { memberId: other },
      { what: "lines", shown: true },
    ),
  ).toMatchObject({ ok: false, error: "forbidden" });
  expect(await t.db.select().from(chapterSettings)).toEqual([]);

  await show("lines");
  await show("lines");
  await show("families");
  await show("families", false);
  const log = await t.db.select().from(auditLog).orderBy(auditLog.at);
  expect(log.map((e) => e.summary).sort()).toEqual([
    "Hid families from PNMs",
    "Showed families to PNMs",
    "Showed lines, bigs and littles to PNMs",
  ]);
});

it("keeps changes to families, bigs and this setting out of the audit log for a PNM who can read it", async () => {
  await show("lines");
  await show("lines", false);
  for (const action of [
    "families.create",
    "family-tree.set-bigs",
    "groups.rename",
  ]) {
    await t.db.insert(auditLog).values({
      actorMemberId: ben,
      actorKind: "member",
      action,
      summary: action,
      recordType: "x",
      recordId: "x",
      recordName: "x",
    });
  }
  const read = async (typeId: string) => {
    const id = await person(typeId, { can: ["see-the-audit-log"] });
    const r = await listAuditLog(t.db, { memberId: id }, {});
    if (!r.ok) throw new Error(r.error);
    return {
      total: r.data.total,
      summaries: r.data.entries.map((e) => e.summary),
    };
  };
  expect(await read(pnm)).toEqual({ total: 1, summaries: ["Groups.rename"] });
  expect((await read(active)).total).toBe(5);
});
