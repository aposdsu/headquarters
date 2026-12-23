import { eq, ne } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { reviewStart } from "@/server/actions/term-start.ts";
import { createTerm, updateTerm } from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  accountTypes,
  admins,
  chapterSettings,
  grants,
  groups,
  memberAccountTypes,
  members,
  notifications,
  positionHolders,
  positions,
  pushSubscriptions,
  requirements,
  requirementTerms,
  rolePermissions,
  roles,
  terms,
  termStartChoices,
  termStarts,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { can, loadAccess, loadTermAccess } from "@/server/permissions/check.ts";
import { givesPermissions } from "@/server/permissions/givers.ts";
import type { Permission } from "@/server/permissions/list.ts";
import { createPushHandler } from "@/server/notifications/push.ts";
import { termsToReady } from "@/server/setup.ts";
import { loadReviewRows, loadTermReview } from "@/server/term-review.ts";
import {
  settleTermsAtSwitchOn,
  termsAtSwitchOn,
  whatWillCarry,
  whoCarriesOn,
} from "@/server/term-start.ts";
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

type Choice = {
  positionId?: string;
  memberId?: string;
  grantId?: string;
  requirementId?: string;
  carry: boolean;
};
const review = (choices: Choice[]) =>
  reviewStart(
    t.db,
    { memberId: ids.olive },
    { termId: ids.fall, seenReviewedAt: null, choices },
  );
const untick = (positionId: string) =>
  review([{ positionId, memberId: ids.maya, carry: false }]);
/** Saved by someone who may change everything. */
const reviewAsAdmin = async (choices: Choice[]) => {
  await t.db.insert(admins).values({ memberId: ids.olive });
  expect(await review(choices)).toMatchObject({ ok: true });
};
const start = async () => {
  pinClock(new Date(NIGHT_BEFORE));
  await handlers["term-start"]!({
    payload: { termId: ids.fall },
    step: async (_name, run) => void (await run()),
    db: t.db,
  });
};
const record = async () => {
  const found = await loadTermReview(t.db, ids.fall);
  if (found.state !== "carries") throw new Error(found.state);
  return found.carryOver;
};
const holdersShown = async () =>
  (await record()).groups.flatMap((g) =>
    g.rows.flatMap((r) =>
      r.kind === "holder" ? [[r.position, r.name, r.carry]] : [],
    ),
  );
const holdersIn = async (termId: string) =>
  (
    await t.db
      .select()
      .from(positionHolders)
      .where(eq(positionHolders.termId, termId))
  )
    .map((h) => h.positionId)
    .sort();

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
  await start();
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

it("counts a role that lets holders change permissions when it's given only for the new term, once the old one is over", async () => {
  await t.db.delete(grants).where(eq(grants.positionId, ids.president));
  const [role] = await t.db
    .select()
    .from(roles)
    .where(eq(roles.name, "Runs permissions"));
  await t.db.insert(grants).values({
    roleId: role.id,
    termId: ids.fall,
    positionId: ids.president,
  });
  await t.db
    .update(terms)
    .set({ endsOn: "2027-03-31" })
    .where(eq(terms.id, ids.spring));
  expect(
    await givesPermissions(
      t.db,
      [ids.president, ids.historian],
      [ids.spring, ids.fall],
    ),
  ).toEqual([ids.president]);
});

it("does what the officer saw: someone unticked stays out when their status changes later", async () => {
  const [alumni] = await t.db
    .insert(accountTypes)
    .values({ name: "Alumni", pluralName: "Alumni", graduationPlace: 2 })
    .returning();
  await t.db
    .update(accountTypes)
    .set({ graduationPlace: 1 })
    .where(eq(accountTypes.name, "Active"));
  const status = (accountTypeId: string) =>
    t.db.update(memberAccountTypes).set({ accountTypeId });
  await status(alumni.id);
  // Both start unticked for her. One is ticked on purpose.
  await reviewAsAdmin([
    { positionId: ids.historian, memberId: ids.maya, carry: true },
    { positionId: ids.president, memberId: ids.maya, carry: false },
  ]);
  const [active] = await t.db
    .select()
    .from(accountTypes)
    .where(eq(accountTypes.name, "Active"));
  await status(active.id);
  await start();
  expect(await holdersIn(ids.fall)).toEqual([ids.historian]);
});

it("leaves out someone ticked who graduated after the review", async () => {
  const [alumni] = await t.db
    .insert(accountTypes)
    .values({ name: "Alumni", pluralName: "Alumni", graduationPlace: 2 })
    .returning();
  await t.db
    .update(accountTypes)
    .set({ graduationPlace: 1 })
    .where(eq(accountTypes.name, "Active"));
  await reviewAsAdmin([
    { positionId: ids.historian, memberId: ids.maya, carry: true },
    { positionId: ids.president, memberId: ids.maya, carry: true },
  ]);
  await t.db.update(memberAccountTypes).set({ accountTypeId: alumni.id });
  await start();
  expect(await holdersIn(ids.fall)).toEqual([]);
  expect(await holdersShown()).toEqual([
    ["Historian", "Maya Chen", false],
    ["President", "Maya Chen", false],
  ]);
});

it("keeps on the record only what was decided at the start", async () => {
  const [priya] = await t.db
    .insert(members)
    .values({ firstName: "Priya", lastName: "Raman" })
    .returning();
  const [helper] = await t.db
    .insert(grants)
    .values({
      roleId: (
        await t.db.select().from(roles).where(eq(roles.name, "Runs settings"))
      )[0].id,
      termId: ids.spring,
      memberId: priya.id,
    })
    .returning();
  await t.db.insert(positionHolders).values({
    positionId: ids.historian,
    memberId: priya.id,
    termId: ids.spring,
  });
  await reviewAsAdmin([
    { grantId: helper.id, carry: true },
    { positionId: ids.historian, memberId: priya.id, carry: false },
    { positionId: ids.historian, memberId: ids.maya, carry: true },
    { positionId: ids.president, memberId: ids.maya, carry: true },
  ]);
  // Since then Priya has left, and someone else was named President.
  await t.db
    .update(members)
    .set({ removedAt: new Date("2027-06-01T19:00:00Z") })
    .where(eq(members.id, priya.id));
  await t.db.insert(positionHolders).values({
    positionId: ids.president,
    memberId: ids.olive,
    termId: ids.fall,
  });
  await start();
  expect(await holdersShown()).toEqual([["Historian", "Maya Chen", true]]);
  expect(
    (await record()).grants.map((g) => [g.role, g.holder.name, g.carry]),
  ).toEqual([
    ["Runs permissions", "President", true],
    ["Runs settings", "Olive Park", false],
  ]);
});

it("has no checkbox for a role the same holder already has for the new term", async () => {
  const [given] = await t.db
    .select()
    .from(grants)
    .where(eq(grants.positionId, ids.president));
  await t.db.insert(grants).values({
    roleId: given.roleId,
    termId: ids.fall,
    positionId: ids.president,
  });
  const shown = async () =>
    (await record()).grants.map((g) => [g.role, g.already]);
  expect(await shown()).toEqual([
    ["Runs permissions", true],
    ["Runs settings", false],
  ]);
  await start();
  // It wasn't carried, so the record doesn't say it was.
  expect(await shown()).toEqual([["Runs settings", false]]);
});

it("keeps the status counts from the moment of the start", async () => {
  await start();
  const counts = async () =>
    (await record()).statuses.types.map((s) => [s.name, s.count]);
  expect(await counts()).toEqual([["Active", 1]]);
  const [other] = await t.db
    .insert(accountTypes)
    .values({ name: "Associate", pluralName: "Associates" })
    .returning();
  await t.db.update(memberAccountTypes).set({ accountTypeId: other.id });
  expect(await counts()).toEqual([["Active", 1]]);
});

it("lists no requirement added to last term after they moved early", async () => {
  const add = async (name: string) => {
    const [row] = await t.db
      .insert(requirements)
      .values({ name, color: "blue", kind: "hours" })
      .returning();
    await t.db
      .insert(requirementTerms)
      .values({ requirementId: row.id, termId: ids.spring });
  };
  await add("Service");
  const moved = await updateTerm(
    t.db,
    { memberId: ids.olive },
    { termId: ids.fall, isCurrent: true, replaces: ids.spring },
  );
  expect(moved).toMatchObject({ ok: true });
  await add("Fellowship");
  const names = async () => (await record()).requirements.map((r) => r.name);
  expect(await names()).toEqual(["Service"]);
  await start();
  expect(await names()).toEqual(["Service"]);
});

it("names the term it really copied from, even once another is added between", async () => {
  await start();
  await t.db.insert(terms).values({
    name: "Summer 2027",
    startsOn: "2027-06-01",
    endsOn: "2027-08-01",
  });
  expect((await loadReviewRows(t.db)).get(ids.fall)?.from).toBe("Spring 2027");
});

it("names the term it would carry over from now, and says when that has changed since the review", async () => {
  expect(await untick(ids.historian)).toMatchObject({ ok: true });
  expect(await record()).toMatchObject({
    from: { name: "Spring 2027" },
    reviewedFrom: null,
  });
  const [summer] = await t.db
    .insert(terms)
    .values({
      name: "Summer 2027",
      startsOn: "2027-06-01",
      endsOn: "2027-08-01",
    })
    .returning();
  pinClock(new Date("2027-06-10T19:00:00Z"));
  // With no records it can still be deleted, so it's never the one copied.
  expect(await record()).toMatchObject({ from: { name: "Spring 2027" } });
  const [active] = await t.db.select().from(accountTypes);
  await t.db.insert(memberAccountTypes).values({
    memberId: ids.maya,
    termId: summer.id,
    accountTypeId: active.id,
  });
  expect(await record()).toMatchObject({
    from: { name: "Summer 2027" },
    reviewedFrom: "Spring 2027",
  });
  expect((await loadReviewRows(t.db)).get(ids.fall)?.from).toBe("Summer 2027");
  // A page opened before that isn't saved for a term it didn't list.
  await t.db.insert(admins).values({ memberId: ids.olive });
  const [start] = await t.db.select().from(termStarts);
  const save = (fromTermId: string) =>
    reviewStart(
      t.db,
      { memberId: ids.olive },
      {
        termId: ids.fall,
        seenReviewedAt: start.reviewedAt!.toISOString(),
        fromTermId,
        choices: [],
      },
    );
  expect(await save(ids.spring)).toMatchObject({
    ok: false,
    fieldErrors: {
      fromTermId: [
        "This changed after you opened it. Fall 2027 carries over from Summer 2027 now. Your choices weren't saved.",
      ],
    },
  });
  expect(await save(summer.id)).toMatchObject({ ok: true });
  expect(await record()).toMatchObject({ reviewedFrom: null });
});

it("says who carries on in a position nobody is named for, until someone is", async () => {
  const { president, historian } = ids;
  expect(await whoCarriesOn(t.db, ids.fall)).toEqual({
    [president]: ["Maya Chen"],
    [historian]: ["Maya Chen"],
  });
  expect(await untick(historian)).toMatchObject({ ok: true });
  expect((await whoCarriesOn(t.db, ids.fall))[historian]).toEqual([]);
  // Nothing carries over to a term that has begun without being settled.
  expect(await whoCarriesOn(t.db, ids.spring)).toEqual({});
});

it("counts who and what will carry over as there already in the term's permissions", async () => {
  const access = async () => {
    const carrying = await whatWillCarry(t.db, [ids.fall]);
    const of = await loadTermAccess(t.db, [ids.fall], [ids.maya], carrying);
    return can(of(ids.fall, ids.maya), "change-permissions");
  };
  expect(await access()).toBe(true);
  await reviewAsAdmin([
    { positionId: ids.president, memberId: ids.maya, carry: false },
  ]);
  expect(await access()).toBe(false);
  // Unticked, she has nothing there, whoever reads it without what carries.
  const plain = await loadTermAccess(t.db, [ids.fall], [ids.maya]);
  expect(can(plain(ids.fall, ids.maya), "change-permissions")).toBe(false);
});

it("asks officers at home to review a term from 14 days before, until they have", async () => {
  const asked = async () =>
    (await termsToReady(t.db)).find((r) => r.id === ids.fall)?.unreviewed ??
    false;
  pinClock(new Date("2027-08-08T19:00:00Z"));
  expect(await asked()).toBe(false);
  pinClock(new Date("2027-08-09T19:00:00Z"));
  expect(await asked()).toBe(true);
  await reviewAsAdmin([]);
  expect(await asked()).toBe(false);
});

it("says why nothing carries over once the term it would copy is deleted", async () => {
  await t.db
    .insert(chapterSettings)
    .values({ name: "lastTerm", value: crypto.randomUUID() })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: crypto.randomUUID() },
    });
  // In a break, so no term with records includes today.
  pinClock(new Date("2027-06-10T19:00:00Z"));
  expect(await loadTermReview(t.db, ids.fall)).toMatchObject({
    state: "left-alone",
    because: "source-deleted",
    begun: false,
  });
  expect((await loadReviewRows(t.db)).get(ids.fall)?.state).toBe("left-alone");
  // A page opened before that is told why, not that the term has started. In a
  // break only admins can save it.
  await t.db.insert(admins).values({ memberId: ids.olive });
  expect(await untick(ids.historian)).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      fromTermId: [
        "This changed after you opened it. The term before Fall 2027 was deleted, so nothing carries over. Your choices weren't saved.",
      ],
    },
  });
});

it("tells the officers of a term that started without a review, who can change settings only from midnight", async () => {
  const [settings] = await t.db
    .select()
    .from(roles)
    .where(eq(roles.name, "Runs settings"));
  await t.db.insert(grants).values({
    roleId: settings.id,
    termId: ids.spring,
    positionId: ids.historian,
  });
  const [admin, plain] = await t.db
    .insert(members)
    .values([
      { firstName: "Ada", lastName: "Reyes" },
      { firstName: "Sam", lastName: "Lee" },
    ])
    .returning();
  await t.db.insert(admins).values({ memberId: admin.id });
  // In the break, when only admins have their permissions.
  await start();
  const told = await t.db.select().from(notifications);
  expect(told.map((n) => [n.kind, n.memberId]).sort()).toEqual(
    [
      ["term-started-unreviewed", admin.id],
      ["term-started-unreviewed", ids.maya],
    ].sort(),
  );
  expect(told.map((n) => n.memberId)).not.toContain(plain.id);
});

it("says at home that a term starts empty because the one it would copy is gone, before and after its first day", async () => {
  const fall = async () =>
    (await termsToReady(t.db)).find((r) => r.id === ids.fall);
  pinClock(new Date("2027-08-10T19:00:00Z"));
  expect((await fall())?.nothingToCopy).toBeNull();
  await t.db
    .insert(chapterSettings)
    .values({ name: "lastTerm", value: crypto.randomUUID() })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: crypto.randomUUID() },
    });
  expect(await fall()).toMatchObject({
    nothingToCopy: "source-deleted",
    unreviewed: false,
  });
  await start();
  pinClock(new Date("2027-08-24T19:00:00Z"));
  expect(await fall()).toMatchObject({
    nothingToCopy: "source-deleted",
    started: true,
  });
});

it("says when no term before it has anything to carry over, before and once its night comes", async () => {
  for (const table of [grants, positionHolders, memberAccountTypes]) {
    await t.db.delete(table);
  }
  await t.db
    .delete(chapterSettings)
    .where(eq(chapterSettings.name, "lastTerm"));
  const alone = { state: "left-alone", because: "first" };
  expect(await loadTermReview(t.db, ids.fall)).toMatchObject(alone);
  expect((await loadReviewRows(t.db)).get(ids.fall)?.state).toBe("left-alone");
  // And at home, while its officers can't work.
  pinClock(new Date("2027-08-10T19:00:00Z"));
  const home = (await termsToReady(t.db)).find((r) => r.id === ids.fall);
  expect(home).toMatchObject({ nothingToCopy: "first", unreviewed: false });
  await start();
  const [row] = await t.db.select().from(termStarts);
  expect(row.leftAloneBecause).toBe("first");
  // The row on Terms opens this page, so it's still there afterwards.
  expect(await loadTermReview(t.db, ids.fall)).toMatchObject(alone);
  expect((await loadReviewRows(t.db)).get(ids.fall)?.state).toBe("left-alone");
});

it("doesn't tell whoever started the term themselves, only the others", async () => {
  const [ada] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Reyes" })
    .returning();
  await t.db
    .insert(admins)
    .values([{ memberId: ada.id }, { memberId: ids.olive }]);
  // In the break, so making it current starts all of it.
  pinClock(new Date("2027-06-10T19:00:00Z"));
  expect(
    await updateTerm(
      t.db,
      { memberId: ids.olive },
      {
        termId: ids.fall,
        isCurrent: true,
        replaces: ids.spring,
        starts: true,
      },
    ),
  ).toMatchObject({ ok: true });
  const told = await t.db.select().from(notifications);
  expect(told.map((n) => [n.kind, n.memberId])).toEqual([
    ["term-started-unreviewed", ada.id],
  ]);
});

it("refuses to start a term by making it current until that's agreed to, whether or not one is current", async () => {
  const makeCurrent = (more: { replaces?: string; starts?: boolean }) =>
    updateTerm(
      t.db,
      { memberId: ids.olive },
      { termId: ids.fall, isCurrent: true, ...more },
    );
  const asks = {
    ok: false,
    error: "invalid-input",
    fieldErrors: { starts: ["Fall 2027 would start as soon as you save."] },
  };
  const fall = async () => {
    const [term] = await t.db
      .select()
      .from(terms)
      .where(eq(terms.id, ids.fall));
    const [row] = await t.db.select().from(termStarts);
    return [term.isCurrent, row.carriedAt !== null];
  };
  // An admin opened the page while Spring ran, and saves in the break.
  await t.db.insert(admins).values({ memberId: ids.olive });
  pinClock(new Date("2027-06-10T19:00:00Z"));
  expect(await makeCurrent({ replaces: ids.spring })).toEqual(asks);
  expect(await fall()).toEqual([false, false]);
  await t.db.update(terms).set({ isCurrent: false });
  expect(await makeCurrent({})).toEqual(asks);
  expect(await fall()).toEqual([false, false]);
  expect(await makeCurrent({ starts: true })).toMatchObject({ ok: true });
  expect(await fall()).toEqual([true, true]);
});

it("doesn't tell someone who loses the settings at midnight that the next term started", async () => {
  const [ada] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Reyes" })
    .returning();
  await t.db.insert(admins).values({ memberId: ada.id });
  // Spring runs until the day before, and Olive's own role starts unticked.
  await t.db
    .update(terms)
    .set({ endsOn: "2027-08-22" })
    .where(eq(terms.id, ids.spring));
  await start();
  const told = await t.db.select().from(notifications);
  expect(told.map((n) => n.memberId)).toEqual([ada.id]);
});

it("doesn't push that a term started once the switch has been turned off overnight", async () => {
  // Only someone who has joined gets a push.
  const [account] = await t.db
    .insert(accounts)
    .values({ id: "ada", name: "Ada Reyes", email: "ada@example.test" })
    .returning();
  const [ada] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Reyes", accountId: account.id })
    .returning();
  await t.db.insert(admins).values({ memberId: ada.id });
  await t.db.insert(pushSubscriptions).values({
    memberId: ada.id,
    endpoint: "https://push.example.test/ada",
    p256dh: "key",
    auth: "auth",
  });
  await start();
  const [notice] = await t.db.select().from(notifications);
  const sent: unknown[] = [];
  const push = async () => {
    clearSwitchCache();
    await createPushHandler(async (to) => sent.push(to))({
      payload: { notificationId: notice.id },
      step: async (_name, run) => void (await run()),
      db: t.db,
    });
  };
  process.env.APP_SWITCHES = "on except start-a-term";
  await push();
  expect(sent).toEqual([]);
  process.env.APP_SWITCHES = "on";
  await push();
  expect(sent).toHaveLength(1);
});

it("doesn't count a review saved for one term once another is the one carried over", async () => {
  expect(await untick(ids.historian)).toMatchObject({ ok: true });
  const reviewed = async () =>
    (await loadReviewRows(t.db)).get(ids.fall)!.reviewed;
  expect(await reviewed()).toMatchObject({ by: "Olive Park" });
  const [summer] = await t.db
    .insert(terms)
    .values({
      name: "Summer 2027",
      startsOn: "2027-06-01",
      endsOn: "2027-08-01",
    })
    .returning();
  const [active] = await t.db.select().from(accountTypes);
  await t.db.insert(memberAccountTypes).values({
    memberId: ids.maya,
    termId: summer.id,
    accountTypeId: active.id,
  });
  await t.db
    .insert(chapterSettings)
    .values({ name: "lastTerm", value: summer.id })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: summer.id },
    });
  pinClock(new Date("2027-08-10T19:00:00Z"));
  expect(await reviewed()).toBeNull();
  // Officers are asked again at home, and told if nobody does.
  const home = (await termsToReady(t.db)).find((r) => r.id === ids.fall);
  expect(home?.unreviewed).toBe(true);
  await t.db.insert(admins).values({ memberId: ids.olive });
  await start();
  expect(await t.db.select().from(notifications)).toMatchObject([
    { kind: "term-started-unreviewed", memberId: ids.olive },
  ]);
  expect(await reviewed()).toBeNull();
  // So the record says nobody reviewed it, and names no one's choices.
  expect(await record()).toMatchObject({
    from: { name: "Summer 2027" },
    reviewed: null,
  });
});

it("doesn't count a review whose term was deleted since", async () => {
  expect(await untick(ids.historian)).toMatchObject({ ok: true });
  const reviewed = async () =>
    (await loadReviewRows(t.db)).get(ids.fall)!.reviewed;
  expect(await reviewed()).not.toBeNull();
  // Deleting the term it was saved for leaves the column blank.
  await t.db.update(termStarts).set({ reviewedFromTermId: null });
  expect(await reviewed()).toBeNull();
  // Its page agrees, and a page opened before that save still can't undo it.
  const page = await record();
  expect(page).toMatchObject({ reviewed: null, reviewedFrom: null });
  expect(await untick(ids.historian)).toMatchObject({
    ok: false,
    fieldErrors: { seenReviewedAt: [expect.stringContaining("Olive Park")] },
  });
  expect(
    await reviewStart(
      t.db,
      { memberId: ids.olive },
      {
        termId: ids.fall,
        seenReviewedAt: page.saved!.at.toISOString(),
        choices: [],
      },
    ),
  ).toMatchObject({ ok: true });
});

it("doesn't call a term reviewed once another is added before it", async () => {
  expect(await untick(ids.historian)).toMatchObject({ ok: true });
  // Summer comes first now, so it's Summer that Fall will carry over.
  await t.db.insert(terms).values({
    name: "Summer 2027",
    startsOn: "2027-06-01",
    endsOn: "2027-08-01",
  });
  expect((await loadReviewRows(t.db)).get(ids.fall)).toMatchObject({
    from: "Summer 2027",
    reviewed: null,
  });
});

/** The terms' settled rows and what HQ remembers, as before any of this was on. */
async function neverSwitchedOn() {
  await t.db.delete(termStarts);
  await t.db
    .delete(chapterSettings)
    .where(eq(chapterSettings.name, "lastTerm"));
  for (const table of [grants, positionHolders, memberAccountTypes]) {
    await t.db.delete(table);
  }
}
const inQuestion = async (id: string) =>
  (await termsAtSwitchOn(t.db)).find((s) => s.id === id)!;
const settle = (carry: string[], leave: string[] = []) =>
  t.db.transaction((tx) => settleTermsAtSwitchOn(tx, { carry, leave }));
const leftAlone = async (id: string) => {
  const [row] = await t.db
    .select()
    .from(termStarts)
    .where(eq(termStarts.termId, id));
  return row.leftAloneBecause;
};

it("offers a term with nothing to carry over yet like any other, and decides on its night", async () => {
  await neverSwitchedOn();
  expect(await inQuestion(ids.fall)).toMatchObject({
    what: "choose",
    because: null,
    nothingYet: "first",
    from: null,
    ticked: true,
  });
  await settle([ids.fall]);
  expect(await leftAlone(ids.fall)).toBeNull();
  // Spring is filled in by hand after that, so Fall carries it over after all.
  const [active] = await t.db.select().from(accountTypes);
  await t.db.insert(memberAccountTypes).values({
    memberId: ids.maya,
    termId: ids.spring,
    accountTypeId: active.id,
  });
  await start();
  expect((await loadReviewRows(t.db)).get(ids.fall)).toMatchObject({
    from: "Spring 2027",
    state: "started",
  });
});

it("leaves it alone when someone unticks it, or when its night comes with still nothing to copy", async () => {
  await neverSwitchedOn();
  await settle([], [ids.fall]);
  expect(await leftAlone(ids.fall)).toBe("chosen");
  await neverSwitchedOn();
  await settle([ids.fall]);
  await start();
  expect(await leftAlone(ids.fall)).toBe("first");
});

it("unticks one with nothing to carry over yet that starts within 7 days", async () => {
  await neverSwitchedOn();
  pinClock(new Date("2027-08-17T19:00:00Z"));
  expect(await inQuestion(ids.fall)).toMatchObject({
    nothingYet: "first",
    ticked: false,
  });
});

it("offers a chapter's only term too", async () => {
  await neverSwitchedOn();
  await t.db.delete(terms).where(ne(terms.id, ids.fall));
  expect(await inQuestion(ids.fall)).toMatchObject({
    what: "choose",
    nothingYet: "first",
  });
  await settle([ids.fall]);
  expect(await leftAlone(ids.fall)).toBeNull();
});

it("doesn't give up on one when the switch goes on again, or on one added while it was off", async () => {
  await t.db
    .insert(chapterSettings)
    .values({ name: "lastTerm", value: crypto.randomUUID() })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: crypto.randomUUID() },
    });
  pinClock(new Date("2027-06-10T19:00:00Z"));
  const yet = { what: "carry", because: null, nothingYet: "source-deleted" };
  expect(await inQuestion(ids.fall)).toMatchObject(yet);
  await settle([]);
  expect(await leftAlone(ids.fall)).toBeNull();
  // Fall is over, and the next one was added while HQ wasn't doing this.
  pinClock(new Date("2028-06-10T19:00:00Z"));
  const [added] = await t.db
    .insert(terms)
    .values({
      name: "Fall 2028",
      startsOn: "2028-08-21",
      endsOn: "2028-12-15",
    })
    .returning();
  expect(await inQuestion(added.id)).toMatchObject(yet);
  await settle([]);
  expect(await leftAlone(added.id)).toBeNull();
});

it("names a position with its group where two share a name and the group doesn't show", async () => {
  const [service] = await t.db
    .insert(groups)
    .values({ name: "Service Committee" })
    .returning();
  await t.db
    .insert(positions)
    .values({ groupId: service.id, name: "President" });
  const shown = async () => {
    const { grants: given, empty } = await record();
    return [given.map((g) => g.holder.name), empty];
  };
  const names = ["President (Executive Board)", "Olive Park"];
  expect(await shown()).toEqual([names, ["President (Service Committee)"]]);
  await start();
  expect(await shown()).toEqual([names, []]);
});

it("doesn't settle the terms when one's first day changed while the question was open", async () => {
  await neverSwitchedOn();
  const settleSeen = (firstDays: Record<string, string>) =>
    t.db.transaction((tx) =>
      settleTermsAtSwitchOn(tx, { carry: [ids.fall], leave: [], firstDays }),
    );
  const seen = Object.fromEntries(
    (await termsAtSwitchOn(t.db)).map((s) => [s.id, s.startsOn]),
  );
  await t.db
    .update(terms)
    .set({ startsOn: "2027-08-30" })
    .where(eq(terms.id, ids.fall));
  await expect(settleSeen(seen)).rejects.toMatchObject({ field: "terms" });
  expect(await t.db.select().from(termStarts)).toEqual([]);
  await settleSeen({ ...seen, [ids.fall]: "2027-08-30" });
  expect(await leftAlone(ids.fall)).toBeNull();
});
