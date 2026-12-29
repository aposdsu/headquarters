import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  changeTermDates,
  createTerm,
  readDatesRefusal,
  updateTerm,
} from "@/server/actions/terms.ts";
import { addHolders } from "@/server/actions/groups.ts";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import { getChapterSettings } from "@/server/chapter-settings.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  featureSwitches,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  positionTransitions,
  rolePermissions,
  roles,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// A term's dates decide when its positions and roles count. Changing them so
// that someone else can or can't change permissions takes someone who can.

const REFUSED = {
  ok: false,
  error: "invalid-input",
  fieldErrors: {
    "": [
      "Only someone who can change permissions can save these dates, because they change who else can.\nAsk an admin to do it.",
    ],
  },
};
const ok = { ok: true };

let t: Awaited<ReturnType<typeof createTestDb>>;
let w: Awaited<ReturnType<typeof world>>;
let saved: string | undefined;
beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "chapter-setup", state: "everyone" });
  w = await world();
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

/** This term, and an ended one whose Head could change permissions. */
async function world() {
  const { db } = t;
  const [fall, spring] = await db
    .insert(terms)
    .values([
      { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-14" },
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
    ])
    .returning();
  const [ada, olive, lou] = await db
    .insert(members)
    .values(
      ["Ada", "Olive", "Lou"].map((firstName) => ({
        firstName,
        lastName: "Lee",
      })),
    )
    .returning();
  await db.insert(admins).values({ memberId: ada!.id });
  const [group] = await db.insert(groups).values({ name: "Board" }).returning();
  const [head] = await db
    .insert(positions)
    .values({ groupId: group!.id, name: "Head" })
    .returning();
  const [giving, keeping] = await db
    .insert(roles)
    .values([{ name: "Gives permissions" }, { name: "Keeps terms" }])
    .returning();
  await db.insert(rolePermissions).values([
    { roleId: giving!.id, permission: "change-permissions" },
    { roleId: keeping!.id, permission: "change-term-dates" },
    { roleId: keeping!.id, permission: "change-chapter-settings" },
  ]);
  await db.insert(grants).values([
    { roleId: giving!.id, termId: fall!.id, positionId: head!.id },
    { roleId: keeping!.id, termId: spring!.id, memberId: olive!.id },
  ]);
  await db
    .insert(positionHolders)
    .values({ positionId: head!.id, termId: fall!.id, memberId: lou!.id });
  return {
    fall: fall!.id,
    spring: spring!.id,
    head: head!.id,
    giving: giving!.id,
    admin: { memberId: ada!.id },
    officer: { memberId: olive!.id },
    lou: lou!.id,
  };
}

const dates = (
  by: { memberId: string },
  termId: string,
  startsOn: string,
  endsOn: string,
) => changeTermDates(t.db, by, { termId, startsOn, endsOn, confirmed: true });

const louGivesThisTerm = () =>
  t.db
    .insert(grants)
    .values({ roleId: w.giving, termId: w.spring, memberId: w.lou });

it("takes someone who can change permissions to bring back an ended term that lets anyone", async () => {
  expect(
    await dates(w.officer, w.spring, "2027-01-19", "2027-02-10"),
  ).toMatchObject(ok);
  const tomorrow = [w.fall, "2027-02-11", "2027-05-14"] as const;
  expect(await dates(w.officer, ...tomorrow)).toEqual(REFUSED);
  pinClock(new Date("2027-02-11T20:00:00Z"));
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(false);

  expect(await dates(w.admin, ...tomorrow)).toMatchObject(ok);
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(true);
});

it("counts whoever was added to an ended term's record once the term comes back, and takes someone who can to do it", async () => {
  await t.db.delete(positionHolders);
  const change = { positionId: w.head, termId: w.fall, memberIds: [w.lou] };
  await addHolders(t.db, w.admin, change);
  await dates(w.admin, w.spring, "2027-01-19", "2027-02-10");
  const back = [w.fall, "2027-02-11", "2027-05-14"] as const;
  expect(await dates(w.officer, ...back)).toEqual(REFUSED);
  pinClock(new Date("2027-02-11T20:00:00Z"));
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(false);
  expect(await dates(w.admin, ...back)).toMatchObject(ok);
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(true);
});

it("takes someone who can to end a term that lets anyone, or move it off today", async () => {
  await louGivesThisTerm();
  for (const [startsOn, endsOn] of [
    ["2027-01-19", "2027-02-09"],
    ["2027-02-11", "2027-05-14"],
    // Still ahead, and sooner.
    ["2027-01-19", "2027-05-13"],
  ] as const) {
    expect(await dates(w.officer, w.spring, startsOn, endsOn)).toEqual(REFUSED);
    expect(await dates(w.admin, w.spring, startsOn, endsOn)).toMatchObject(ok);
    await dates(w.admin, w.spring, "2027-01-19", "2027-05-14");
  }
});

it("leaves every other change of terms to whoever had it", async () => {
  await louGivesThisTerm();
  // This term still covers today.
  expect(
    await dates(w.officer, w.spring, "2027-01-12", "2027-05-21"),
  ).toMatchObject(ok);
  const made = await createTerm(t.db, w.officer, {
    name: "Fall 2027",
    startsOn: "2027-08-23",
    endsOn: "2027-12-14",
  });
  if (!made.ok) throw new Error(made.error);
  await t.db.insert(grants).values({
    roleId: w.giving,
    termId: made.data.id,
    memberId: w.lou,
  });
  expect(
    await dates(w.officer, made.data.id, "2027-08-30", "2027-12-17"),
  ).toMatchObject(ok);
  expect(
    await updateTerm(t.db, w.officer, {
      termId: made.data.id,
      name: "Autumn 2027",
      isCurrent: true,
      replaces: w.spring,
    }),
  ).toMatchObject(ok);
  // An ended term that lets nobody.
  await t.db.delete(grants).where(eq(grants.termId, w.fall));
  expect(
    await dates(w.officer, w.fall, "2028-01-18", "2028-05-12"),
  ).toMatchObject(ok);
});

it("refuses before it asks about today, and says so without saving", async () => {
  await louGivesThisTerm();
  const later = {
    termId: w.spring,
    startsOn: "2027-02-11",
    endsOn: "2027-05-14",
  };
  expect(await changeTermDates(t.db, w.officer, later)).toEqual(REFUSED);
  expect(await readDatesRefusal(t.db, w.officer, later)).toEqual({
    ok: true,
    data: REFUSED.fieldErrors[""][0],
  });
  for (const [by, change] of [
    [w.admin, later],
    [w.officer, { ...later, startsOn: "2027-01-19", endsOn: "2027-05-21" }],
    // The save says what's wrong with these.
    [w.officer, { ...later, endsOn: "2026-01-01" }],
  ] as const) {
    expect(await readDatesRefusal(t.db, by, change)).toEqual({
      ok: true,
      data: null,
    });
  }
  const [spring] = await t.db
    .select()
    .from(terms)
    .where(eq(terms.id, w.spring));
  expect(spring).toMatchObject({
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
  });
  expect(await changeTermDates(t.db, w.admin, later)).toMatchObject({
    fieldErrors: { confirmed: [expect.any(String)] },
  });
});

const zone = (by: { memberId: string }, timeZone: string) =>
  changeChapterSettings(t.db, by, { timeZone });
/** It's a day later there than in UTC. */
const AHEAD = "Pacific/Auckland";
const zoneRefused = (name: string) => ({
  ...REFUSED,
  fieldErrors: {
    "": [
      `Only someone who can change permissions can choose ${name} now, because it's a different day there and that changes who else can.\nAsk an admin to do it.`,
    ],
  },
});

it("compares who can when the time zone moves today into another term", async () => {
  expect(await zone(w.officer, AHEAD)).toMatchObject(ok);
  expect(
    await dates(w.officer, w.spring, "2027-02-11", "2027-05-14"),
  ).toMatchObject(ok);
  expect(
    await dates(w.officer, w.fall, "2027-01-20", "2027-02-10"),
  ).toMatchObject(ok);
  expect(await zone(w.officer, "UTC")).toEqual(zoneRefused("UTC"));
  expect((await getChapterSettings(t.db)).timeZone).toBe(AHEAD);
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(false);

  expect(await zone(w.admin, "UTC")).toMatchObject(ok);
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(true);
});

it("compares who can when the time zone alone ends a term", async () => {
  await dates(w.admin, w.spring, "2027-01-19", "2027-02-10");
  expect(await zone(w.officer, "America/Los_Angeles")).toMatchObject(ok);
  await louGivesThisTerm();
  expect(await zone(w.officer, AHEAD)).toEqual(zoneRefused("Auckland"));
  expect(await zone(w.officer, "America/New_York")).toMatchObject(ok);
  expect(await zone(w.admin, AHEAD)).toMatchObject(ok);
});

it("names a US time zone as its own list does", async () => {
  // Midday in Hawaii is still the last day; just after midnight UTC isn't.
  pinClock(new Date("2027-02-11T03:00:00Z"));
  await dates(w.admin, w.spring, "2027-02-11", "2027-05-14");
  await louGivesThisTerm();
  expect(await zone(w.officer, "Pacific/Honolulu")).toEqual(
    zoneRefused("Hawaii time"),
  );
});

it("counts whoever is only on the record of a term the time zone brings back", async () => {
  await zone(w.admin, AHEAD);
  await dates(w.admin, w.spring, "2027-02-11", "2027-05-14");
  await dates(w.admin, w.fall, "2027-01-20", "2027-02-10");
  await t.db.update(positionHolders).set({ recordOnly: true });
  expect(await zone(w.officer, "UTC")).toEqual(zoneRefused("UTC"));
  expect(await zone(w.admin, "UTC")).toMatchObject(ok);
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(true);
});

it("compares who can when the time zone starts a term", async () => {
  await dates(w.admin, w.spring, "2027-01-19", "2027-02-10");
  const made = await createTerm(t.db, w.admin, {
    name: "Next",
    startsOn: "2027-02-11",
    endsOn: "2027-05-14",
  });
  if (!made.ok) throw new Error(made.error);
  await t.db
    .insert(grants)
    .values({ roleId: w.giving, termId: made.data.id, memberId: w.lou });
  expect(await zone(w.officer, AHEAD)).toEqual(zoneRefused("Auckland"));
  expect(await zone(w.officer, "America/Los_Angeles")).toMatchObject(ok);
  expect(await zone(w.admin, AHEAD)).toMatchObject(ok);
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(true);
});

it("lets the first admin set the time zone before there's a term", async () => {
  const fresh = await createTestDb();
  try {
    const [first] = await fresh.db
      .insert(members)
      .values({ firstName: "Ada", lastName: "Lee" })
      .returning();
    await fresh.db.insert(admins).values({ memberId: first!.id });
    expect(
      await changeChapterSettings(
        fresh.db,
        { memberId: first!.id },
        { timeZone: "America/Los_Angeles" },
      ),
    ).toMatchObject(ok);
  } finally {
    await fresh.close();
  }
});

it("counts an earlier last day for next term's holders of a position already handed over", async () => {
  // Head lets its holders this term, and next term's have taken over already.
  await t.db
    .insert(grants)
    .values({ roleId: w.giving, termId: w.spring, positionId: w.head });
  const [next] = await t.db
    .insert(terms)
    .values({ name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-14" })
    .returning();
  await t.db
    .insert(positionHolders)
    .values({ positionId: w.head, termId: next!.id, memberId: w.lou });
  const [task] = await t.db
    .insert(tasks)
    .values({
      title: "Hand over Head",
      termId: w.spring,
      dueOn: "2027-05-14",
      how: "transition",
    })
    .returning();
  await t.db.insert(positionTransitions).values({
    positionId: w.head,
    fromTermId: w.spring,
    toTermId: next!.id,
    taskId: task!.id,
    completedAt: new Date("2027-02-09T20:00:00Z"),
  });
  expect(can(await loadAccess(t.db, w.lou), "change-permissions")).toBe(true);
  const sooner = [w.spring, "2027-01-19", "2027-05-01"] as const;
  expect(await dates(w.officer, ...sooner)).toEqual(REFUSED);
  expect(
    await dates(w.officer, w.spring, "2027-01-19", "2027-05-21"),
  ).toMatchObject(ok);
  expect(await dates(w.admin, ...sooner)).toMatchObject(ok);
});

/** "Start a new term" is on, so the next term carries over the one before it. */
const carriesOver = async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "start-a-term", state: "everyone" });
  clearSwitchCache();
};

it("lets an officer add next term when this one lets anyone change permissions", async () => {
  await carriesOver();
  await louGivesThisTerm();
  await t.db.insert(grants).values({
    roleId: w.giving,
    termId: w.spring,
    positionId: w.head,
  });
  const later = { name: "Next", startsOn: "2027-08-23", endsOn: "2027-12-14" };
  const made = await createTerm(t.db, w.officer, later);
  if (!made.ok) throw new Error(made.error);
  expect(
    await dates(w.officer, made.data.id, "2027-08-30", "2027-12-17"),
  ).toMatchObject(ok);
  expect(
    await dates(w.officer, w.spring, "2027-01-19", "2027-05-21"),
  ).toMatchObject(ok);
});
