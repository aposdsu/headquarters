import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  groups,
  members,
  positionHolders,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { loadChoices } from "@/server/features/switches.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("offers each position with its group, since two can share a name", async () => {
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [priya] = await t.db
    .insert(members)
    .values({ firstName: "Priya", lastName: "Raman" })
    .returning();
  const [board, service] = await t.db
    .insert(groups)
    .values([{ name: "Executive Board" }, { name: "Service" }])
    .returning();
  const [, held] = await t.db
    .insert(positions)
    .values([
      { name: "President", groupId: service!.id },
      { name: "President", groupId: board!.id },
    ])
    .returning();
  await t.db.insert(positionHolders).values({
    positionId: held!.id,
    memberId: priya!.id,
    termId: term!.id,
  });

  const { choices } = await loadChoices(t.db);
  expect(
    choices.filter((c) => c.kind === "position").map((c) => [c.name, c.detail]),
  ).toEqual([
    ["President", "Executive Board · Priya Raman"],
    ["President", "Service · Nobody"],
  ]);
});
