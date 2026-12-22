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
  memberDues,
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
import { finishSetup } from "@/server/actions/setup.ts";
import { FINISHED_ROW, setupProgress, TREASURER_ROW } from "@/server/setup.ts";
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
    // Roles are given a term at a time, and nobody has given Summer's.
    expect(progress.noRoles?.name).toBe("Summer 2027");
  });

  it("names the term that was given the starting roles, not one added since that starts sooner", async () => {
    await ready();
    pinClock(new Date("2027-01-02T20:00:00Z"));
    expect((await setupProgress(t.db)).noRoles).toBeNull();
    await finishSetup(t.db, actor(), {});
    expect((await setupProgress(t.db)).noRoles).toBeNull();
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
      noRoles: { id: winter.id, name: "Winter 2027" },
    });
  });

  it("promises nothing to a chapter whose starting roles went to a term that's over, and says the next one has none until someone gives them", async () => {
    await ready();
    const db = t.db;
    // As finishing in a break used to leave it: Fall has the roles.
    await db.delete(grants);
    const [role] = await db
      .insert(roles)
      .values({ name: "Executive board" })
      .returning();
    const give = (termId: string) =>
      db.insert(grants).values({ roleId: role.id, termId, groupId: ids.group });
    await give(ids.fall);
    await db
      .insert(chapterSettings)
      .values({ name: FINISHED_ROW, value: "2026-12-22T20:00:00.000Z" });
    pinClock(new Date("2026-12-23T20:00:00Z"));
    expect(await setupProgress(db)).toMatchObject({
      startsLater: null,
      noRoles: { id: ids.spring, name: "Spring 2027" },
    });

    await give(ids.spring);
    expect(await setupProgress(db)).toMatchObject({
      startsLater: { name: "Spring 2027", startsOn: "2027-01-19" },
      noRoles: null,
    });
  });

  it("is refused while every term is over, and can be finished later", async () => {
    await ready();
    pinClock(new Date("2027-05-20T20:00:00Z"));
    expect(await finishSetup(t.db, actor(), {})).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        "": [
          "Every term is over. Add the term you're in, or the next one, first.",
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
