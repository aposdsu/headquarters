import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  grants,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

const spring = {
  name: "Spring 2027",
  startsOn: "2027-01-19",
  endsOn: "2027-05-14",
};

it("refuses a term whose dates overlap another's, by a single day too", async () => {
  await t.db.insert(terms).values(spring);
  await expect(
    t.db
      .insert(terms)
      .values({
        name: "Overlap",
        startsOn: "2027-05-14",
        endsOn: "2027-08-20",
      }),
  ).rejects.toThrow();
  await t.db
    .insert(terms)
    .values({
      name: "Fall 2027",
      startsOn: "2027-05-15",
      endsOn: "2027-12-17",
    });
  expect(await t.db.select().from(terms)).toHaveLength(2);
});

it("gives nothing from a grant that needs approval, until approvals exist", async () => {
  const [term] = await t.db.insert(terms).values(spring).returning();
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Alex", lastName: "Kim" })
    .returning();
  const [role] = await t.db
    .insert(roles)
    .values({ name: "Event organiser" })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "create-events" });
  await t.db.insert(grants).values({
    roleId: role.id,
    termId: term.id,
    memberId: member.id,
    needsApproval: true,
  });
  expect(can(await loadAccess(t.db, member.id), "create-events")).toBe(false);
});
