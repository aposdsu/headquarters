import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { countFree } from "@/server/free-time.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-01T12:00:00Z"));
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("starts the week on its Sunday at 7:00 AM in the chapter's zone, whatever zone the server runs in", async () => {
  const cells = await countFree(t.db, [], "2027-02-07", "America/Los_Angeles");
  expect(cells).toHaveLength(7 * 32);
  expect(cells[0].start.toISOString()).toBe("2027-02-07T15:00:00.000Z");
  expect(cells[32].start.toISOString()).toBe("2027-02-08T15:00:00.000Z");
});
