import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setPositionHolders } from "@/server/actions/groups.ts";
import {
  saveMemberRows,
  setMemberPositions,
} from "@/server/actions/officer-table.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import type { Database } from "@/server/db/index.ts";
import {
  admins,
  auditLog,
  featureSwitches,
  groups,
  members,
  positionHolders,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadOfficerTable } from "@/server/members/table.ts";
import {
  chosenFrom,
  chosenFromAfter,
  toRow,
} from "@/server/members/table-view.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// Two officers with the same page open: the second to save must not undo what
// the first saved without seeing it. Who holds a position decides what they
// can do, so an undone change leaves someone with permissions they shouldn't
// have, or without the ones they should.

const CHANGED = "This changed while you had it open, so nothing was saved.";

const savedSwitches = process.env.APP_SWITCHES;

async function world(db: Database) {
  await db
    .insert(featureSwitches)
    .values(
      ["groups-and-positions", "roster"].map((name) => ({
        name,
        state: "everyone" as const,
      })),
    )
    .onConflictDoNothing();
  clearSwitchCache();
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
    .values({ name: "Service" })
    .returning();
  const [chair, treasurer] = await db
    .insert(positions)
    .values(
      ["Chair", "Treasurer"].map((name) => ({ groupId: group!.id, name })),
    )
    .returning();
  const people = await db
    .insert(members)
    .values(
      ["Olive", "Otto", "Maya", "Grace", "Sam"].map((firstName) => ({
        firstName,
        lastName: "Lee",
      })),
    )
    .returning();
  const [olive, otto, maya, grace, sam] = people.map((p) => p.id) as [
    string,
    string,
    string,
    string,
    string,
  ];
  await db.insert(admins).values([{ memberId: olive }, { memberId: otto }]);
  await db
    .insert(positionHolders)
    .values({ positionId: chair!.id, memberId: maya, termId: term!.id });
  const holdersOf = async (positionId: string) =>
    (
      await db
        .select({ id: positionHolders.memberId })
        .from(positionHolders)
        .where(
          and(
            eq(positionHolders.positionId, positionId),
            eq(positionHolders.termId, term!.id),
          ),
        )
    )
      .map((h) => h.id)
      .sort();
  return {
    termId: term!.id,
    group: group!.id,
    chair: chair!.id,
    treasurer: treasurer!.id,
    olive: { memberId: olive },
    otto: { memberId: otto },
    maya,
    grace,
    sam,
    holdersOf,
    assign: (
      actor: { memberId: string },
      positionList: {
        positionId: string;
        memberIds: string[];
        loaded?: string[];
      }[],
    ) =>
      setPositionHolders(db, actor, {
        termId: term!.id,
        positions: positionList,
      }),
  };
}

let t: Awaited<ReturnType<typeof createTestDb>>;
let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
  w = await world(t.db);
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  if (savedSwitches !== undefined) process.env.APP_SWITCHES = savedSwitches;
  await t.close();
});

it("refuses a second officer's save of a position the first changed, and says who holds it", async () => {
  const { chair, maya, grace, sam } = w;
  // Both opened Assign positions while Maya held it alone.
  const first = await w.assign(w.olive, [
    { positionId: chair, memberIds: [maya, grace], loaded: [maya] },
  ]);
  expect(first.ok).toBe(true);
  const second = await w.assign(w.otto, [
    { positionId: chair, memberIds: [maya, sam], loaded: [maya] },
  ]);
  expect(second).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      "": [CHANGED],
      [`changed.${chair}`]: [maya, grace].sort(),
    },
  });
  expect(await w.holdersOf(chair)).toEqual([maya, grace].sort());

  // Having seen who holds it now, the same choice saves.
  const again = await w.assign(w.otto, [
    { positionId: chair, memberIds: [maya, sam], loaded: [grace, maya] },
  ]);
  expect(again.ok).toBe(true);
  expect(await w.holdersOf(chair)).toEqual([maya, sam].sort());
});

it("saves none of the positions when one of them has changed", async () => {
  const { chair, treasurer, maya, grace, sam } = w;
  await w.assign(w.olive, [
    { positionId: chair, memberIds: [], loaded: [maya] },
  ]);
  const second = await w.assign(w.otto, [
    { positionId: treasurer, memberIds: [sam], loaded: [] },
    { positionId: chair, memberIds: [maya, grace], loaded: [maya] },
  ]);
  expect(second).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: { "": [CHANGED], [`changed.${chair}`]: [] },
  });
  expect(await w.holdersOf(chair)).toEqual([]);
  expect(await w.holdersOf(treasurer)).toEqual([]);
  // What was refused isn't in the audit log.
  expect(await t.db.$count(auditLog)).toBe(1);
});

it("lets both save different positions, or make the same change", async () => {
  const { chair, treasurer, maya, grace, sam } = w;
  await w.assign(w.olive, [
    { positionId: chair, memberIds: [maya, grace], loaded: [maya] },
  ]);
  const other = await w.assign(w.otto, [
    { positionId: treasurer, memberIds: [sam], loaded: [] },
  ]);
  const same = await w.assign(w.otto, [
    { positionId: chair, memberIds: [grace, maya], loaded: [maya] },
  ]);
  expect([other.ok, same.ok]).toEqual([true, true]);
  expect(await w.holdersOf(chair)).toEqual([maya, grace].sort());
  expect(await w.holdersOf(treasurer)).toEqual([sam]);
});

it("saves as before from a page opened before it sent who held them", async () => {
  await w.assign(w.olive, [{ positionId: w.chair, memberIds: [w.grace] }]);
  const second = await w.assign(w.otto, [
    { positionId: w.chair, memberIds: [w.sam] },
  ]);
  expect(second.ok).toBe(true);
  expect(await w.holdersOf(w.chair)).toEqual([w.sam]);
});

it("fails a row of Membership's table whose positions someone else changed, and saves the others", async () => {
  const { chair, treasurer, maya, grace } = w;
  // Olive takes Maya off Chair after Otto opened the table.
  const first = await setMemberPositions(t.db, w.olive, {
    memberId: maya,
    positionIds: [],
    loaded: [chair],
  });
  expect(first.ok).toBe(true);
  // Otto adds Treasurer to what the table still shows Maya holding.
  const result = await saveMemberRows(t.db, w.otto, [
    {
      memberId: maya,
      positionIds: [chair, treasurer],
      loadedPositionIds: [chair],
    },
    { memberId: grace, positionIds: [treasurer], loadedPositionIds: [] },
  ]);
  expect(result).toMatchObject({
    saved: [grace],
    failed: [
      {
        memberId: maya,
        field: "position",
        message:
          "Maya Lee's positions changed since you opened the table. Maya no longer holds a position.",
      },
    ],
  });
  expect(await w.holdersOf(chair)).toEqual([]);
  expect(await w.holdersOf(treasurer)).toEqual([grace]);
});

it("saves the table's choice over what the refused row said, once the page has read it again", async () => {
  const { chair, treasurer, maya } = w;
  const secretary = (
    await t.db
      .insert(positions)
      .values({ groupId: w.group, name: "Secretary" })
      .returning()
  )[0]!.id;
  // What the page shows Otto of Maya's row, read as the page reads it.
  const table = async () => {
    const access = await loadAccess(t.db, w.otto.memberId);
    const { members: rows, columns } = await loadOfficerTable(
      t.db,
      access,
      await profileViewer(t.db, access),
    );
    return { columns, shown: rows.find((m) => m.id === maya)!.positionIds };
  };
  // His choice stays in the row through both saves.
  const choice = { position: [chair, treasurer].join(",") };
  const save = async ({ columns, shown }: Awaited<ReturnType<typeof table>>) =>
    saveMemberRows(t.db, w.otto, [toRow(maya, choice, columns, shown)]);

  const opened = await table();
  expect(opened.shown).toEqual([chair]);
  await setMemberPositions(t.db, w.olive, {
    memberId: maya,
    positionIds: [chair, secretary],
    loaded: [chair],
  });
  expect(await save(opened)).toMatchObject({
    saved: [],
    failed: [
      {
        message:
          "Maya Lee's positions changed since you opened the table. Maya now holds Chair and Secretary.",
      },
    ],
  });
  expect(await w.holdersOf(secretary)).toEqual([maya]);

  expect(await save(await table())).toMatchObject({
    saved: [maya],
    failed: [],
  });
  expect(await w.holdersOf(chair)).toEqual([maya]);
  expect(await w.holdersOf(treasurer)).toEqual([maya]);
  expect(await w.holdersOf(secretary)).toEqual([]);
});

it("doesn't undo someone else's change when the first save failed on another cell", async () => {
  const { chair, treasurer, maya, sam } = w;
  await t.db
    .update(members)
    .set({ email: "sam@example.test" })
    .where(eq(members.id, sam));
  const read = async () => {
    const access = await loadAccess(t.db, w.otto.memberId);
    const table = await loadOfficerTable(
      t.db,
      access,
      await profileViewer(t.db, access),
    );
    return {
      columns: table.columns,
      row: table.members.find((m) => m.id === maya)!,
    };
  };
  const { columns, row } = await read();
  const position = [chair, treasurer].join(",");
  let from = chosenFrom({}, row, "position");
  const save = async (email: string) => {
    const result = (await saveMemberRows(t.db, w.otto, [
      toRow(maya, { email, position }, columns, from[maya]),
    ]))!;
    from = chosenFromAfter(from, result.failed);
    return result;
  };

  // Olive takes Maya off Chair after Otto chose, and his save fails on the
  // email, which someone else has.
  await setMemberPositions(t.db, w.olive, { memberId: maya, positionIds: [] });
  expect((await save("sam@example.test")).failed).toMatchObject([
    { field: "email" },
  ]);
  // The page has read the table again, and shows her change beside his choice.
  from = chosenFrom(from, (await read()).row, "position");

  expect((await save("maya@example.test")).failed).toEqual([
    {
      memberId: maya,
      field: "position",
      message:
        "Maya Lee's positions changed since you opened the table. Maya no longer holds a position.",
      holds: [],
    },
  ]);
  expect(await w.holdersOf(chair)).toEqual([]);

  // Told what Maya holds now, he saves his choice over it.
  expect(await save("maya@example.test")).toMatchObject({
    saved: [maya],
    failed: [],
  });
  expect(await w.holdersOf(chair)).toEqual([maya]);
  expect(await w.holdersOf(treasurer)).toEqual([maya]);
});

describeOnPostgres("Two saves of one position at the same moment", () => {
  it("lets one through and refuses the other", async () => {
    const pg = await createPostgresDb();
    try {
      const p = await world(pg.db);
      const both = await Promise.all(
        [
          { by: p.olive, add: p.grace },
          { by: p.otto, add: p.sam },
        ].map(({ by, add }) =>
          p.assign(by, [
            {
              positionId: p.chair,
              memberIds: [p.maya, add],
              loaded: [p.maya],
            },
          ]),
        ),
      );
      expect(both.filter((r) => r.ok)).toHaveLength(1);
      const kept = both[0]!.ok ? p.grace : p.sam;
      expect(await p.holdersOf(p.chair)).toEqual([p.maya, kept].sort());
    } finally {
      await pg.close();
    }
  });
});
