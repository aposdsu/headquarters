import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positionOverrides,
  positions,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { holdersOf } from "@/server/permissions/last-admin.ts";
import { createTestDb } from "../support/db.ts";

// Who has a permission today, asked for a chapter of any size, takes the same
// number of reads.

const TODAY = new Date("2027-02-10T20:00:00Z");

beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", undefined);
  pinClock(TODAY);
  clearSwitchCache();
});
afterEach(() => unpinClock());

/**
 * An admin, someone given the permission directly, someone holding a position
 * that adds it, and `crowd` members of an account type whose role gives it,
 * the first of whom also holds a position that takes it away.
 */
async function chapter(crowd: number) {
  const t = await createTestDb();
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const person = async (names: string[]) =>
    (
      await t.db
        .insert(members)
        .values(
          names.map((firstName) => ({
            firstName,
            lastName: "Lee",
            email: `${firstName.toLowerCase()}@example.test`,
          })),
        )
        .returning()
    ).map((m) => m.id);
  const [admin, direct, adder] = await person(["Ada", "Dana", "Addie"]);
  const crowdIds = await person(
    Array.from({ length: crowd }, (_, i) => `Member${i}`),
  );
  await t.db.insert(admins).values({ memberId: admin! });

  const [role] = await t.db
    .insert(roles)
    .values({ name: "Permission role" })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "change-permissions" });
  await t.db
    .insert(grants)
    .values({ roleId: role!.id, termId: term!.id, memberId: direct! });
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  await t.db
    .insert(grants)
    .values({ roleId: role!.id, termId: term!.id, accountTypeId: type!.id });
  await t.db.insert(memberAccountTypes).values(
    crowdIds.map((memberId) => ({
      memberId,
      termId: term!.id,
      accountTypeId: type!.id,
    })),
  );

  const [group] = await t.db
    .insert(groups)
    .values({ name: "Committee" })
    .returning();
  const [adds, takesAway] = await t.db
    .insert(positions)
    .values([
      { groupId: group!.id, name: "Adds" },
      { groupId: group!.id, name: "Takes away" },
    ])
    .returning();
  await t.db.insert(positionOverrides).values([
    { positionId: adds!.id, permission: "change-permissions", effect: "add" },
    {
      positionId: takesAway!.id,
      permission: "change-permissions",
      effect: "take-away",
    },
  ]);
  await t.db.insert(positionHolders).values([
    { positionId: adds!.id, termId: term!.id, memberId: adder! },
    { positionId: takesAway!.id, termId: term!.id, memberId: crowdIds[0]! },
  ]);

  const expected = new Set([admin!, direct!, adder!, ...crowdIds.slice(1)]);
  return { t, expected };
}

async function asked(crowd: number) {
  const { t, expected } = await chapter(crowd);
  const before = t.queries.length;
  const answer = await holdersOf(t.db, "change-permissions");
  const reads = t.queries.length - before;
  await t.close();
  return { answer, expected, reads };
}

it("Confirm everyone who has a permission today is found, whether it comes from admin, a direct grant, a role to an account type or a position, less a position taking it away", async () => {
  const { answer, expected } = await asked(6);
  expect([...answer].sort()).toEqual([...expected].sort());
});

it("Confirm asking who has a permission takes the same number of reads for many holders as for few", async () => {
  const few = await asked(2);
  const many = await asked(25);
  expect([...many.answer].sort()).toEqual([...many.expected].sort());
  expect(many.reads).toBe(few.reads);
});
