import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  disablePosition,
  enablePosition,
  movePosition,
  undoPositionChange,
} from "@/server/actions/position-changes.ts";
import { updateCalendar } from "@/server/actions/calendars.ts";
import { addHolders, createPosition } from "@/server/actions/groups.ts";
import { setMemberPositions } from "@/server/actions/officer-table.ts";
import { canSeeCalendar } from "@/server/audience.ts";
import {
  loadCalendarAudiences,
  whoCanSeeCalendar,
} from "@/server/calendars.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  calendarAudiences,
  calendars,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  profileFields,
  rolePermissions,
  roles,
  terms,
  termStartChoices,
  termStarts,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import type { Permission } from "@/server/permissions/list.ts";
import {
  deleteGroupImpact,
  disableImpact,
  moveImpact,
} from "@/server/position-impact.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let olive: { memberId: string };
let ids: Record<
  "term" | "next" | "board" | "service" | "chair" | "clerk" | "maya" | "sam",
  string
>;
const savedSwitches = process.env.APP_SWITCHES;

beforeEach(async () => {
  process.env.APP_SWITCHES = "on";
  clearSwitchCache();
  pinClock(new Date("2027-02-01T20:00:00Z"));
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
  const [board, service] = await t.db
    .insert(groups)
    .values([
      { name: "Executive board", isExecutiveBoard: true },
      { name: "Service" },
    ])
    .returning();
  const [chair, clerk] = await t.db
    .insert(positions)
    .values([
      { groupId: board!.id, name: "Chair" },
      { groupId: service!.id, name: "Clerk" },
    ])
    .returning();
  const [o, maya, sam] = await t.db
    .insert(members)
    .values(
      ["Olive", "Maya", "Sam"].map((firstName) => ({
        firstName,
        lastName: "Lee",
      })),
    )
    .returning();
  olive = { memberId: o!.id };
  await t.db.insert(admins).values(olive);
  ids = {
    term: term!.id,
    next: next!.id,
    board: board!.id,
    service: service!.id,
    chair: chair!.id,
    clerk: clerk!.id,
    maya: maya!.id,
    sam: sam!.id,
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
const grantTo = async (
  target: Partial<typeof grants.$inferInsert>,
  name: string,
  permission: Permission,
) => {
  const [role] = await t.db.insert(roles).values({ name }).returning();
  await t.db.insert(rolePermissions).values({ roleId: role!.id, permission });
  const [grant] = await t.db
    .insert(grants)
    .values({ roleId: role!.id, termId: ids.term, ...target })
    .returning();
  return grant!;
};
const fieldFor = async () => {
  const [field] = await t.db
    .insert(profileFields)
    .values({
      name: "Allergies",
      kind: "short-text",
      visibility: "some",
      audience: {
        accountTypeIds: [],
        groupIds: [ids.service],
        positionIds: [ids.clerk],
      },
      whoDecides: "chapter",
      whoEdits: "member-and-officers",
      askDuringOnboarding: false,
      sortOrder: 99,
    })
    .returning();
  return async () =>
    (
      await t.db
        .select()
        .from(profileFields)
        .where(eq(profileFields.id, field!.id))
    )[0]!.audience;
};

it("stops showing a profile field to a disabled position, and enabling it doesn't start again", async () => {
  const audience = await fieldFor();
  await ok(disablePosition(t.db, olive, { positionId: ids.clerk }));
  expect(await audience()).toMatchObject({
    groupIds: [ids.service],
    positionIds: [],
  });
  await ok(enablePosition(t.db, olive, { positionId: ids.clerk }));
  expect((await audience()).positionIds).toEqual([]);
});

it("shows a calendar only for a disabled position to nobody new, even once it's enabled, and still to who manages calendars", async () => {
  const [calendar] = await t.db
    .insert(calendars)
    .values({ name: "Clerks", color: "blue" })
    .returning();
  await t.db
    .insert(calendarAudiences)
    .values({ calendarId: calendar!.id, positionId: ids.clerk });
  const whoSees = async () => {
    const audience = whoCanSeeCalendar(
      await loadCalendarAudiences(t.db),
      calendar!.id,
    );
    const sees = async (id: string) =>
      canSeeCalendar(await loadAccess(t.db, id), { audience });
    return [await sees(olive.memberId), await sees(ids.maya)];
  };
  await ok(disablePosition(t.db, olive, { positionId: ids.clerk }));
  expect(await whoSees()).toEqual([true, false]);
  // Opening it to everyone is asked about, from an older page too.
  const everyone = {
    calendarId: calendar!.id,
    audience: { kind: "everyone" as const },
  };
  expect(await updateCalendar(t.db, olive, everyone)).toMatchObject({
    ok: false,
    fieldErrors: { audience: [expect.any(String)] },
  });
  expect(await whoSees()).toEqual([true, false]);
  await ok(enablePosition(t.db, olive, { positionId: ids.clerk }));
  await ok(
    addHolders(t.db, olive, {
      positionId: ids.clerk,
      termId: ids.term,
      memberIds: [ids.maya],
    }),
  );
  expect(await whoSees()).toEqual([true, false]);
});

it("puts back a profile field and what was chosen for next term's grants", async () => {
  const audience = await fieldFor();
  const grant = await grantTo(
    { positionId: ids.clerk },
    "Clerks",
    "manage-calendars",
  );
  await t.db.insert(termStarts).values({ termId: ids.next });
  await t.db
    .insert(termStartChoices)
    .values({ termId: ids.next, grantId: grant.id, carry: false });
  await ok(disablePosition(t.db, olive, { positionId: ids.clerk }));
  expect(await t.db.$count(termStartChoices)).toBe(0);
  await ok(undoPositionChange(t.db, olive, { positionId: ids.clerk }));
  expect((await audience()).positionIds).toEqual([ids.clerk]);
  expect(await t.db.select().from(grants)).toEqual([grant]);
  expect(await t.db.select().from(termStartChoices)).toMatchObject([
    { grantId: grant.id, carry: false },
  ]);
});

it("doesn't undo a move once it has been moved again, or a disable once it's been enabled", async () => {
  const tooLate = { ok: false, error: "invalid-input" };
  await ok(
    movePosition(t.db, olive, { positionId: ids.clerk, groupId: ids.board }),
  );
  await ok(disablePosition(t.db, olive, { positionId: ids.clerk }));
  await ok(undoPositionChange(t.db, olive, { positionId: ids.clerk }));
  // The disable took the move's undo with it.
  expect(
    await undoPositionChange(t.db, olive, { positionId: ids.clerk }),
  ).toMatchObject(tooLate);
  await ok(disablePosition(t.db, olive, { positionId: ids.clerk }));
  await ok(enablePosition(t.db, olive, { positionId: ids.clerk }));
  expect(
    await undoPositionChange(t.db, olive, { positionId: ids.clerk }),
  ).toMatchObject(tooLate);
});

it("doesn't undo a disable when another position has taken the name", async () => {
  await ok(disablePosition(t.db, olive, { positionId: ids.clerk }));
  await ok(
    createPosition(t.db, olive, {
      groupId: ids.service,
      name: "Clerk",
      separate: true,
    }),
  );
  expect(
    await undoPositionChange(t.db, olive, { positionId: ids.clerk }),
  ).toMatchObject({
    ok: false,
    fieldErrors: { "": ["Service already has Clerk."] },
  });
});

it("says a position was disabled when Membership still offers it", async () => {
  await ok(disablePosition(t.db, olive, { positionId: ids.clerk }));
  expect(
    await setMemberPositions(t.db, olive, {
      memberId: ids.maya,
      positionIds: [ids.clerk],
    }),
  ).toMatchObject({
    ok: false,
    fieldErrors: { positionIds: ["Clerk was disabled."] },
  });
});

it("says what disabling and moving change for each person, and changes nothing", async () => {
  await grantTo({ positionId: ids.chair }, "Chairs", "post-announcements");
  await grantTo({ groupId: ids.board }, "Board", "manage-the-ledger");
  await grantTo({ groupId: ids.service }, "Helpers", "manage-calendars");
  await t.db.insert(positionHolders).values([
    { positionId: ids.chair, memberId: ids.maya, termId: ids.term },
    { positionId: ids.chair, memberId: ids.sam, termId: ids.next },
  ]);
  const before = await t.db.select().from(positions);

  expect(await disableImpact(t.db, ids.chair)).toMatchObject({
    people: [
      {
        id: ids.maya,
        name: "Maya Lee",
        officer: "stops",
        loses: ["Board", "Chairs"],
      },
    ],
    later: [{ id: ids.sam, name: "Sam Lee", termName: "Fall 2027" }],
    holderIds: [ids.maya, ids.sam],
  });
  expect(await moveImpact(t.db, ids.chair, ids.service)).toMatchObject({
    people: [
      { id: ids.maya, officer: "stops", gets: ["Helpers"], loses: ["Board"] },
    ],
  });
  expect(await deleteGroupImpact(t.db, ids.board)).toMatchObject({
    people: [{ id: ids.maya }, { id: ids.sam }],
    disabled: [{ id: ids.chair }],
    deleted: [],
  });
  expect(await t.db.select().from(positions)).toEqual(before);
});
