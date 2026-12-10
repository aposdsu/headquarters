import { afterAll, beforeAll, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { seed, seedMembers } from "@/server/db/seed.ts";
import { clearSwitchCache, isOn, listReach } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// Calendar reading in the made-up chapter: on for the Testers group, where
// Sam holds the Tester position in Fall 2026.
let t: Awaited<ReturnType<typeof createTestDb>>;
const [avery, , sam] = seedMembers;
// The e2e run exports APP_SWITCHES=on, and its nested `pnpm test` inherits it.
const forced = process.env.APP_SWITCHES;

beforeAll(async () => {
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  await seed(t.db);
  pinClock(new Date("2026-12-10T20:00:00Z"));
  clearSwitchCache();
});
afterAll(async () => {
  if (forced !== undefined) process.env.APP_SWITCHES = forced;
  unpinClock();
  await t.close();
});

it("is on for the seeded Tester and off for the President", async () => {
  const on = async (id: string) =>
    isOn(t.db, "calendar-reading", await loadAccess(t.db, id));
  expect(await on(sam.id)).toBe(true);
  expect(await on(avery.id)).toBe(false);
});

it("reaches only the Tester", async () => {
  expect(await listReach(t.db, "calendar-reading")).toEqual([sam.id]);
});
