import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadFormData } from "@/app/(app)/(shell)/events/form-data.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, featureSwitches, members, terms } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// The event form offers its Find a time tab only while the calendar-reading
// switch is on for the member.

let t: Awaited<ReturnType<typeof createTestDb>>;
let memberId: string;
let savedSwitches: string | undefined;
beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  memberId = member.id;
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

async function findTime(state: "off" | "everyone") {
  await t.db
    .insert(featureSwitches)
    .values({ name: "calendar-reading", state })
    .onConflictDoUpdate({
      target: featureSwitches.name,
      set: { state },
    });
  clearSwitchCache();
  const access = await loadAccess(t.db, memberId);
  return (await loadFormData(t.db, access!, null)).findTime;
}

it("offers no Find a time tab while calendar-reading is off", async () => {
  expect(await findTime("off")).toBeNull();
});

it("offers the tab, from this week to the last week HQ reads, while it is on", async () => {
  expect(await findTime("everyone")).toEqual({
    firstWeek: "2027-02-07",
    lastWeek: "2027-03-21",
  });
});
