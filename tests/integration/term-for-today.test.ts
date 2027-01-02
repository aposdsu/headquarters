import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { terms } from "@/server/db/schema.ts";
import { termDatesForToday } from "@/server/terms.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-01-10T20:00:00Z"));
  await t.db.insert(terms).values([
    {
      name: "Fall 2026",
      startsOn: "2026-08-24",
      endsOn: "2026-12-18",
      isCurrent: true,
    },
    {
      name: "Spring 2027",
      startsOn: "2027-02-01",
      endsOn: "2027-05-14",
      isCurrent: false,
    },
  ]);
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("gives the dates of the term marked current between terms", async () => {
  const term = await termDatesForToday(t.db);
  expect(term).toMatchObject({
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    includesToday: false,
  });
});

it("gives the term that includes today when there is one", async () => {
  unpinClock();
  pinClock(new Date("2027-03-01T20:00:00Z"));
  const term = await termDatesForToday(t.db);
  expect(term).toMatchObject({ name: "Spring 2027", includesToday: true });
});
