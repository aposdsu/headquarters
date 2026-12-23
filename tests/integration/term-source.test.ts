import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { addHolders, removeHolder } from "@/server/actions/groups.ts";
import {
  changeTermDates,
  createTerm,
  deleteTerm,
  updateTerm,
} from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  chapterSettings,
  featureSwitches,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
  termStarts,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { termToCopy } from "@/server/term-source.ts";
import { startDueTerms } from "@/server/term-start.ts";
import { createTestDb } from "../support/db.ts";

// Which term a new one carries over: the one that includes today, or in a
// break the last one with records that did, whatever the dates say by then.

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
  await t.db.insert(featureSwitches).values(
    ["chapter-setup", "groups-and-positions", "start-a-term"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  w = await world();
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

/**
 * An ended term whose Head, Lou, could change permissions, and this one, which
 * HQ started from it and where only an admin can.
 */
async function world() {
  const { db } = t;
  const [old, spring] = await db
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
  await db.insert(termStarts).values({
    termId: spring!.id,
    settledAt: new Date("2026-12-01T20:00:00Z"),
    carriedAt: new Date("2027-01-19T07:45:00Z"),
    fromTermId: old!.id,
  });
  const [ada, olive, lou, pat] = await db
    .insert(members)
    .values(
      ["Ada", "Olive", "Lou", "Pat"].map((firstName) => ({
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
  await db
    .insert(rolePermissions)
    .values([
      { roleId: giving!.id, permission: "change-permissions" },
      ...[
        "change-term-dates",
        "change-chapter-settings",
        "manage-groups-and-positions",
      ].map((permission) => ({ roleId: keeping!.id, permission })),
    ]);
  await db.insert(grants).values([
    { roleId: giving!.id, termId: old!.id, positionId: head!.id },
    { roleId: keeping!.id, termId: spring!.id, memberId: olive!.id },
  ]);
  await db
    .insert(positionHolders)
    .values({ positionId: head!.id, termId: old!.id, memberId: lou!.id });
  return {
    old: old!.id,
    spring: spring!.id,
    head: head!.id,
    giving: giving!.id,
    keeping: keeping!.id,
    admin: { memberId: ada!.id },
    officer: { memberId: olive!.id },
    lou: lou!.id,
    pat: pat!.id,
  };
}

type Dates = readonly [startsOn: string, endsOn: string];
const NEXT: Dates = ["2027-02-11", "2027-03-31"];
const FALL: Dates = ["2027-08-23", "2027-12-14"];
const LATER: Dates = ["2028-01-18", "2028-05-12"];

const move = async (
  termId: string,
  [startsOn, endsOn]: Dates,
  by = w.officer,
) =>
  expect(
    await changeTermDates(t.db, by, {
      termId,
      startsOn,
      endsOn,
      confirmed: true,
    }),
  ).toMatchObject(ok);

async function add(
  name: string,
  [startsOn, endsOn]: Dates,
  by = w.officer,
): Promise<string> {
  const made = await createTerm(t.db, by, {
    name,
    startsOn,
    endsOn,
    // Agreed to, for one that starts as soon as it's added.
    starts: true,
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id;
}

/** The morning's daily check on this day. */
async function morning(day: string) {
  pinClock(new Date(`${day}T14:00:00Z`));
  await startDueTerms({ db: t.db } as Parameters<typeof startDueTerms>[0]);
}

const startOf = async (termId: string) =>
  (
    await t.db.select().from(termStarts).where(eq(termStarts.termId, termId))
  )[0];
const changesPermissions = async (memberId: string) =>
  can(await loadAccess(t.db, memberId), "change-permissions");
const headGives = (termId: string) =>
  t.db.insert(grants).values({ roleId: w.giving, termId, positionId: w.head });

const turn = (state: "off" | "everyone") =>
  t.db
    .update(featureSwitches)
    .set({ state })
    .where(eq(featureSwitches.name, "start-a-term"));
/** HQ is to carry this one over, and hasn't. */
const notStarted = (termId: string) =>
  t.db
    .update(termStarts)
    .set({ carriedAt: null, fromTermId: null })
    .where(eq(termStarts.termId, termId));
const remember = (termId: string) =>
  t.db.insert(chapterSettings).values({ name: "lastTerm", value: termId });

describe("The term a new one carries over", () => {
  const BEFORE_OLD: Dates = ["2026-01-20", "2026-05-15"];
  for (const [what, next, to] of [
    ["before the old one, with the next ahead", FALL, BEFORE_OLD],
    ["after the next one, which is ahead", FALL, LATER],
    ["before the old one, after this one ends", NEXT, BEFORE_OLD],
    [
      "after the next one, after this one ends",
      NEXT,
      ["2027-04-05", "2027-05-14"],
    ],
  ] as [string, Dates, Dates][]) {
    it(`stays this one when it's moved ${what}`, async () => {
      if (next === NEXT) await move(w.spring, ["2027-01-19", "2027-02-10"]);
      const id = await add("Next", next);
      await move(w.spring, to);
      await morning(next[0]);
      expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
      expect(await changesPermissions(w.lou)).toBe(false);
    });
  }

  it("stays this one when a new time zone makes it a day later", async () => {
    await move(w.spring, ["2027-01-19", "2027-02-10"]);
    const id = await add("Next", NEXT);
    expect(
      await changeChapterSettings(t.db, w.officer, {
        timeZone: "Pacific/Auckland",
      }),
    ).toMatchObject(ok);
    await morning("2027-02-11");
    expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
    expect(await changesPermissions(w.lou)).toBe(false);
  });

  it("is the last one that ran, through a break", async () => {
    const id = await add("Next", FALL);
    await morning("2027-05-14");
    await morning("2027-06-20");
    await morning(FALL[0]);
    expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
  });

  it("follows the order two terms ahead run in, once they've swapped", async () => {
    // Carried over, unlike a role given to one person.
    await t.db
      .insert(grants)
      .values({ roleId: w.keeping, termId: w.spring, positionId: w.head });
    const first = await add("One", FALL);
    const second = await add("Two", LATER);
    await move(first, ["2029-01-16", "2029-05-11"]);
    await move(second, FALL);
    await move(first, LATER);
    await morning(FALL[0]);
    await morning("2027-09-01");
    await morning(LATER[0]);
    expect(await startOf(second)).toMatchObject({ fromTermId: w.spring });
    expect(await startOf(first)).toMatchObject({ fromTermId: second });
  });

  it("is one added in between, with whoever was taken out of it since", async () => {
    await headGives(w.spring);
    const holder = { positionId: w.head, memberId: w.lou };
    await t.db.insert(positionHolders).values({ ...holder, termId: w.spring });
    const later = await add("Later", LATER);
    const between = await add("Between", FALL);
    await morning(FALL[0]);
    expect(await changesPermissions(w.lou)).toBe(true);
    expect(
      await removeHolder(t.db, w.admin, { ...holder, termId: between }),
    ).toMatchObject(ok);
    await morning("2027-09-01");
    await morning(LATER[0]);
    expect(await startOf(later)).toMatchObject({ fromTermId: between });
    expect(await changesPermissions(w.lou)).toBe(false);
  });

  it("is one that started on its last day", async () => {
    await headGives(w.spring);
    const holder = { positionId: w.head, memberId: w.lou };
    await t.db.insert(positionHolders).values({ ...holder, termId: w.spring });
    const next = await add("Next", FALL, w.admin);
    await morning("2027-05-14");
    pinClock(new Date("2027-06-01T20:00:00Z"));
    const short = await add("Short", ["2027-05-24", "2027-06-01"], w.admin);
    expect(await startOf(short)).toMatchObject({ fromTermId: w.spring });
    expect(
      await removeHolder(t.db, w.admin, { ...holder, termId: short }),
    ).toMatchObject(ok);
    await morning(FALL[0]);
    expect(await startOf(next)).toMatchObject({ fromTermId: short });
    expect(await changesPermissions(w.lou)).toBe(false);
  });

  it("isn't one that ended earlier, for someone named in a later term since", async () => {
    const id = await add("Next", FALL);
    expect(
      await addHolders(t.db, w.officer, {
        positionId: w.head,
        termId: id,
        memberIds: [w.pat],
      }),
    ).toMatchObject(ok);
    await morning(FALL[0]);
    expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
    expect(await changesPermissions(w.pat)).toBe(false);
  });

  it("counts for who may be named in a term that has begun and hasn't started", async () => {
    await headGives(w.spring);
    await move(w.spring, ["2027-01-19", "2027-02-10"], w.admin);
    const id = await add("Next", NEXT, w.admin);
    await t.db
      .insert(grants)
      .values({ roleId: w.keeping, termId: id, memberId: w.officer.memberId });
    pinClock(new Date("2027-02-11T03:00:00Z"));
    const named = { positionId: w.head, termId: id, memberIds: [w.pat] };
    expect(await addHolders(t.db, w.officer, named)).toMatchObject({
      ok: false,
      fieldErrors: {
        "": [expect.stringContaining("Head lets its holders change them")],
      },
    });
    expect(await addHolders(t.db, w.admin, named)).toMatchObject(ok);
  });

  it("is one filled in by hand while HQ started none", async () => {
    await notStarted(w.spring);
    await remember(w.old);
    await turn("off");
    await morning("2027-02-11");
    pinClock(new Date("2027-06-01T20:00:00Z"));
    await turn("everyone");
    const id = await add("Next", FALL, w.admin);
    await morning(FALL[0]);
    expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
    expect(await changesPermissions(w.lou)).toBe(false);
  });

  for (const [when, onAgain, because] of [
    ["in the middle of it", "2027-03-01T20:00:00Z", "began-while-off"],
    ["in the break after it", "2027-06-01T20:00:00Z", "under-way"],
  ] as const) {
    it(`is one filled in by hand while the switch was off, turned on again ${when}`, async () => {
      const save = async (state: "off" | "everyone") =>
        expect(
          await saveSwitchAsSystemAdmin(t.db, { name: "start-a-term", state }),
        ).toMatchObject(ok);
      await notStarted(w.spring);
      await remember(w.old);
      await save("off");
      await morning("2027-02-11");
      pinClock(new Date(onAgain));
      await save("everyone");
      expect(await startOf(w.spring)).toMatchObject({
        leftAloneBecause: because,
        carriedAt: null,
      });
      const id = await add("Next", FALL, w.admin);
      await morning(FALL[0]);
      expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
      expect(await changesPermissions(w.lou)).toBe(false);
    });
  }

  it("is never the new one itself, when it ran by hand and was moved ahead", async () => {
    await notStarted(w.spring);
    await turn("off");
    await morning("2027-02-11");
    await move(w.spring, FALL, w.admin);
    await turn("everyone");
    await morning(FALL[0]);
    expect(await startOf(w.spring)).toMatchObject({
      leftAloneBecause: "began-while-off",
      carriedAt: null,
    });
  });

  it("is one that had nothing to carry over and was filled in by hand", async () => {
    await notStarted(w.spring);
    await t.db.delete(positionHolders);
    await t.db.delete(grants);
    await morning("2027-02-11");
    expect(await startOf(w.spring)).toMatchObject({
      leftAloneBecause: "first",
      carriedAt: null,
    });
    await headGives(w.spring);
    const id = await add("Next", FALL, w.admin);
    await morning(FALL[0]);
    expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
  });

  it("isn't given up on when a term with nothing to carry over is made current early", async () => {
    await t.db.delete(positionHolders);
    await t.db.delete(grants);
    pinClock(new Date("2027-06-01T20:00:00Z"));
    const id = await add("Next", FALL, w.admin);
    expect(
      await updateTerm(t.db, w.admin, {
        termId: id,
        isCurrent: true,
        replaces: w.spring,
      }),
    ).toMatchObject(ok);
    expect(await startOf(id)).toMatchObject({
      leftAloneBecause: null,
      carriedAt: null,
    });
  });

  it("isn't an empty one that was added by mistake and deleted", async () => {
    await morning("2027-02-10");
    await move(w.spring, ["2027-01-19", "2027-02-10"], w.admin);
    await turn("off");
    pinClock(new Date("2027-02-12T20:00:00Z"));
    const mistake = await add("Oops", ["2027-02-12", "2027-02-20"], w.admin);
    await morning("2027-02-13");
    expect(await deleteTerm(t.db, w.admin, { termId: mistake })).toMatchObject(
      ok,
    );
    await turn("everyone");
    const id = await add("Next", ["2027-03-01", "2027-05-14"], w.admin);
    await morning("2027-03-01");
    expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
  });

  it("stays the same one when its records go", async () => {
    const id = await add("Next", FALL);
    await morning("2027-05-14");
    pinClock(new Date("2027-05-20T20:00:00Z"));
    await t.db.delete(grants).where(eq(grants.termId, w.spring));
    expect(await termToCopy(t.db)).toMatchObject({ id: w.spring });
    await morning(FALL[0]);
    expect(await startOf(id)).toMatchObject({ fromTermId: w.spring });
    expect(await changesPermissions(w.lou)).toBe(false);
  });

  it("leaves a new term alone when the one remembered is gone", async () => {
    const id = await add("Next", FALL);
    await morning("2027-05-14");
    pinClock(new Date("2027-06-01T20:00:00Z"));
    await t.db
      .update(chapterSettings)
      .set({ value: randomUUID() })
      .where(eq(chapterSettings.name, "lastTerm"));
    expect(await termToCopy(t.db)).toBe("deleted");
    await morning(FALL[0]);
    expect(await startOf(id)).toMatchObject({
      leftAloneBecause: "source-deleted",
      carriedAt: null,
      fromTermId: null,
    });
    expect(
      await t.db
        .select()
        .from(positionHolders)
        .where(
          and(
            eq(positionHolders.termId, id),
            eq(positionHolders.positionId, w.head),
          ),
        ),
    ).toEqual([]);
  });

  it("is the latest that has begun until HQ remembers one", async () => {
    pinClock(new Date("2027-06-01T20:00:00Z"));
    expect(await termToCopy(t.db)).toMatchObject({ id: w.spring });
  });
});
