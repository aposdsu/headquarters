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
import { filterMembers } from "../../server/members/filter-members.ts";
import { loadProfilesToFix } from "../../server/missing-fields.ts";
import { loadAccess } from "../../server/permissions/check.ts";
import type { Permission } from "../../server/permissions/list.ts";
import { createTestDb } from "../support/db.ts";
import { currentTestTerm } from "../acceptance/current-term-helpers";

// Which status is left out of "Missing fields" when the graduation order ends
// at one that's still active, and that Membership lists the same people.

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

/** A chapter whose graduation order is Pledge, then Active, one member in each. */
async function chapter(...permissions: Permission[]) {
  const { db } = t;
  const [term] = await db.insert(terms).values(currentTestTerm()).returning();
  const termId = term!.id;
  const [pledge, active] = await db
    .insert(accountTypes)
    .values([
      { name: "Pledge", pluralName: "Pledges", graduationPlace: 1 },
      { name: "Active", pluralName: "Actives", graduationPlace: 2 },
    ])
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
    { memberId: bea!.id, termId, accountTypeId: active!.id },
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
    active: active!,
    ann: ann!.id,
    bea: bea!.id,
    access: await loadAccess(db, officer!.id),
  };
}

const VIEWS: Permission[] = ["view-reports", "edit-member-details"];

it("Confirm the last status in the graduation order is listed while its members owe a requirement this term", async () => {
  const { db, termId, active, ann, bea, access } = await chapter(...VIEWS);
  const listed = async () => {
    const { missing, leftOut } = await loadProfilesToFix(db, access);
    return { ids: missing.map((m) => m.memberId), leftOut };
  };
  expect(await listed()).toEqual({ ids: [ann], leftOut: "Actives" });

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
    accountTypeId: active.id,
    amount: 600,
  });
  expect(await listed()).toEqual({ ids: [ann, bea], leftOut: null });
});

it("Confirm Membership's missing filter covers the same members", async () => {
  const { db, ann, access } = await chapter(...VIEWS, "manage-the-roster");
  const { missing } = await loadProfilesToFix(db, access);
  const phone = missing[0]!.fields[0]!;
  expect(phone.name).toBe("Phone");
  expect(await filterMembers(db, access, { missing: "any" })).toEqual([ann]);
  expect(await filterMembers(db, access, { missing: phone.id })).toEqual([ann]);
});

it("Confirm the missing filter lists no one for an officer who can't see Profiles", async () => {
  const { db, access } = await chapter("manage-the-roster");
  expect(await filterMembers(db, access, { missing: "any" })).toEqual([]);
});
