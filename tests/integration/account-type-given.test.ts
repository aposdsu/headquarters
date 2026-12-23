import { afterEach, beforeEach, expect, it } from "vitest";
import { givenToAccountTypes } from "@/server/account-types.ts";
import { deleteAccountType } from "@/server/actions/account-types.ts";
import {
  accountTypes,
  admins,
  featureSwitchAudience,
  featureSwitches,
  grants,
  members,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// Deleting an account type also takes away the roles given to it and its place
// on feature switches, so whoever deletes it is told which, by name.

let t: Awaited<ReturnType<typeof createTestDb>>;
const switches = process.env.APP_SWITCHES;
beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
});
afterEach(async () => {
  if (switches !== undefined) process.env.APP_SWITCHES = switches;
  clearSwitchCache();
  await t.close();
});

it("names the roles and switches an account type has, which deleting it takes away", async () => {
  await t.db.insert(featureSwitches).values([
    { name: "chapter-setup", state: "everyone" },
    { name: "blog", state: "some" },
    { name: "carpools", state: "some" },
    // Still remembering who was chosen, from when they were on for some.
    { name: "store", state: "everyone" },
    { name: "dues", state: "off" },
  ]);
  const [officer] = await t.db
    .insert(members)
    .values({ firstName: "Olive", lastName: "Lee" })
    .returning();
  await t.db.insert(admins).values({ memberId: officer!.id });
  const [associate, active] = await t.db
    .insert(accountTypes)
    .values(
      ["Associate", "Active"].map((name, i) => ({
        name,
        pluralName: `${name}s`,
        sortOrder: i + 1,
      })),
    )
    .returning();
  const madeTerms = await t.db
    .insert(terms)
    .values([
      { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-18" },
      { name: "Spring 2027", startsOn: "2027-01-19", endsOn: "2027-05-14" },
    ])
    .returning();
  const [host, writer] = await t.db
    .insert(roles)
    .values([{ name: "Host" }, { name: "Blog writer" }])
    .returning();
  await t.db.insert(grants).values([
    // Given again each term, and said once.
    ...madeTerms.map((term) => ({
      roleId: host!.id,
      termId: term.id,
      accountTypeId: associate!.id,
    })),
    {
      roleId: writer!.id,
      termId: madeTerms[1]!.id,
      accountTypeId: associate!.id,
    },
    { roleId: host!.id, termId: madeTerms[1]!.id, accountTypeId: active!.id },
  ]);
  await t.db.insert(featureSwitchAudience).values([
    { switchName: "carpools", accountTypeId: associate!.id },
    { switchName: "blog", accountTypeId: associate!.id },
    { switchName: "store", accountTypeId: associate!.id },
    { switchName: "dues", accountTypeId: associate!.id },
  ]);

  expect(await givenToAccountTypes(t.db)).toEqual({
    [associate!.id]: {
      roles: ["Blog writer", "Host"],
      switches: ["Blog", "Carpools"],
    },
    [active!.id]: { roles: ["Host"], switches: [] },
  });

  const gone = await deleteAccountType(
    t.db,
    { memberId: officer!.id },
    { id: associate!.id },
  );
  expect(gone.ok).toBe(true);
  // Exactly what it said has gone, and the other type keeps its own.
  expect(await givenToAccountTypes(t.db)).toEqual({
    [active!.id]: { roles: ["Host"], switches: [] },
  });
});
