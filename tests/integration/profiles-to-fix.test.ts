import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  accountTypes,
  grants,
  memberAccountTypes,
  members,
  requirements,
  requirementTargets,
  requirementTerms,
  rolePermissions,
  roles,
  terms,
} from "../../server/db/schema.ts";
import {
  matchesLink,
  type LinkFilter,
} from "../../server/members/table-view.ts";
import { loadOfficerTable } from "../../server/members/table.ts";
import {
  loadProfilesToFix,
  ownMissingFieldNames,
  profilesToFixRows,
} from "../../server/missing-fields.ts";
import { loadAccess } from "../../server/permissions/check.ts";
import type { Permission } from "../../server/permissions/list.ts";
import { profileViewer } from "../../server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";
import { currentTestTerm } from "../acceptance/current-term-helpers";

// Which status is left out of "Missing fields", what the file says for it, and
// that Membership opens on the same people.

let savedSwitches: string | undefined;
let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  t = await createTestDb();
});
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  await t.close();
});

/** A chapter with Pledges and one other status, one member in each. */
async function chapter(
  second: { name: string; pluralName: string },
  ...permissions: Permission[]
) {
  const { db } = t;
  const [term] = await db.insert(terms).values(currentTestTerm()).returning();
  const termId = term!.id;
  const [pledge, other] = await db
    .insert(accountTypes)
    .values([{ name: "Pledge", pluralName: "Pledges" }, second])
    .returning();
  const [officer, ann, bea] = await db
    .insert(members)
    .values([
      { firstName: "Olive", lastName: "Reyes", email: "o@x.test", phone: "1" },
      { firstName: "Ann", lastName: "Lee", email: "a@x.test" },
      { firstName: "Bea", lastName: "Ng", email: "b@x.test" },
    ])
    .returning();
  await db.insert(memberAccountTypes).values([
    { memberId: ann!.id, termId, accountTypeId: pledge!.id },
    { memberId: bea!.id, termId, accountTypeId: other!.id },
  ]);
  const [role] = await db.insert(roles).values({ name: "Fixer" }).returning();
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId, memberId: officer!.id });
  return {
    db,
    termId,
    second: other!,
    ann: ann!.id,
    bea: bea!.id,
    access: await loadAccess(db, officer!.id),
  };
}

const VIEWS: Permission[] = ["view-reports", "edit-member-details"];
const ACTIVE = { name: "Active", pluralName: "Actives" };
const ALUMNI = { name: "Alumni", pluralName: "Alumni" };

it("Confirm Alumni are listed while its members owe a requirement this term", async () => {
  const { db, termId, second, ann, bea, access } = await chapter(
    ALUMNI,
    ...VIEWS,
  );
  const listed = async () => {
    const { missing, leftOut } = await loadProfilesToFix(db, access);
    return { ids: missing.map((m) => m.memberId), leftOut };
  };
  expect(await listed()).toEqual({ ids: [ann], leftOut: "Alumni" });

  const [service] = await db
    .insert(requirements)
    .values({ name: "Service", color: "blue", kind: "hours" })
    .returning();
  await db
    .insert(requirementTerms)
    .values({ requirementId: service!.id, termId });
  await db.insert(requirementTargets).values({
    requirementId: service!.id,
    termId,
    accountTypeId: second.id,
    amount: 600,
  });
  expect(await listed()).toEqual({ ids: [ann, bea], leftOut: null });
});

it("Confirm Alumni are left out while it builds on another and is set to 0", async () => {
  const { db, termId, second, bea, access } = await chapter(ACTIVE, ...VIEWS);
  const [alumni] = await db
    .insert(accountTypes)
    .values({
      name: "Alumnus",
      pluralName: "Alumni",
      buildsOnId: second.id,
    })
    .returning();
  const [gil] = await db
    .insert(members)
    .values({ firstName: "Gil", lastName: "Ortiz", email: "g@x.test" })
    .returning();
  await db
    .insert(memberAccountTypes)
    .values({ memberId: gil!.id, termId, accountTypeId: alumni!.id });
  const [service] = await db
    .insert(requirements)
    .values({ name: "Service", color: "blue", kind: "hours" })
    .returning();
  await db
    .insert(requirementTerms)
    .values({ requirementId: service!.id, termId });
  const owes = (accountTypeId: string, amount: number) =>
    db
      .insert(requirementTargets)
      .values({ requirementId: service!.id, termId, accountTypeId, amount });
  await owes(second.id, 600);
  const listed = async () => {
    const { missing, leftOut } = await loadProfilesToFix(db, access);
    return { gil: missing.some((m) => m.memberId === gil!.id), leftOut };
  };
  // Alumni owe what actives do until they have an amount of their own.
  expect(await listed()).toEqual({ gil: true, leftOut: null });
  await owes(alumni!.id, 0);
  expect(await listed()).toEqual({ gil: false, leftOut: "Alumni" });
  expect(
    (await loadProfilesToFix(db, access)).missing.map((m) => m.memberId),
  ).toContain(bea);
});

it("Confirm the file says why someone left out has no missing fields, instead of leaving it blank", async () => {
  const { db, bea, access } = await chapter(ALUMNI, ...VIEWS);
  await db
    .update(members)
    .set({ emailBouncedAt: new Date("2027-03-14T18:00:00Z") })
    .where(eq(members.id, bea));
  const [, ...rows] = await profilesToFixRows(db, access);
  expect(rows).toEqual([
    ["Ann Lee", "a@x.test", "Phone", ""],
    [
      "Bea Ng",
      "b@x.test",
      "Not checked, because Alumni aren't included.",
      "Mar 14, 2027",
    ],
  ]);
});

it("Confirm a link from Reports opens Membership on the same members, and the left-out status comes back without its filter", async () => {
  const { db, second, ann, bea, access } = await chapter(
    ALUMNI,
    ...VIEWS,
    "manage-the-roster",
  );
  const table = await loadOfficerTable(
    db,
    access,
    await profileViewer(db, access),
  );
  const shown = (link: LinkFilter) =>
    table.members.filter((m) => matchesLink(m, link)).map((m) => m.id);
  const { missing } = await loadProfilesToFix(db, access);
  const phone = missing[0]!.fields[0]!;
  expect(phone.name).toBe("Phone");
  expect(table.missingFields?.leftOutStatusId).toBe(second.id);
  for (const field of ["any", phone.id]) {
    expect(shown({ missing: field, notStatus: second.id })).toEqual([ann]);
    expect(shown({ missing: field })).toEqual([ann, bea]);
  }
});

it("Confirm Membership isn't told who is missing what for an officer who can't see Profiles", async () => {
  const { db, access } = await chapter(ALUMNI, "manage-the-roster");
  const table = await loadOfficerTable(
    db,
    access,
    await profileViewer(db, access),
  );
  expect(table.missingFields).toBeNull();
  expect(table.members.every((m) => m.missing === undefined)).toBe(true);
});

it("Confirm a member's own missing fields are the same as the ones Reports lists for them", async () => {
  const { db, ann, bea, access } = await chapter(ACTIVE, ...VIEWS);
  const { missing } = await loadProfilesToFix(db, access);
  expect(missing.length).toBeGreaterThan(0);
  for (const memberId of [ann, bea]) {
    const listed = missing.find((m) => m.memberId === memberId);
    expect(await ownMissingFieldNames(db, memberId)).toEqual(
      listed ? listed.fields.map((f) => f.name) : [],
    );
  }
  // Someone with nothing missing, or not in the chapter, has nothing to add.
  expect(await ownMissingFieldNames(db, crypto.randomUUID())).toEqual([]);
});
