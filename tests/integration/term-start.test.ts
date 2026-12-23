import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setDues } from "@/server/actions/dues.ts";
import {
  addMember,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import {
  saveSwitchAsSystemAdmin,
  saveSwitchFor,
} from "@/server/actions/feature-switches.ts";
import {
  changeTermDates,
  createTerm,
  deleteTerm,
  updateTerm,
} from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  chapterSettings,
  featureSwitches,
  grants,
  groups,
  memberAccountTypes,
  members,
  notifications,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  scheduledJob,
  taskAudiences,
  tasks,
  terms,
  termStartChoices,
  termStarts,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { dailyTasks, handlers } from "@/server/jobs/handlers.ts";
import { lostStatuses } from "@/server/members/removal.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { startDueTerms } from "@/server/term-start.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: Record<
  "spring" | "group" | "position" | "admin" | "officer" | "active",
  string
>;
let saved: string | undefined;

// Chapter time is Pacific here: 7 hours behind UTC in August.
const NIGHT_BEFORE = "2027-08-23T06:45:00Z";
const FIRST_MORNING = "2027-08-23T16:00:00Z";
const at = (iso: string) => pinClock(new Date(iso));

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  t = await createTestDb();
  at("2027-04-01T19:00:00Z");
  const db = t.db;
  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  const [spring] = await db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [active] = await db
    .insert(accountTypes)
    .values({ name: "Active" })
    .returning();
  const [group] = await db
    .insert(groups)
    .values({ name: "Service" })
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
  await db.insert(memberAccountTypes).values(
    [admin, officer].map((m) => ({
      memberId: m.id,
      termId: spring.id,
      accountTypeId: active.id,
    })),
  );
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
    spring: spring.id,
    group: group.id,
    position: position.id,
    admin: admin.id,
    officer: officer.id,
    active: active.id,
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
const done = async <T>(
  result: Promise<{ ok: true; data: T } | { ok: false }>,
) => {
  const r = await result;
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
};
const addFall = async () =>
  (
    await done(
      createTerm(t.db, actor(), {
        name: "Fall 2027",
        startsOn: "2027-08-23",
        endsOn: "2027-12-17",
      }),
    )
  ).id;
const runJob = (termId: string) =>
  handlers["term-start"]!({
    payload: { termId },
    step: async (_name, run) => void (await run()),
    db: t.db,
  });
const nightBefore = async (termId: string) => {
  at(NIGHT_BEFORE);
  await runJob(termId);
};
const statusIn = async (termId: string, memberId: string) =>
  (
    await t.db
      .select({ id: memberAccountTypes.accountTypeId })
      .from(memberAccountTypes)
      .where(
        and(
          eq(memberAccountTypes.termId, termId),
          eq(memberAccountTypes.memberId, memberId),
        ),
      )
  )[0]?.id;

it("is one of the daily tasks, before the ones that read the term today is in", () => {
  expect(dailyTasks[0]).toBe(startDueTerms);
});

it("gives an officer who carries on their permissions from midnight, and tells only an admin that nobody reviewed it", async () => {
  const fall = await addFall();
  const seesReports = async () =>
    can(await loadAccess(t.db, ids.officer), "view-reports");
  await nightBefore(fall);
  // Between terms until midnight, chapter time.
  expect(await seesReports()).toBe(false);
  at("2027-08-23T07:00:00Z");
  expect(await seesReports()).toBe(true);
  expect(await t.db.select().from(notifications)).toMatchObject([
    { memberId: ids.admin, kind: "term-started-unreviewed" },
  ]);
});

it("puts the new term's dues on the list of everyone who owes them", async () => {
  const fall = await addFall();
  await done(
    setDues(t.db, actor(), {
      termId: fall,
      dueOn: "2027-09-20",
      amounts: [{ accountTypeId: ids.active, amount: "85" }],
    }),
  );
  await nightBefore(fall);
  const [task] = await t.db
    .select()
    .from(tasks)
    .where(eq(tasks.duesTermId, fall));
  expect(task).toBeDefined();
  const audience = await t.db
    .select()
    .from(taskAudiences)
    .where(eq(taskAudiences.taskId, task.id));
  expect(audience.map((a) => a.accountTypeId)).toEqual([ids.active]);
  expect(await statusIn(fall, ids.officer)).toBe(ids.active);
});

it("keeps what was carried and what was left out", async () => {
  const fall = await addFall();
  await t.db.insert(termStartChoices).values({
    termId: fall,
    positionId: ids.position,
    memberId: ids.officer,
    carry: false,
  });
  await nightBefore(fall);
  const kept = await t.db.select().from(termStartChoices);
  expect(
    kept.map((c) => [c.positionId ? "holder" : "grant", c.carry]).sort(),
  ).toEqual([
    ["grant", true],
    ["holder", false],
  ]);
});

it("gives someone added in the last minutes before a term their status in it too", async () => {
  await t.db
    .update(terms)
    .set({ endsOn: "2027-08-22" })
    .where(eq(terms.id, ids.spring));
  const fall = await addFall();
  await nightBefore(fall);
  const id = randomUUID();
  await done(
    addMember(t.db, actor(), {
      id,
      firstName: "Priya",
      lastName: "Raman",
      email: "",
      accountTypeId: ids.active,
    }),
  );
  expect(await statusIn(ids.spring, id)).toBe(ids.active);
  expect(await statusIn(fall, id)).toBe(ids.active);
});

it("asks for a status when someone comes back whose last one was deleted before the term started", async () => {
  const [gone] = await t.db
    .insert(accountTypes)
    .values({ name: "Associate" })
    .returning();
  await t.db
    .update(memberAccountTypes)
    .set({ accountTypeId: gone.id })
    .where(eq(memberAccountTypes.memberId, ids.officer));
  const fall = await addFall();
  await done(removeMember(t.db, actor(), { memberId: ids.officer }));
  await t.db
    .update(accountTypes)
    .set({ deletedAt: new Date("2027-06-01T19:00:00Z") })
    .where(eq(accountTypes.id, gone.id));
  await nightBefore(fall);
  at(FIRST_MORNING);
  expect(await statusIn(fall, ids.officer)).toBeUndefined();

  const lost = await lostStatuses(t.db, await loadAccess(t.db, ids.admin));
  expect(lost.get(ids.officer)?.name).toBe("Associate");
  expect(
    await restoreMember(t.db, actor(), { memberId: ids.officer }),
  ).toMatchObject({
    ok: false,
    fieldErrors: { accountTypeId: ["Choose a status."] },
  });
  await done(
    restoreMember(t.db, actor(), {
      memberId: ids.officer,
      accountTypeId: ids.active,
    }),
  );
  expect(await statusIn(fall, ids.officer)).toBe(ids.active);
});

it("lets a term that hasn't started be deleted", async () => {
  const fall = await addFall();
  expect(await t.db.select().from(termStarts)).toHaveLength(1);
  await done(deleteTerm(t.db, actor(), { termId: fall }));
  expect(await t.db.select().from(termStarts)).toEqual([]);
});

it("skips a term that never began when a later one is made current in a break", async () => {
  await addFall();
  const next = await done(
    createTerm(t.db, actor(), {
      name: "Spring 2028",
      startsOn: "2028-01-18",
      endsOn: "2028-05-12",
    }),
  );
  at("2027-06-15T19:00:00Z");
  await done(
    updateTerm(t.db, actor(), {
      termId: next.id,
      isCurrent: true,
      replaces: ids.spring,
      starts: true,
    }),
  );
  const [start] = await t.db
    .select()
    .from(termStarts)
    .where(eq(termStarts.termId, next.id));
  expect(start).toMatchObject({
    fromTermId: ids.spring,
    carriedByMemberId: ids.admin,
    carriedBecause: "made-current",
  });
  expect(await statusIn(next.id, ids.officer)).toBe(ids.active);
});

it("does nothing the moment the switch goes off, even on a server that read it a moment ago", async () => {
  delete process.env.APP_SWITCHES;
  await t.db.insert(featureSwitches).values([
    { name: "chapter-setup", state: "everyone" },
    { name: "start-a-term", state: "everyone" },
  ]);
  const fall = await addFall();
  await t.db
    .update(featureSwitches)
    .set({ state: "off" })
    .where(eq(featureSwitches.name, "start-a-term"));
  await nightBefore(fall);
  expect(await statusIn(fall, ids.officer)).toBeUndefined();
});

it("still asks which term stops being current before one added late starts", async () => {
  at(FIRST_MORNING);
  const late = {
    name: "Fall 2027",
    startsOn: "2027-08-23",
    endsOn: "2027-12-17",
    isCurrent: true,
  };
  expect(await createTerm(t.db, actor(), late)).toMatchObject({
    ok: false,
    fieldErrors: { replaces: [expect.any(String)] },
  });
  // Starting it can't be undone, so that's asked too.
  expect(
    await createTerm(t.db, actor(), { ...late, replaces: ids.spring }),
  ).toMatchObject({
    ok: false,
    fieldErrors: { starts: ["Fall 2027 would start as soon as you save."] },
  });
  expect(await t.db.select().from(terms)).toHaveLength(1);
  const { id } = await done(
    createTerm(t.db, actor(), {
      ...late,
      replaces: ids.spring,
      starts: true,
    }),
  );
  expect(await t.db.select().from(termStarts)).toMatchObject([
    { termId: id, carriedBecause: "created", carriedByMemberId: ids.admin },
  ]);
  expect(await statusIn(id, ids.officer)).toBe(ids.active);
});

it("leaves a term that began while the switch was off, from the moment it's back on that same day", async () => {
  delete process.env.APP_SWITCHES;
  await t.db.insert(featureSwitches).values([
    { name: "chapter-setup", state: "everyone" },
    { name: "start-a-term", state: "everyone" },
  ]);
  const turn = (state: "off" | "everyone") =>
    done(
      saveSwitchAsSystemAdmin(t.db, {
        name: "start-a-term",
        state,
      }),
    );
  const fall = await addFall();
  await turn("off");
  at(FIRST_MORNING);
  await turn("everyone");
  await startDueTerms({ db: t.db, qstash: null });
  expect(await statusIn(fall, ids.officer)).toBeUndefined();
  const [start] = await t.db.select().from(termStarts);
  expect(start).toMatchObject({
    leftAloneBecause: "began-while-off",
    carriedAt: null,
  });
});

it("starts a term at once when the switch comes back on after its job, the same night", async () => {
  delete process.env.APP_SWITCHES;
  await t.db.insert(featureSwitches).values([
    { name: "chapter-setup", state: "everyone" },
    { name: "start-a-term", state: "everyone" },
  ]);
  const fall = await addFall();
  await t.db
    .update(featureSwitches)
    .set({ state: "off" })
    .where(eq(featureSwitches.name, "start-a-term"));
  await nightBefore(fall);
  expect(await statusIn(fall, ids.officer)).toBeUndefined();
  at("2027-08-23T06:50:00Z");
  await done(
    saveSwitchAsSystemAdmin(t.db, { name: "start-a-term", state: "everyone" }),
  );
  expect(await statusIn(fall, ids.officer)).toBe(ids.active);
});

it("starts a term whose job is called a second before its time", async () => {
  const fall = await addFall();
  at("2027-08-23T06:44:59Z");
  await runJob(fall);
  expect(await statusIn(fall, ids.officer)).toBe(ids.active);
});

it("times a term again when its date moves, even once its job has run", async () => {
  const fall = await addFall();
  // It ran while the switch was off, say, so it did nothing.
  await t.db.update(scheduledJob).set({ queuedAt: new Date() });
  await done(
    changeTermDates(t.db, actor(), {
      termId: fall,
      startsOn: "2027-08-30",
      endsOn: "2027-12-17",
    }),
  );
  const waiting = async () =>
    (
      await t.db
        .select({ runAt: scheduledJob.runAt })
        .from(scheduledJob)
        .where(isNull(scheduledJob.queuedAt))
    ).map((j) => j.runAt.toISOString());
  expect(await waiting()).toEqual(["2027-08-30T06:45:00.000Z"]);
  await done(
    changeTermDates(t.db, actor(), {
      termId: fall,
      startsOn: "2027-09-07",
      endsOn: "2027-12-17",
    }),
  );
  // The one for the date before is gone.
  expect(await waiting()).toEqual(["2027-09-07T06:45:00.000Z"]);
});

it("answers nobody but who may change switches, whatever they send", async () => {
  await addFall();
  const input = { name: "start-a-term", state: "everyone", terms: "none" };
  expect(await saveSwitchFor(t.db, { memberId: ids.officer }, input)).toEqual({
    ok: false,
    error: "forbidden",
  });
  expect(await saveSwitchFor(t.db, null, input)).toEqual({
    ok: false,
    error: "not-signed-in",
  });
  // Someone who may is told what there is to choose now.
  expect(await saveSwitchFor(t.db, "system-admin", input)).toMatchObject({
    ok: false,
    terms: [{ name: "Spring 2027" }, { name: "Fall 2027" }],
  });
});
