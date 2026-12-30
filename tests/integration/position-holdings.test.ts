import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  addHolders,
  deleteGroup,
  removeHolder,
  setPositionHolders,
} from "@/server/actions/groups.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { disablePosition } from "@/server/actions/position-changes.ts";
import { removeMember } from "@/server/actions/members.ts";
import { correctPnmClass } from "@/server/actions/pnm-class.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  auditLog,
  chapterSettings,
  endedPositionHoldings,
  groups,
  members,
  positionHolders,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { endedHoldingsOf } from "@/server/position-holdings.ts";
import { createTestDb } from "../support/db.ts";

// When someone held a position. Who holds one now is another table's, which is
// why nothing else may read this one.

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: Record<
  "term" | "next" | "chair" | "herald" | "maya" | "grace",
  string
>;
let olive: { memberId: string };
const savedSwitches = process.env.APP_SWITCHES;

const on = (day: string) => pinClock(new Date(`${day}T20:00:00Z`));

beforeEach(async () => {
  process.env.APP_SWITCHES = "on";
  clearSwitchCache();
  on("2027-02-01");
  t = await createTestDb();
  const [term, next] = await t.db
    .insert(terms)
    .values([
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
      { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" },
    ])
    .returning();
  const [group] = await t.db
    .insert(groups)
    .values({ name: "Service" })
    .returning();
  const [chair, herald] = await t.db
    .insert(positions)
    .values(["Chair", "Herald"].map((name) => ({ groupId: group!.id, name })))
    .returning();
  const people = await t.db
    .insert(members)
    .values(
      ["Olive", "Maya", "Grace"].map((firstName) => ({
        firstName,
        lastName: "Lee",
      })),
    )
    .returning();
  olive = { memberId: people[0]!.id };
  await t.db.insert(admins).values(olive);
  ids = {
    term: term!.id,
    next: next!.id,
    chair: chair!.id,
    herald: herald!.id,
    maya: people[1]!.id,
    grace: people[2]!.id,
  };
});
afterEach(async () => {
  unpinClock();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
  await t.close();
});

const ok = async <R extends { ok: boolean }>(result: Promise<R>) => {
  const r = await result;
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r;
};
const add = (memberId: string, termId = ids.term) =>
  ok(
    addHolders(t.db, olive, {
      positionId: ids.chair,
      termId,
      memberIds: [memberId],
    }),
  );
const takeOff = (memberId: string) =>
  ok(
    removeHolder(t.db, olive, {
      positionId: ids.chair,
      termId: ids.term,
      memberId,
    }),
  );
const holding = () =>
  t.db
    .select({
      memberId: positionHolders.memberId,
      heldFrom: positionHolders.heldFrom,
    })
    .from(positionHolders);
const ended = () =>
  t.db
    .select({
      memberId: endedPositionHoldings.memberId,
      heldFrom: endedPositionHoldings.heldFrom,
      endedOn: endedPositionHoldings.endedOn,
    })
    .from(endedPositionHoldings);

it("keeps the first day of everyone a save leaves where they are", async () => {
  await add(ids.maya);
  on("2027-03-01");
  await ok(
    setPositionHolders(t.db, olive, {
      termId: ids.term,
      positions: [{ positionId: ids.chair, memberIds: [ids.maya, ids.grace] }],
    }),
  );
  const rows = await saveMemberRows(t.db, olive, [
    { memberId: ids.maya, positionIds: [ids.chair, ids.herald] },
  ]);
  expect(rows).toMatchObject({ saved: [ids.maya], failed: [] });
  const held = await holding();
  expect(held).toHaveLength(3);
  expect(held).toEqual(
    expect.arrayContaining([
      { memberId: ids.maya, heldFrom: "2027-02-01" },
      { memberId: ids.grace, heldFrom: "2027-03-01" },
      { memberId: ids.maya, heldFrom: "2027-03-01" },
    ]),
  );
  expect(await ended()).toEqual([]);
});

it("goes on as if nothing happened for someone put back the same day, and starts again on a later one", async () => {
  await add(ids.maya);
  on("2027-03-01");
  await takeOff(ids.maya);
  await add(ids.maya);
  expect(await holding()).toEqual([
    { memberId: ids.maya, heldFrom: "2027-02-01" },
  ]);
  expect(await ended()).toEqual([]);

  await takeOff(ids.maya);
  on("2027-03-02");
  await add(ids.maya);
  expect(await holding()).toEqual([
    { memberId: ids.maya, heldFrom: "2027-03-02" },
  ]);
  expect(await ended()).toEqual([
    { memberId: ids.maya, heldFrom: "2027-02-01", endedOn: "2027-03-01" },
  ]);
});

it("puts someone back without touching another's record of the same day", async () => {
  await add(ids.maya);
  await add(ids.grace);
  on("2027-03-01");
  await takeOff(ids.maya);
  await takeOff(ids.grace);
  await add(ids.maya);
  expect(await ended()).toEqual([
    { memberId: ids.grace, heldFrom: "2027-02-01", endedOn: "2027-03-01" },
  ]);
});

it("keeps the dates of someone removed from the chapter, for the term that's running", async () => {
  await add(ids.maya);
  await add(ids.maya, ids.next);
  on("2027-03-01");
  await ok(removeMember(t.db, olive, { memberId: ids.maya }));
  expect(await holding()).toEqual([]);
  expect(await ended()).toEqual([
    { memberId: ids.maya, heldFrom: "2027-02-01", endedOn: "2027-03-01" },
  ]);
});

it("still names a position someone was taken off once it's disabled and its group deleted", async () => {
  await add(ids.maya);
  on("2027-03-01");
  await takeOff(ids.maya);
  const held = [{ termId: ids.term, name: "Chair", group: "Service" }];
  await ok(disablePosition(t.db, olive, { positionId: ids.chair }));
  expect(await endedHoldingsOf(t.db, ids.maya)).toMatchObject(held);

  const [group] = await t.db
    .select({ id: groups.id })
    .from(groups)
    .where(eq(groups.name, "Service"));
  await ok(deleteGroup(t.db, olive, { groupId: group!.id }));
  expect(await endedHoldingsOf(t.db, ids.maya)).toMatchObject(held);
});

it("takes the day in the chapter's time zone", async () => {
  await t.db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await add(ids.maya);
  // Still March 1 in California.
  pinClock(new Date("2027-03-02T05:00:00Z"));
  await takeOff(ids.maya);
  expect(await ended()).toMatchObject([{ endedOn: "2027-03-01" }]);
});

it("is read by nothing but what shows it, so an ended position never counts as one they have", () => {
  const files = execFileSync(
    "git",
    [
      "grep",
      "--untracked",
      "-lE",
      "endedPositionHoldings|ended_position_holdings",
      "--",
      "app",
      "lib",
      "scripts",
      "server",
      "workers",
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");
  expect(files.sort()).toEqual([
    // Shows and records it.
    "server/db/schema.ts",
    "server/position-history.ts",
    "server/position-holdings.ts",
    // Whether anyone ever held it, to refuse deleting it.
    "server/position-removal.ts",
    // Counts it, to refuse deleting its term.
    "server/term-records.ts",
  ]);
});

it("refuses a class from a term that's gone, and records nothing for the same correction twice", async () => {
  const correct = (termId: string) =>
    correctPnmClass(t.db, olive, {
      memberId: ids.maya,
      correction: { termId },
    });
  expect(await correct(ids.chair)).toMatchObject({
    ok: false,
    error: "not-found",
  });
  await ok(correct(ids.term));
  await ok(correct(ids.term));
  expect(
    await t.db.select({ summary: auditLog.summary }).from(auditLog),
  ).toEqual([{ summary: "Corrected a member's PNM class" }]);
});
