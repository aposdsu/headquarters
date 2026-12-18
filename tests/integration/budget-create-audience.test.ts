import { expect, it } from "vitest";
import { createBudget } from "../../server/actions/budgets.ts";
import { pinClock, unpinClock } from "../../server/clock.ts";
import * as s from "../../server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

// A new budget and who can see it are saved together or not at all.
it("saves no budget when who can see it can't be saved", async () => {
  delete process.env.APP_SWITCHES;
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const t = await createTestDb();
  const db = t.db;
  const [term] = await db
    .insert(s.terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
    })
    .returning();
  const [group] = await db
    .insert(s.groups)
    .values({ name: "Service" })
    .returning();
  const [member] = await db
    .insert(s.members)
    .values({ firstName: "Test", lastName: "Keeper", email: "k@example.test" })
    .returning();
  const [role] = await db.insert(s.roles).values({ name: "Books" }).returning();
  await db
    .insert(s.rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-ledger" });
  await db
    .insert(s.grants)
    .values({ roleId: role!.id, termId: term!.id, memberId: member!.id });
  await db
    .insert(s.featureSwitches)
    .values({ name: "ledger", state: "everyone" });
  const input = {
    termId: term!.id,
    groupId: group!.id,
    name: "Service",
    cents: 100,
    holdersCanSee: false,
    execBoardCanSee: true,
  };
  const actor = { memberId: member!.id };

  const refused = await createBudget(db, actor, {
    ...input,
    people: { groupIds: [], memberIds: [crypto.randomUUID()] },
  });
  expect(refused).toMatchObject({ ok: false, error: "not-found" });
  expect(await db.select().from(s.budgets)).toEqual([]);

  const made = await createBudget(db, actor, {
    ...input,
    people: { groupIds: [], memberIds: [member!.id] },
  });
  expect(made.ok).toBe(true);
  expect(await db.select().from(s.budgets)).toMatchObject([
    { holdersCanSee: false, execBoardCanSee: true },
  ]);
  expect(await db.select().from(s.budgetAudiences)).toHaveLength(1);
  await t.close();
  unpinClock();
});
