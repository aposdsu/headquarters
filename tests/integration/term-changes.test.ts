import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  changeTermDates,
  createTerm,
  deleteTerm,
  termUsage,
  updateTerm,
} from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  auditLog,
  budgets,
  chapterSettings,
  duesTerms,
  featureSwitches,
  fees,
  grants,
  groups,
  lateFees,
  memberAccountTypeChanges,
  memberAccountTypes,
  memberDues,
  members,
  positionHolders,
  positionOverrides,
  positions,
  positionTransitions,
  rolePermissions,
  roles,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { defaultPermissions, PERMISSIONS } from "@/server/permissions/list.ts";
import { finishSetup } from "@/server/actions/setup.ts";
import {
  FINISHED_ROW,
  setupProgress,
  termsToReady,
  TREASURER_ROW,
} from "@/server/setup.ts";
import { createTestDb } from "../support/db.ts";

// Officers' permissions follow a term's dates, and requirements follow the
// current mark, so a change to either must never take them away unasked.

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: Record<
  "fall" | "spring" | "group" | "position" | "admin" | "officer",
  string
>;
let saved: string | undefined;
beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const db = t.db;
  await db
    .insert(featureSwitches)
    .values({ name: "chapter-setup", state: "everyone" });
  const [fall, spring] = await db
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
  const [group] = await db
    .insert(groups)
    .values({ name: "Executive Board" })
    .returning();
  const [position] = await db
    .insert(positions)
    .values({ groupId: group.id, name: "Historian" })
    .returning();
  const [admin, officer] = await db
    .insert(members)
    .values([
      { firstName: "Diego", lastName: "Flores" },
      { firstName: "Maya", lastName: "Chen" },
    ])
    .returning();
  await db.insert(admins).values({ memberId: admin.id });
  await db.insert(positionHolders).values({
    positionId: position.id,
    memberId: officer.id,
    termId: spring.id,
  });
  const [role] = await db.insert(roles).values({ name: "Reports" }).returning();
  await db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "view-reports" });
  await db
    .insert(grants)
    .values({ roleId: role.id, termId: spring.id, positionId: position.id });
  ids = {
    fall: fall.id,
    spring: spring.id,
    group: group.id,
    position: position.id,
    admin: admin.id,
    officer: officer.id,
  };
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
});

const actor = () => ({ memberId: ids.admin });
const term = async (id: string) =>
  (await t.db.select().from(terms).where(eq(terms.id, id)))[0];
const officerSeesReports = async () =>
  can(await loadAccess(t.db, ids.officer), "view-reports");

describe("changing the dates of the term that includes today", () => {
  const leavesToday = [
    ["a later first day", { startsOn: "2027-02-11", endsOn: "2027-05-14" }],
    ["a last day gone by", { startsOn: "2027-01-19", endsOn: "2027-02-09" }],
  ] as const;

  it.each(leavesToday)(
    "asks before %s takes officers' permissions away, and saves nothing",
    async (_, dates) => {
      const before = await term(ids.spring);
      expect(
        await changeTermDates(t.db, actor(), { termId: ids.spring, ...dates }),
      ).toEqual({
        ok: false,
        error: "invalid-input",
        fieldErrors: {
          confirmed: [
            "Spring 2027 won't include today, so officers lose their permissions as soon as you save.",
          ],
        },
      });
      expect(await term(ids.spring)).toEqual(before);
      expect(await officerSeesReports()).toBe(true);
      expect(await t.db.select().from(auditLog)).toEqual([]);
    },
  );

  it.each(leavesToday)("saves %s once confirmed", async (_, dates) => {
    const r = await changeTermDates(t.db, actor(), {
      termId: ids.spring,
      ...dates,
      confirmed: true,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await term(ids.spring)).toMatchObject(dates);
    expect(await officerSeesReports()).toBe(false);
  });

  it("asks when another term is the one marked current", async () => {
    await t.db.update(terms).set({ isCurrent: false });
    await updateTerm(t.db, actor(), { termId: ids.fall, isCurrent: true });
    const r = await changeTermDates(t.db, actor(), {
      termId: ids.spring,
      startsOn: "2027-03-01",
      endsOn: "2027-05-14",
    });
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await officerSeesReports()).toBe(true);
  });

  it("doesn't ask while today stays inside, up to the last day itself, or for a term today isn't in", async () => {
    for (const [termId, startsOn, endsOn] of [
      [ids.spring, "2027-02-10", "2027-05-20"],
      [ids.spring, "2027-01-19", "2027-02-10"],
      [ids.fall, "2026-08-25", "2026-12-11"],
    ]) {
      const r = await changeTermDates(t.db, actor(), {
        termId,
        startsOn,
        endsOn,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect(await officerSeesReports()).toBe(true);
  });
});

describe("the current mark", () => {
  it("can't be taken off the current term, so there's always one", async () => {
    expect(
      await updateTerm(t.db, actor(), {
        termId: ids.spring,
        name: "Spring",
        isCurrent: false,
      }),
    ).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        isCurrent: [
          "To change the current term, open another term and make that one current.",
        ],
      },
    });
    expect(await term(ids.spring)).toMatchObject({
      name: "Spring 2027",
      isCurrent: true,
    });
  });

  it("isn't taken from the term that has it unless that's the one they agreed to replace", async () => {
    const summer = {
      name: "Summer 2027",
      startsOn: "2027-06-01",
      endsOn: "2027-08-14",
      isCurrent: true,
    };
    // Unasked, from a page opened while none was current, then having agreed
    // to replace a term that no longer has it.
    for (const replaces of [undefined, ids.fall]) {
      const refusal = {
        ok: false,
        error: "invalid-input",
        fieldErrors: {
          replaces: [
            "Spring 2027 is the current term, and would stop being current.",
          ],
        },
      };
      expect(await createTerm(t.db, actor(), { ...summer, replaces })).toEqual(
        refusal,
      );
      expect(
        await updateTerm(t.db, actor(), {
          termId: ids.fall,
          name: "Autumn 2026",
          isCurrent: true,
          replaces,
        }),
      ).toEqual(refusal);
    }
    expect(await t.db.select().from(terms)).toHaveLength(2);
    expect((await term(ids.spring)).isCurrent).toBe(true);
    expect((await term(ids.fall)).name).toBe("Fall 2026");

    // Nothing to replace: it's the current one already.
    const again = await updateTerm(t.db, actor(), {
      termId: ids.spring,
      isCurrent: true,
    });
    expect(again.ok, JSON.stringify(again)).toBe(true);
  });

  it("moves to another term, which changes nobody's permissions", async () => {
    const r = await updateTerm(t.db, actor(), {
      termId: ids.fall,
      isCurrent: true,
      replaces: ids.spring,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await term(ids.spring)).isCurrent).toBe(false);
    expect(await officerSeesReports()).toBe(true);
  });
});

describe("setup's Terms step", () => {
  const step = async () =>
    (await setupProgress(t.db)).steps.find((s) => s.key === "terms")!;

  it("is done once a term is marked current", async () => {
    expect(await step()).toMatchObject({
      done: true,
      summary: "Spring 2027 · current",
    });
  });

  it("stays open while none is, naming the term to open: the one today is in, then the next, then the last", async () => {
    await t.db.update(terms).set({ isCurrent: false });
    expect(await step()).toMatchObject({
      done: false,
      summary: null,
      unmarked: { id: ids.spring, name: "Spring 2027" },
    });
    pinClock(new Date("2027-01-05T20:00:00Z"));
    expect((await step()).unmarked?.name).toBe("Spring 2027");
    pinClock(new Date("2027-06-05T20:00:00Z"));
    expect((await step()).unmarked?.name).toBe("Spring 2027");
    pinClock(new Date("2026-09-05T20:00:00Z"));
    expect((await step()).unmarked?.name).toBe("Fall 2026");
  });

  it("says officers wait for the first day of a current term that's still ahead, and nothing once it starts", async () => {
    pinClock(new Date("2027-01-05T20:00:00Z"));
    expect(await officerSeesReports()).toBe(false);
    expect((await step()).note).toBe(
      "Officers can't use their permissions until Jan 19, when this term starts. If it has already started, change its first day.",
    );
    expect((await setupProgress(t.db)).startsLater).toEqual({
      name: "Spring 2027",
      startsOn: "2027-01-19",
    });
    pinClock(new Date("2027-01-19T20:00:00Z"));
    expect(await officerSeesReports()).toBe(true);
    expect((await step()).note).toBeUndefined();
    expect((await setupProgress(t.db)).startsLater).toBeNull();
  });

  it("asks for a term while there are none", async () => {
    await t.db.delete(grants);
    await t.db.delete(positionHolders);
    await t.db.delete(terms);
    const s = await step();
    expect(s.done).toBe(false);
    expect(s.unmarked).toBeUndefined();
  });
});

describe("finishing setup", () => {
  /** The required steps done, with the officer on the executive board. */
  async function ready() {
    const db = t.db;
    await db
      .update(groups)
      .set({ isExecutiveBoard: true })
      .where(eq(groups.id, ids.group));
    await db.insert(chapterSettings).values([
      { name: "name", value: "APO" },
      { name: "timeZone", value: "America/Los_Angeles" },
      { name: TREASURER_ROW, value: ids.position },
    ]);
    await db.insert(accountTypes).values({ name: "Active" });
  }
  const officerCan = async (permission: "create-tasks" | "manage-the-ledger") =>
    can(await loadAccess(t.db, ids.officer), permission);
  const grantedTerms = async () => [
    ...new Set(
      (
        await t.db
          .select()
          .from(grants)
          .innerJoin(roles, eq(roles.id, grants.roleId))
      )
        .filter((g) => g.roles.name !== "Reports")
        .map((g) => g.grants.termId),
    ),
  ];

  const starting = {
    board: defaultPermissions("executive-board"),
    treasurer: defaultPermissions("treasurer"),
  };
  const allOf = (who: keyof typeof starting) => ({
    who,
    all: true,
    admins: false,
    permissions: PERMISSIONS.filter((p) => starting[who].includes(p.name)).map(
      (p) => p.label,
    ),
  });
  const gaps = async () => (await setupProgress(t.db)).gaps;
  let given = 0;
  async function give(
    who: keyof typeof starting,
    to: Omit<typeof grants.$inferInsert, "roleId">,
  ) {
    const [role] = await t.db
      .insert(roles)
      .values({ name: `Given ${++given}` })
      .returning();
    await t.db
      .insert(rolePermissions)
      .values(
        starting[who].map((permission) => ({ roleId: role.id, permission })),
      );
    await t.db.insert(grants).values({ roleId: role.id, ...to });
  }

  it("in a break gives the next term's officers their permissions, from midnight on its first day in the chapter's time zone", async () => {
    await ready();
    // Fall is over but still marked current, and Spring starts on January 1.
    await t.db.update(terms).set({ isCurrent: false });
    await t.db
      .update(terms)
      .set({ isCurrent: true })
      .where(eq(terms.id, ids.fall));
    await t.db
      .update(terms)
      .set({ startsOn: "2027-01-01" })
      .where(eq(terms.id, ids.spring));
    pinClock(new Date("2026-12-22T20:00:00Z"));
    const later = { name: "Spring 2027", startsOn: "2027-01-01" };
    expect((await setupProgress(t.db)).startsLater).toEqual(later);

    const r = await finishSetup(t.db, actor(), {});
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await grantedTerms()).toEqual([ids.spring]);
    expect((await setupProgress(t.db)).startsLater).toEqual(later);

    // Los Angeles is eight hours behind UTC in January.
    pinClock(new Date("2027-01-01T07:59:59Z"));
    expect(await officerCan("create-tasks")).toBe(false);
    pinClock(new Date("2027-01-01T08:00:00Z"));
    expect(await officerCan("create-tasks")).toBe(true);
    expect(await officerCan("manage-the-ledger")).toBe(true);
    expect((await setupProgress(t.db)).startsLater).toBeNull();
  });

  it("stops saying when they start once that term has come and gone", async () => {
    await ready();
    pinClock(new Date("2027-01-05T20:00:00Z"));
    await finishSetup(t.db, actor(), {});
    await t.db.insert(terms).values({
      name: "Summer 2027",
      startsOn: "2027-06-01",
      endsOn: "2027-08-14",
    });
    pinClock(new Date("2027-05-20T20:00:00Z"));
    const progress = await setupProgress(t.db);
    expect(progress.startsLater).toBeNull();
    // Roles and holders are given a term at a time, and Summer has neither.
    expect(progress.gaps).toEqual([
      {
        id: expect.any(String),
        name: "Summer 2027",
        soon: true,
        nobody: ["board", "treasurer"],
        missing: [allOf("board"), allOf("treasurer")],
      },
    ]);
  });

  it("names the term that was given the starting roles, not one added since that starts sooner", async () => {
    await ready();
    pinClock(new Date("2027-01-02T20:00:00Z"));
    expect(await gaps()).toEqual([]);
    await finishSetup(t.db, actor(), {});
    expect(await gaps()).toEqual([]);
    const [winter] = await t.db
      .insert(terms)
      .values({
        name: "Winter 2027",
        startsOn: "2027-01-04",
        endsOn: "2027-01-15",
      })
      .returning();

    expect(await setupProgress(t.db)).toMatchObject({
      startsLater: { name: "Spring 2027", startsOn: "2027-01-19" },
      gaps: [{ id: winter.id, missing: [allOf("board"), allOf("treasurer")] }],
    });
  });

  /** As finishing in a break used to leave it: every role is Fall's. */
  async function finishedForFall() {
    await ready();
    await t.db.delete(grants);
    await t.db
      .insert(chapterSettings)
      .values({ name: FINISHED_ROW, value: "2026-12-22T20:00:00.000Z" });
    pinClock(new Date("2026-12-23T20:00:00Z"));
    await give("board", { termId: ids.fall, groupId: ids.group });
    await give("treasurer", { termId: ids.fall, positionId: ids.position });
  }

  it("names whoever has none of their starting permissions next term, one by one, whatever else is given", async () => {
    await finishedForFall();
    const spring = {
      id: ids.spring,
      name: "Spring 2027",
      soon: true,
      nobody: [],
    };
    expect(await setupProgress(t.db)).toMatchObject({
      startsLater: null,
      gaps: [{ ...spring, missing: [allOf("board"), allOf("treasurer")] }],
    });

    // The Treasurer is on the board, so its role reaches them too, but it
    // gives them nothing to do with money.
    await give("board", { termId: ids.spring, groupId: ids.group });
    expect(await gaps()).toEqual([
      { ...spring, missing: [{ ...allOf("treasurer"), all: false }] },
    ]);
    await give("treasurer", { termId: ids.spring, positionId: ids.position });
    expect(await gaps()).toEqual([]);
  });

  it("says they have no roles when all they can do is what other members can", async () => {
    const db = t.db;
    await finishedForFall();
    const [type] = await db.select().from(accountTypes);
    await db.insert(memberAccountTypes).values({
      memberId: ids.officer,
      termId: ids.spring,
      accountTypeId: type.id,
    });
    const [suggest] = await db
      .insert(roles)
      .values({ name: "Suggests events" })
      .returning();
    await db
      .insert(rolePermissions)
      .values({ roleId: suggest.id, permission: "suggest-events" });
    const all = async () => (await gaps())[0].missing.map((m) => m.all);
    await db.insert(grants).values({
      roleId: suggest.id,
      termId: ids.spring,
      accountTypeId: type.id,
    });
    expect(await all()).toEqual([true, true]);
    // Given to the position, it's something other members can't do.
    await db.insert(grants).values({
      roleId: suggest.id,
      termId: ids.spring,
      positionId: ids.position,
    });
    expect(await all()).toEqual([false, false]);
  });

  it("counts a permission however it reaches them: by name, by account type or by an override", async () => {
    const db = t.db;
    await finishedForFall();
    await give("board", { termId: ids.spring, groupId: ids.group });
    const treasurerIsNamed = async () =>
      (await gaps()).some((g) => g.missing.some((m) => m.who === "treasurer"));
    const undo = () => db.delete(grants).where(eq(grants.termId, ids.spring));

    await give("treasurer", { termId: ids.spring, memberId: ids.officer });
    expect(await treasurerIsNamed()).toBe(false);
    await undo();

    const [type] = await db.select().from(accountTypes);
    await db.insert(memberAccountTypes).values({
      memberId: ids.officer,
      termId: ids.spring,
      accountTypeId: type.id,
    });
    await give("treasurer", { termId: ids.spring, accountTypeId: type.id });
    expect(await treasurerIsNamed()).toBe(false);
    await undo();
    expect(await treasurerIsNamed()).toBe(true);

    await db.insert(positionOverrides).values(
      defaultPermissions("treasurer").map((permission) => ({
        positionId: ids.position,
        permission,
        effect: "add" as const,
      })),
    );
    expect(await treasurerIsNamed()).toBe(false);
  });

  it("names what's missing before a term starts, and once it runs only someone left with nothing", async () => {
    await finishedForFall();
    await give("board", { termId: ids.spring, groupId: ids.group });
    await give("treasurer", { termId: ids.spring, positionId: ids.position });
    // Taking away beats the role.
    await t.db.insert(positionOverrides).values({
      positionId: ids.position,
      permission: "manage-dues-and-fees",
      effect: "take-away",
    });
    const missing = async () => (await gaps()).flatMap((g) => g.missing);
    expect(await missing()).toEqual([
      {
        who: "treasurer",
        all: false,
        admins: false,
        permissions: ["Manage dues and fees"],
      },
    ]);

    pinClock(new Date("2027-02-10T20:00:00Z"));
    expect(await missing()).toEqual([]);
    await t.db.delete(grants).where(eq(grants.termId, ids.spring));
    expect((await missing()).map((m) => [m.who, m.all])).toEqual([
      ["board", true],
      ["treasurer", true],
    ]);
  });

  it("in a long break lists the next term, but only as soon once it's 30 days off or marked current", async () => {
    await finishedForFall();
    await t.db
      .update(terms)
      .set({ startsOn: "2027-02-01", isCurrent: false })
      .where(eq(terms.id, ids.spring));
    const soon = async () => (await gaps()).map((g) => [g.name, g.soon]);
    expect(await soon()).toEqual([["Spring 2027", false]]);
    pinClock(new Date("2027-01-02T20:00:00Z"));
    expect(await soon()).toEqual([["Spring 2027", true]]);
    pinClock(new Date("2026-12-23T20:00:00Z"));
    await t.db
      .update(terms)
      .set({ isCurrent: true })
      .where(eq(terms.id, ids.spring));
    expect(await soon()).toEqual([["Spring 2027", true]]);
  });

  it("for Home, lists the terms that can't wait, soonest first, with this term's empty positions", async () => {
    await finishedForFall();
    await give("board", { termId: ids.spring, groupId: ids.group });
    await give("treasurer", { termId: ids.spring, positionId: ids.position });
    const box = async () =>
      (await termsToReady(t.db)).map((r) => [r.name, r.started, r.empty]);
    // In the break Spring has its officers, so there's nothing to do.
    expect(await box()).toEqual([]);

    await t.db
      .insert(positions)
      .values({ groupId: ids.group, name: "Publicity" });
    // Not this term yet, so its empty positions can wait.
    expect(await box()).toEqual([]);
    pinClock(new Date("2027-02-10T20:00:00Z"));
    expect(await box()).toEqual([["Spring 2027", true, ["Publicity"]]]);

    await t.db.insert(terms).values({
      name: "Summer 2027",
      startsOn: "2027-05-20",
      endsOn: "2027-08-14",
    });
    expect(await box()).toEqual([["Spring 2027", true, ["Publicity"]]]);
    pinClock(new Date("2027-04-20T20:00:00Z"));
    expect(await box()).toEqual([
      ["Spring 2027", true, ["Publicity"]],
      ["Summer 2027", false, []],
    ]);
  });

  it("for Home, lists every term that starts within 30 days, not only the next, while setup still names the next", async () => {
    await finishedForFall();
    await t.db.insert(terms).values([
      { name: "Winter 2027", startsOn: "2027-01-04", endsOn: "2027-01-15" },
      { name: "Summer 2027", startsOn: "2027-05-20", endsOn: "2027-08-14" },
    ]);
    await t.db.update(terms).set({ isCurrent: false });
    const [spring] = await t.db
      .select()
      .from(terms)
      .where(eq(terms.id, ids.spring));
    // 30 days before Spring's first day.
    const at = new Date(`${spring.startsOn}T20:00:00Z`);
    pinClock(new Date(at.getTime() - 30 * 24 * 60 * 60 * 1000));
    const home = async () => (await termsToReady(t.db)).map((r) => r.name);
    expect(await home()).toEqual(["Winter 2027", "Spring 2027"]);
    expect((await gaps()).map((g) => g.name)).toEqual(["Winter 2027"]);
    pinClock(new Date(at.getTime() - 31 * 24 * 60 * 60 * 1000));
    expect(await home()).toEqual(["Winter 2027"]);
  });

  it("for Home, stops naming a missing permission on the first day, but not someone left with nothing", async () => {
    await finishedForFall();
    await give("board", { termId: ids.spring, groupId: ids.group });
    await give("treasurer", { termId: ids.spring, positionId: ids.position });
    await t.db.insert(positionOverrides).values({
      positionId: ids.position,
      permission: "manage-dues-and-fees",
      effect: "take-away",
    });
    const missing = async () =>
      (await termsToReady(t.db)).flatMap((r) =>
        r.gap.missing.map((m) => [m.who, ...m.permissions]),
      );
    expect(await missing()).toEqual([["treasurer", "Manage dues and fees"]]);
    pinClock(new Date("2027-02-10T20:00:00Z"));
    expect(await missing()).toEqual([]);
    await t.db.delete(grants).where(eq(grants.termId, ids.spring));
    expect((await missing()).map(([who]) => who)).toEqual([
      "board",
      "treasurer",
    ]);
  });

  it("looks at the next term from 30 days before it starts, or once it's marked current", async () => {
    await finishedForFall();
    await give("board", { termId: ids.spring, groupId: ids.group });
    await give("treasurer", { termId: ids.spring, positionId: ids.position });
    await t.db.insert(terms).values({
      name: "Summer 2027",
      startsOn: "2027-05-20",
      endsOn: "2027-08-14",
    });
    const named = async () => (await gaps()).map((g) => g.name);
    pinClock(new Date("2027-04-19T20:00:00Z"));
    expect(await named()).toEqual([]);
    pinClock(new Date("2027-04-20T20:00:00Z"));
    expect(await named()).toEqual(["Summer 2027"]);
    pinClock(new Date("2027-02-10T20:00:00Z"));
    expect(await named()).toEqual([]);
    await t.db.update(terms).set({ isCurrent: false });
    await t.db
      .update(terms)
      .set({ isCurrent: true })
      .where(eq(terms.name, "Summer 2027"));
    expect(await named()).toEqual(["Summer 2027"]);
  });

  it("leaves out what someone can do only as an admin, and people removed from the chapter", async () => {
    const db = t.db;
    await finishedForFall();
    const hold = (memberId: string) =>
      db.insert(positionHolders).values({
        positionId: ids.position,
        memberId,
        termId: ids.spring,
      });
    // Diego is an admin, so he can do everything; Maya still can't.
    expect((await gaps())[0].missing.map((m) => m.admins)).toEqual([
      false,
      false,
    ]);
    await hold(ids.admin);
    expect((await gaps())[0].missing.map((m) => m.admins)).toEqual([
      true,
      true,
    ]);

    await db
      .update(members)
      .set({ removedAt: new Date() })
      .where(eq(members.id, ids.officer));
    expect(await gaps()).toEqual([]);

    await db.delete(admins);
    await db.delete(positionHolders);
    await hold(ids.officer);
    expect((await gaps())[0].nobody).toEqual(["board", "treasurer"]);
  });

  it("is refused while every term is over, and can be finished later", async () => {
    await ready();
    pinClock(new Date("2027-05-20T20:00:00Z"));
    expect(await finishSetup(t.db, actor(), {})).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        "": [
          "Every term is over. Add the current term, or the next one, in Settings › Terms, then finish setup.",
        ],
      },
    });
    expect(await grantedTerms()).toEqual([]);
    expect(
      await t.db
        .select()
        .from(chapterSettings)
        .where(eq(chapterSettings.name, FINISHED_ROW)),
    ).toEqual([]);
  });
});

describe("what a term's records are", () => {
  /** Every column the database itself says holds a term's id. */
  const columnsHoldingATerm = async () => {
    const { rows } = (await t.db.execute(sql`
      select c.conrelid::regclass::text || '.' || a.attname as name
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f' and c.confrelid = 'terms'::regclass
        -- Rows that go with the term, or forget it, don't stop it being deleted.
        and c.confdeltype = 'a'
      order by 1`)) as unknown as { rows: { name: string }[] };
    return rows.map((r) => r.name);
  };

  it("counts every table that refers to a term, each in its own words", async () => {
    const { TERM_RECORDS } = await import("@/server/term-records.ts");
    const counted = TERM_RECORDS.flatMap((r) =>
      r.columns.map((c) => `${r.name}.${c.name}`),
    );
    const held = await columnsHoldingATerm();
    expect(held).toContain("fees.term_id");
    expect(
      held.filter((name) => !counted.includes(name)),
      "columns that hold a term but aren't counted before it's deleted",
    ).toEqual([]);
    expect(
      TERM_RECORDS.filter((r) => !r.words).map((r) => r.name),
      "tables that need words for the list of what uses a term",
    ).toEqual([]);

    // A table the code has never heard of shows up as missing.
    await t.db.execute(
      sql`create table term_photos (term_id uuid references terms (id))`,
    );
    expect(
      (await columnsHoldingATerm()).filter((n) => !counted.includes(n)),
    ).toEqual(["term_photos.term_id"]);
  });

  it("refuses to delete a term that has only money, hand-overs or account type changes, naming each", async () => {
    const db = t.db;
    const memberId = ids.officer;
    const termId = ids.fall;
    expect(await termUsage(db, termId)).toEqual([]);
    const dueOn = "2026-10-01";
    await db.insert(duesTerms).values({ termId, dueOn });
    await db.insert(fees).values([
      { id: randomUUID(), termId, name: "Formal" },
      { id: randomUUID(), termId, name: "Shirt" },
    ]);
    await db
      .insert(memberDues)
      .values({ memberId, termId, cents: 0, note: "" });
    await db
      .insert(lateFees)
      .values({ memberId, termId, cents: 500, dueOn, unpaidBy: dueOn });
    await db
      .insert(budgets)
      .values({ termId, groupId: ids.group, name: "Rush", cents: 100 });
    await db
      .insert(memberAccountTypeChanges)
      .values({ memberId, termId, changedOn: dueOn });
    const [task] = await db
      .insert(tasks)
      .values({
        title: "Hand over",
        termId: ids.spring,
        dueOn,
        how: "transition",
      })
      .returning();
    await db.insert(positionTransitions).values({
      positionId: ids.position,
      fromTermId: termId,
      toTermId: ids.spring,
      taskId: task.id,
    });

    expect(await deleteTerm(db, actor(), { termId })).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        termId: [
          "Fall 2026 can't be deleted. These records belong to it: dues amounts, 2 fees, 1 budget, 1 hand-over, 1 member's changed dues, 1 late fee, 1 account type change.",
        ],
      },
    });
    expect(await term(termId)).toBeDefined();
  });

  it("counts a dues task for the term whose dues it's for, and one task once", async () => {
    await t.db.insert(tasks).values({
      title: "Pay dues",
      termId: ids.spring,
      duesTermId: ids.fall,
      dueOn: "2027-03-01",
      how: "dues",
    });
    expect(await termUsage(t.db, ids.fall)).toEqual([
      { label: "task", count: 1 },
    ]);
    await t.db.update(tasks).set({ duesTermId: ids.spring });
    expect(await termUsage(t.db, ids.spring)).toContainEqual({
      label: "task",
      count: 1,
    });
  });
});
