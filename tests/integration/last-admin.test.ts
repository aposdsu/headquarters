import { afterEach, beforeEach, expect, it } from "vitest";
import { removeHolder } from "@/server/actions/groups.ts";
import { changeTermDates } from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  auditLog,
  featureSwitches,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// With no admin, the only person who can change permissions gets it through
// the position they hold. Taking them off it, or moving the term so it no
// longer includes today, would leave nobody.

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: { term: string; position: string; member: string };
let saved: string | undefined;
beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const db = t.db;
  for (const name of ["groups-and-positions", "chapter-setup"]) {
    await db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  const [term] = await db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [group] = await db
    .insert(groups)
    .values({ name: "Executive Board" })
    .returning();
  const [position] = await db
    .insert(positions)
    .values({ groupId: group.id, name: "President" })
    .returning();
  const [member] = await db
    .insert(members)
    .values({ firstName: "Gina", lastName: "Rivera" })
    .returning();
  await db
    .insert(positionHolders)
    .values({ positionId: position.id, memberId: member.id, termId: term.id });
  const [role] = await db.insert(roles).values({ name: "Runs HQ" }).returning();
  await db
    .insert(rolePermissions)
    .values(
      [
        "change-permissions",
        "manage-groups-and-positions",
        "change-term-dates",
      ].map((permission) => ({ roleId: role.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role.id, termId: term.id, positionId: position.id });
  ids = { term: term.id, position: position.id, member: member.id };
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
});

const refusal = {
  ok: false,
  error: "invalid-input",
  fieldErrors: {
    "": [
      "The app can't do this. Gina Rivera is the only person who can change permissions.\nMake someone else an admin first.",
    ],
  },
};

it("refuses to take the only person who can change permissions off the position that gives it", async () => {
  const actor = { memberId: ids.member };
  expect(
    await removeHolder(t.db, actor, {
      positionId: ids.position,
      termId: ids.term,
      memberId: ids.member,
    }),
  ).toEqual(refusal);
  expect(await t.db.select().from(positionHolders)).toHaveLength(1);
  expect(await t.db.select().from(auditLog)).toEqual([]);
});

it("refuses to end the term early when that ends the only grant of Change permissions", async () => {
  const actor = { memberId: ids.member };
  expect(
    await changeTermDates(t.db, actor, {
      termId: ids.term,
      startsOn: "2027-01-19",
      endsOn: "2027-02-01",
      confirmed: true,
    }),
  ).toEqual(refusal);
  expect(await t.db.select().from(auditLog)).toEqual([]);
});
