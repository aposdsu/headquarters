import { afterEach, expect, it } from "vitest";
import { setMemberStatus } from "../../server/actions/officer-table.ts";
import { pinClock, unpinClock } from "../../server/clock.ts";
import {
  accountTypes,
  admins,
  memberAccountTypeChanges,
  members,
  terms,
} from "../../server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

afterEach(unpinClock);

it("records the day a status changed only when it changed part way through the term", async () => {
  delete process.env.APP_SWITCHES;
  const t = await createTestDb();
  const db = t.db;
  const [officer] = await db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Officer" })
    .returning();
  await db.insert(admins).values({ memberId: officer!.id });
  await db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const [pnm, active] = await db
    .insert(accountTypes)
    .values([{ name: "PNM" }, { name: "Active" }])
    .returning();
  const set = async (day: string, accountTypeId: string) => {
    pinClock(new Date(`${day}T20:00:00Z`));
    const result = await setMemberStatus(
      db,
      { memberId: officer!.id },
      { memberId: officer!.id, accountTypeId },
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const [row] = await db.select().from(memberAccountTypeChanges);
    return row?.changedOn ?? null;
  };

  expect(await set("2027-01-19", pnm!.id)).toBeNull();
  expect(await set("2027-01-19", active!.id)).toBeNull();
  expect(await set("2027-02-10", pnm!.id)).toBe("2027-02-10");
  // Saving the same status again doesn't move the date.
  expect(await set("2027-03-01", pnm!.id)).toBe("2027-02-10");
  await t.close();
});
