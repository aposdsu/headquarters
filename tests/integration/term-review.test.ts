import { afterEach, beforeEach, expect, it } from "vitest";
import { reviewStart } from "@/server/actions/term-start.ts";
import { createTerm } from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  chapterSettings,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
  termStartChoices,
  termStarts,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import type { Permission } from "@/server/permissions/list.ts";
import { loadReviewRows, loadTermReview } from "@/server/term-review.ts";
import { loadToDo } from "@/server/term-to-do.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: Record<
  "first" | "spring" | "fall" | "president" | "historian" | "maya" | "olive",
  string
>;
let saved: string | undefined;
const NIGHT_BEFORE = "2027-08-23T06:45:00Z";

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  t = await createTestDb();
  pinClock(new Date("2027-04-01T19:00:00Z"));
  const { db } = t;
  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  const [first, spring] = await db
    .insert(terms)
    .values([
      { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-18" },
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
    ])
    .returning();
  const [active] = await db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  const [board] = await db
    .insert(groups)
    .values({ name: "Executive Board", isExecutiveBoard: true })
    .returning();
  const [president, historian] = await db
    .insert(positions)
    .values([
      { groupId: board.id, name: "President" },
      { groupId: board.id, name: "Historian" },
    ])
    .returning();
  const [maya, olive] = await db
    .insert(members)
    .values([
      { firstName: "Maya", lastName: "Chen" },
      { firstName: "Olive", lastName: "Park" },
    ])
    .returning();
  await db.insert(memberAccountTypes).values({
    memberId: maya.id,
    termId: spring.id,
    accountTypeId: active.id,
  });
  await db.insert(positionHolders).values(
    [president, historian].map((p) => ({
      positionId: p.id,
      memberId: maya.id,
      termId: spring.id,
    })),
  );
  const give = async (
    name: string,
    permissions: Permission[],
    to: { positionId: string } | { memberId: string },
  ) => {
    const [role] = await db.insert(roles).values({ name }).returning();
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role.id, permission })),
      );
    await db
      .insert(grants)
      .values({ roleId: role.id, termId: spring.id, ...to });
  };
  await give("Runs permissions", ["change-permissions"], {
    positionId: president.id,
  });
  await give(
    "Runs settings",
    ["change-chapter-settings", "manage-groups-and-positions"],
    { memberId: olive.id },
  );
  const fall = await createTerm(
    db,
    { memberId: olive.id },
    { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" },
  );
  if (!fall.ok) throw new Error(JSON.stringify(fall));
  ids = {
    first: first.id,
    spring: spring.id,
    fall: fall.data.id,
    president: president.id,
    historian: historian.id,
    maya: maya.id,
    olive: olive.id,
  };
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
});

const untick = (positionId: string) =>
  reviewStart(
    t.db,
    { memberId: ids.olive },
    {
      termId: ids.fall,
      seenReviewedAt: null,
      choices: [{ positionId, memberId: ids.maya, carry: false }],
    },
  );

it("lets only someone who can change permissions decide whether a holder who can carries on", async () => {
  expect(await untick(ids.president)).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      "": [
        "Only someone who can change permissions can do this, because President lets its holders change them.\nLeave President as it was to save the rest, or ask an admin.",
      ],
    },
  });
  expect(await t.db.select().from(termStartChoices)).toEqual([]);
  // Any other position is theirs to decide.
  expect(await untick(ids.historian)).toMatchObject({ ok: true });
  expect(await t.db.select().from(termStartChoices)).toMatchObject([
    { positionId: ids.historian, carry: false },
  ]);
});

it("shows the same page before and after the start", async () => {
  expect(await untick(ids.historian)).toMatchObject({ ok: true });
  const carrying = async () => {
    const review = await loadTermReview(t.db, ids.fall);
    if (review.state !== "carries") throw new Error(review.state);
    const { groups: shown, grants: given, statuses } = review.carryOver;
    return {
      holders: shown.flatMap((g) =>
        g.rows.map((r) => [r.position, r.kind === "holder" && r.carry]),
      ),
      grants: given.map((g) => [g.role, g.holder.name, g.carry]),
      without: statuses.without.map((m) => m.name),
    };
  };
  const before = await carrying();
  expect(before).toEqual({
    holders: [
      ["Historian", false],
      ["President", true],
    ],
    grants: [
      ["Runs permissions", "President", true],
      ["Runs settings", "Olive Park", false],
    ],
    without: ["Olive Park"],
  });
  pinClock(new Date(NIGHT_BEFORE));
  await handlers["term-start"]!({
    payload: { termId: ids.fall },
    step: async (_name, run) => void (await run()),
    db: t.db,
  });
  expect(await carrying()).toEqual(before);
});

it("has a page for each term something carries over to, and says how it stands", async () => {
  const [later] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2028",
      startsOn: "2028-01-18",
      endsOn: "2028-05-12",
    })
    .returning();
  const state = async (id: string) => (await loadTermReview(t.db, id)).state;
  expect(await state(ids.first)).toBe("none");
  // It began before any of this was on.
  expect(await state(ids.spring)).toBe("none");
  expect(await state(ids.fall)).toBe("carries");
  expect(await state(later.id)).toBe("another-first");
  await t.db.insert(termStarts).values([
    {
      termId: ids.first,
      settledAt: new Date(),
      leftAloneBecause: "under-way",
    },
    {
      termId: ids.spring,
      settledAt: new Date(),
      leftAloneBecause: "under-way",
    },
  ]);
  expect(await state(ids.first)).toBe("none");
  expect(await state(ids.spring)).toBe("left-alone");
  const rows = await loadReviewRows(t.db);
  expect(
    [ids.first, ids.spring, ids.fall, later.id].map((id) => {
      const row = rows.get(id);
      return row && [row.from, row.state, row.past];
    }),
  ).toEqual([
    undefined,
    ["Fall 2026", "left-alone", true],
    ["Spring 2027", "waiting", false],
    ["Fall 2027", "waiting", false],
  ]);
});

it("lists what's left only for someone who can do it", async () => {
  const toDo = async (memberId: string) =>
    (
      await loadToDo(
        t.db,
        await loadAccess(t.db, memberId),
        { id: ids.fall, name: "Fall 2027" },
        "left-alone",
      )
    ).map((r) => [r.title, r.left]);
  expect(await toDo(ids.olive)).toEqual([
    ["Assign positions", "0 of 2 filled"],
  ]);
  expect(await toDo(ids.maya)).toEqual([["Give roles", "None for Fall 2027"]]);
  await t.db.insert(positionHolders).values(
    [ids.president, ids.historian].map((positionId) => ({
      positionId,
      memberId: ids.maya,
      termId: ids.fall,
    })),
  );
  expect(await toDo(ids.olive)).toEqual([["Assign positions", null]]);
});
