import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { saveDecisions } from "@/server/actions/closing.ts";
import type { Decision } from "@/server/closing.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  auditLog,
  eventAttendanceDecisions,
  events,
  eventSignUps,
  featureSwitches,
  members,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// The Close event page can be minutes old, so a change that isn't a new
// decision ("Approve everyone who checked in", Drove, a changed credit) is sent
// with the decision the page showed. One another officer made meanwhile stays.

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-03-02T20:00:00Z"));
  await t.db
    .insert(featureSwitches)
    .values({ name: "events", state: "everyone" });
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

async function world() {
  const [organiser, ana, ben] = await t.db
    .insert(members)
    .values(
      ["Olive", "Ana", "Ben"].map((firstName) => ({
        firstName,
        lastName: "Test",
      })),
    )
    .returning();
  const [event] = await t.db
    .insert(events)
    .values({
      title: "Beach cleanup",
      startsAt: new Date("2027-03-02T14:00:00Z"),
      endsAt: new Date("2027-03-02T16:00:00Z"),
      organiserMemberId: organiser.id,
    })
    .returning();
  await t.db
    .insert(eventSignUps)
    .values([ana, ben].map((m) => ({ eventId: event.id, memberId: m.id })));
  const save = async (
    decisions: {
      memberId: string;
      decision: Decision;
      drove?: boolean;
      seen?: Decision | null;
    }[],
  ) => {
    const result = await saveDecisions(
      t.db,
      { memberId: organiser.id },
      {
        eventId: event.id,
        decisions: decisions.map((d) => ({ drove: false, ...d })),
      },
    );
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.data;
  };
  const saved = async () =>
    Object.fromEntries(
      (
        await t.db
          .select()
          .from(eventAttendanceDecisions)
          .where(eq(eventAttendanceDecisions.eventId, event.id))
      ).map((d) => [d.memberId, d.decision]),
    );
  const audited = async () => (await t.db.select().from(auditLog)).length;
  return { ana, ben, save, saved, audited };
}

it.each(["rejected", "excused"] as const)(
  "keeps someone already %s, approves the rest, and says whose decision stood",
  async (decision) => {
    const w = await world();
    await w.save([{ memberId: w.ana.id, decision, drove: true }]);
    const data = await w.save(
      [w.ana, w.ben].map((m) => ({
        memberId: m.id,
        decision: "approved" as const,
        seen: null,
      })),
    );
    expect(await w.saved()).toEqual({
      [w.ana.id]: decision,
      [w.ben.id]: "approved",
    });
    expect(data.kept).toEqual([
      {
        memberId: w.ana.id,
        standing: { decision, amounts: null, drove: true, by: "Olive Test" },
      },
    ]);
  },
);

it("keeps a decision changed since the page showed Approved", async () => {
  const w = await world();
  await w.save([{ memberId: w.ana.id, decision: "approved" }]);
  await w.save([{ memberId: w.ana.id, decision: "rejected" }]);
  const data = await w.save([
    { memberId: w.ana.id, decision: "approved", drove: true, seen: "approved" },
  ]);
  expect(await w.saved()).toEqual({ [w.ana.id]: "rejected" });
  expect(data.kept).toEqual([
    {
      memberId: w.ana.id,
      standing: {
        decision: "rejected",
        amounts: null,
        drove: false,
        by: "Olive Test",
      },
    },
  ]);
});

it("saves while the decision is still the one the page showed", async () => {
  const w = await world();
  await w.save([{ memberId: w.ana.id, decision: "excused" }]);
  const data = await w.save([
    { memberId: w.ana.id, decision: "excused", drove: true, seen: "excused" },
  ]);
  expect(data.kept).toEqual([]);
  const [row] = await t.db.select().from(eventAttendanceDecisions);
  expect(row).toMatchObject({ decision: "excused", drove: true });
});

it("leaves someone undecided when the decision the page showed never saved", async () => {
  const w = await world();
  const data = await w.save([
    { memberId: w.ana.id, decision: "approved", seen: "approved" },
  ]);
  expect(await w.saved()).toEqual({});
  expect(data.kept).toEqual([{ memberId: w.ana.id, standing: null }]);
});

it("writes no audit entry when every decision stood", async () => {
  const w = await world();
  await w.save([{ memberId: w.ana.id, decision: "rejected" }]);
  const before = await w.audited();
  await w.save([{ memberId: w.ana.id, decision: "approved", seen: null }]);
  expect(await w.saved()).toEqual({ [w.ana.id]: "rejected" });
  expect(await w.audited()).toBe(before);
});

it("still lets an officer choose a new decision over any other", async () => {
  const w = await world();
  await w.save([{ memberId: w.ana.id, decision: "rejected" }]);
  const data = await w.save([{ memberId: w.ana.id, decision: "approved" }]);
  expect(await w.saved()).toEqual({ [w.ana.id]: "approved" });
  expect(data.kept).toEqual([]);
});
