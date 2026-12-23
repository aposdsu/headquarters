import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  addHolders,
  removeHolder,
  setPositionHolders,
} from "@/server/actions/groups.ts";
import { setMemberPositions } from "@/server/actions/officer-table.ts";
import { markTaskDone, updateTask } from "@/server/actions/tasks.ts";
import {
  completeTransition,
  markTransitionStep,
  tickOffTransition,
} from "@/server/actions/transitions.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  auditLog,
  featureSwitches,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  positionTransitions,
  positionTransitionSteps,
  rolePermissions,
  roles,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { removeFromChapter } from "@/server/members/removal.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { whoCanChangePermissions } from "@/server/permissions/last-admin.ts";
import { positionAccountsOf } from "@/server/shared-files/check.ts";
import { listOwnTasks } from "@/server/tasks.ts";
import { ACCOUNT_STEPS, loadTransition } from "@/server/transitions.ts";
import { createTestDb } from "../support/db.ts";

// A position's transition around the edges the acceptance tests leave: the
// last person who can change permissions handing over, holders changing after
// it starts (from the position's page, the officer table or removing someone
// from the chapter), the position account moving with it, a position nobody
// leaves, and the task actions every other task uses.

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: {
  now: string;
  next: string;
  position: string;
  maya: string;
  grace: string;
  sam: string;
};
let saved: string | undefined;

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const db = t.db;
  for (const name of ["groups-and-positions", "tasks", "transitions"]) {
    await db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  const [now] = await db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [next] = await db
    .insert(terms)
    .values({ name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" })
    .returning();
  const [group] = await db
    .insert(groups)
    .values({ name: "Executive Board", isExecutiveBoard: true })
    .returning();
  const [position] = await db
    .insert(positions)
    .values({ groupId: group.id, name: "President" })
    .returning();
  const [maya, grace, sam] = await db
    .insert(members)
    .values([
      { firstName: "Maya", lastName: "Chen" },
      { firstName: "Grace", lastName: "Liu" },
      { firstName: "Sam", lastName: "Ortiz" },
    ])
    .returning();
  await db
    .insert(positionHolders)
    .values({ positionId: position.id, memberId: maya.id, termId: now.id });
  // The position is the only way anyone can change permissions.
  const [role] = await db.insert(roles).values({ name: "Runs HQ" }).returning();
  await db
    .insert(rolePermissions)
    .values(
      ["change-permissions", "manage-groups-and-positions"].map(
        (permission) => ({ roleId: role.id, permission }),
      ),
    );
  await db
    .insert(grants)
    .values({ roleId: role.id, termId: now.id, positionId: position.id });
  ids = {
    now: now.id,
    next: next.id,
    position: position.id,
    maya: maya.id,
    grace: grace.id,
    sam: sam.id,
  };
});

afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
});

const as = (memberId: string) => ({ memberId });

async function start(memberIds = [ids.grace]) {
  const added = await addHolders(t.db, as(ids.maya), {
    positionId: ids.position,
    termId: ids.next,
    memberIds,
  });
  expect(added.ok).toBe(true);
  const [row] = await t.db.select().from(positionTransitions);
  return row;
}

it("lets the only person who can change permissions hand the position over", async () => {
  const transition = await start();
  const input = { transitionId: transition.id };
  expect((await tickOffTransition(t.db, as(ids.maya), input)).ok).toBe(true);
  expect((await tickOffTransition(t.db, as(ids.grace), input)).ok).toBe(true);

  const [done] = await t.db.select().from(positionTransitions);
  expect(done.completedAt).not.toBeNull();
  expect([...(await whoCanChangePermissions(t.db))]).toEqual([ids.grace]);
});

it("drops an unfinished transition when its incoming holders are removed", async () => {
  const transition = await start();
  const removed = await removeHolder(t.db, as(ids.maya), {
    positionId: ids.position,
    termId: ids.next,
    memberId: ids.grace,
  });
  expect(removed.ok).toBe(true);
  expect(await t.db.select().from(positionTransitions)).toEqual([]);
  expect(
    await t.db.select().from(tasks).where(eq(tasks.id, transition.taskId)),
  ).toEqual([]);
});

it("moves the position account with the permissions once it finishes", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  const accounts = async (memberId: string) =>
    positionAccountsOf(t.db, (await loadAccess(t.db, memberId)).positionIds);
  const transition = await start();
  expect(await accounts(ids.grace)).toEqual([]);

  const done = await completeTransition(t.db, as(ids.maya), {
    transitionId: transition.id,
  });
  expect(done.ok).toBe(true);
  expect(await accounts(ids.grace)).toEqual([
    { position: "President", account: "president@example.test" },
  ]);
  expect(await accounts(ids.maya)).toEqual([]);
});

it("undoes the steps and tick of an incoming holder who is swapped for someone else", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  const transition = await start();
  const input = { transitionId: transition.id };
  for (const step of ACCOUNT_STEPS) {
    const marked = await markTransitionStep(t.db, as(ids.grace), {
      ...input,
      step,
      done: true,
    });
    expect(marked.ok).toBe(true);
  }
  expect((await tickOffTransition(t.db, as(ids.grace), input)).ok).toBe(true);

  await start([ids.sam]);
  const removed = await removeHolder(t.db, as(ids.maya), {
    positionId: ids.position,
    termId: ids.next,
    memberId: ids.grace,
  });
  expect(removed.ok).toBe(true);
  expect(await t.db.select().from(positionTransitionSteps)).toEqual([]);

  expect((await tickOffTransition(t.db, as(ids.maya), input)).ok).toBe(true);
  const [row] = await t.db.select().from(positionTransitions);
  expect(row.completedAt).toBeNull();
});

it("undoes the incoming tick when the one who did the account steps is replaced", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  // Grace and Sam both come in: Grace does the steps, Sam ticks it off.
  const transition = await start([ids.grace, ids.sam]);
  const input = { transitionId: transition.id };
  const doSteps = async (memberId: string) => {
    for (const step of ACCOUNT_STEPS) {
      const marked = await markTransitionStep(t.db, as(memberId), {
        ...input,
        step,
        done: true,
      });
      expect(marked.ok).toBe(true);
    }
  };
  await doSteps(ids.grace);
  expect((await tickOffTransition(t.db, as(ids.sam), input)).ok).toBe(true);

  const removed = await removeHolder(t.db, as(ids.maya), {
    positionId: ids.position,
    termId: ids.next,
    memberId: ids.grace,
  });
  expect(removed.ok).toBe(true);
  expect(await t.db.select().from(positionTransitionSteps)).toEqual([]);

  // Maya's tick doesn't finish it: Sam does the steps, then ticks again.
  expect(await tickOffTransition(t.db, as(ids.maya), input)).toMatchObject({
    ok: true,
    data: { finished: false },
  });
  await doSteps(ids.sam);
  expect(await tickOffTransition(t.db, as(ids.sam), input)).toMatchObject({
    ok: true,
    data: { finished: true },
  });
});

it("keeps it in step when the officer table or a removal changes the holders", async () => {
  const transition = await start();
  const audience = async () =>
    (
      await t.db
        .select({ memberId: taskAudiences.memberId })
        .from(taskAudiences)
        .where(eq(taskAudiences.taskId, transition.taskId))
    )
      .map((a) => a.memberId)
      .sort();

  const set = await setMemberPositions(t.db, as(ids.maya), {
    memberId: ids.sam,
    positionIds: [ids.position],
  });
  expect(set.ok).toBe(true);
  expect(await audience()).toEqual([ids.maya, ids.grace, ids.sam].sort());

  await removeFromChapter(t.db, { id: ids.grace, accountId: null }, ids.maya);
  expect(await t.db.select().from(positionTransitions)).toEqual([]);
});

it("starts one from Assign positions too, and only once", async () => {
  const assign = (memberIds: string[]) =>
    setPositionHolders(t.db, as(ids.maya), {
      termId: ids.next,
      positions: [{ positionId: ids.position, memberIds }],
    });
  expect((await assign([ids.grace])).ok).toBe(true);
  expect((await assign([ids.grace])).ok).toBe(true);
  const rows = await t.db.select().from(positionTransitions);
  expect(rows).toHaveLength(1);
  expect(rows[0].fromTermId).toBe(ids.now);
});

it("finishes on the incoming tick alone when nobody leaves, and a holder who stays ticks off neither side", async () => {
  await t.db
    .insert(positionHolders)
    .values({ positionId: ids.position, memberId: ids.maya, termId: ids.next });
  const transition = await start();
  const input = { transitionId: transition.id };
  expect(await tickOffTransition(t.db, as(ids.maya), input)).toEqual({
    ok: false,
    error: "forbidden",
  });

  expect((await tickOffTransition(t.db, as(ids.grace), input)).ok).toBe(true);
  const [row] = await t.db.select().from(positionTransitions);
  expect(row.completedAt).not.toBeNull();
  const access = await loadAccess(t.db, ids.maya);
  expect(access.positionIds).toEqual([ids.position]);
});

it.each<[string, () => Promise<unknown>]>([
  [
    "Remove",
    () =>
      removeHolder(t.db, as(ids.maya), {
        positionId: ids.position,
        termId: ids.now,
        memberId: ids.sam,
      }),
  ],
  [
    "Membership's table",
    () =>
      setMemberPositions(t.db, as(ids.maya), {
        memberId: ids.sam,
        positionIds: [],
      }),
  ],
  [
    "leaving the chapter",
    () => removeFromChapter(t.db, { id: ids.sam, accountId: null }, ids.maya),
  ],
  [
    "being named for next term too",
    () =>
      addHolders(t.db, as(ids.maya), {
        positionId: ids.position,
        termId: ids.next,
        memberIds: [ids.sam],
      }),
  ],
])(
  "finishes by itself when the last one leaving goes after the incoming holder ticked off (%s)",
  async (_how, goes) => {
    // Maya stays on, Sam leaves and Grace comes in.
    await t.db.insert(positionHolders).values([
      { positionId: ids.position, memberId: ids.sam, termId: ids.now },
      { positionId: ids.position, memberId: ids.maya, termId: ids.next },
    ]);
    const transition = await start();
    const input = { transitionId: transition.id };
    expect(await tickOffTransition(t.db, as(ids.grace), input)).toMatchObject({
      ok: true,
      data: { ticked: true, finished: false },
    });

    await goes();
    const [row] = await t.db.select().from(positionTransitions);
    expect(row.completedAt).not.toBeNull();
    // Her tick is what finished it.
    expect(row.completedByMemberId).toBe(ids.grace);
    for (const memberId of [ids.grace, ids.maya]) {
      expect((await loadAccess(t.db, memberId)).positionIds).toEqual([
        ids.position,
      ]);
    }
    const done = await t.db.select().from(taskCompletions);
    expect(done.map((d) => d.memberId)).toEqual(
      expect.arrayContaining([ids.maya, ids.grace]),
    );
    const log = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.summary, "Finished a hand-over"));
    expect(log).toMatchObject([
      { actorKind: "hq", recordId: ids.position, recordName: "President" },
    ]);
  },
);

it("asks someone joining a position account only to get its password", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  await t.db
    .insert(positionHolders)
    .values({ positionId: ids.position, memberId: ids.maya, termId: ids.next });
  const transition = await start();
  const input = { transitionId: transition.id };
  const mark = (step: string) =>
    markTransitionStep(t.db, as(ids.grace), { ...input, step, done: true });
  // Changing the account would lock Maya out, so those steps aren't there.
  for (const step of ACCOUNT_STEPS) {
    expect(await mark(step)).toEqual({ ok: false, error: "not-found" });
  }
  expect(await tickOffTransition(t.db, as(ids.grace), input)).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: { "": ["Get the position account first"] },
  });
  expect((await mark("get-password")).ok).toBe(true);
  expect(await tickOffTransition(t.db, as(ids.grace), input)).toMatchObject({
    ok: true,
    data: { finished: true },
  });
});

it("keeps the account steps when someone who held it goes before the incoming holder ticks", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  // Maya stays on, Sam leaves and Grace comes in.
  await t.db.insert(positionHolders).values([
    { positionId: ids.position, memberId: ids.sam, termId: ids.now },
    { positionId: ids.position, memberId: ids.maya, termId: ids.next },
  ]);
  const transition = await start();
  const input = { transitionId: transition.id };
  const mark = (step: string) =>
    markTransitionStep(t.db, as(ids.grace), { ...input, step, done: true });
  expect((await mark("backup-phone")).ok).toBe(true);
  await removeHolder(t.db, as(ids.maya), {
    positionId: ids.position,
    termId: ids.now,
    memberId: ids.sam,
  });
  expect(await mark("get-password")).toEqual({
    ok: false,
    error: "not-found",
  });
  expect(await tickOffTransition(t.db, as(ids.grace), input)).toMatchObject({
    ok: false,
    fieldErrors: { "": ["Finish the account steps first."] },
  });
  for (const step of ACCOUNT_STEPS) await mark(step);
  expect(await tickOffTransition(t.db, as(ids.grace), input)).toMatchObject({
    ok: true,
    data: { finished: true },
  });
});

it("keeps the account steps when someone who holds it in both terms leaves the chapter", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  // Maya and Sam both stay on, and Grace joins them.
  await t.db.insert(positionHolders).values([
    { positionId: ids.position, memberId: ids.sam, termId: ids.now },
    { positionId: ids.position, memberId: ids.sam, termId: ids.next },
    { positionId: ids.position, memberId: ids.maya, termId: ids.next },
  ]);
  const transition = await start();
  const mark = async (step: string) =>
    (
      await markTransitionStep(t.db, as(ids.grace), {
        transitionId: transition.id,
        step,
        done: true,
      })
    ).ok;
  expect(await mark("password")).toBe(false);
  await removeFromChapter(t.db, { id: ids.sam, accountId: null }, ids.maya);
  expect(await mark("password")).toBe(true);
});

it("stays open with its account steps when the only holder goes, until the incoming one finishes", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  const transition = await start();
  const input = { transitionId: transition.id };
  const mark = (step: string) =>
    markTransitionStep(t.db, as(ids.grace), { ...input, step, done: true });
  expect((await mark("backup-phone")).ok).toBe(true);
  // Someone else has to be able to change permissions once Maya goes.
  await t.db.insert(admins).values({ memberId: ids.sam });
  expect(
    await removeHolder(t.db, as(ids.sam), {
      positionId: ids.position,
      termId: ids.now,
      memberId: ids.maya,
    }),
  ).toMatchObject({ ok: true });

  const open = (await loadTransition(t.db, { taskId: transition.taskId }))!;
  expect(open.someoneLeft).toBe(true);
  expect(open.people).toMatchObject({ outgoing: [], staying: [] });
  // What Grace did already still counts.
  expect(Object.keys(open.steps)).toEqual(["backup-phone"]);
  expect((await loadAccess(t.db, ids.grace)).positionIds).toEqual([]);
  expect((await tickOffTransition(t.db, as(ids.grace), input)).ok).toBe(false);
  for (const step of ACCOUNT_STEPS) await mark(step);
  expect(await tickOffTransition(t.db, as(ids.grace), input)).toMatchObject({
    ok: true,
    data: { finished: true },
  });
  expect((await loadAccess(t.db, ids.grace)).positionIds).toEqual([
    ids.position,
  ]);
});

it("doesn't begin for a position nobody holds", async () => {
  await t.db.delete(positionHolders);
  await t.db.insert(admins).values({ memberId: ids.sam });
  const added = await addHolders(t.db, as(ids.sam), {
    positionId: ids.position,
    termId: ids.next,
    memberIds: [ids.grace],
  });
  expect(added.ok).toBe(true);
  expect(await t.db.select().from(positionTransitions)).toEqual([]);
});

it("keeps to the one step when the holder who was leaving stays on after all", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  const transition = await start();
  // Maya, who was leaving, is named for next term too.
  await start([ids.maya]);
  expect(
    (
      await markTransitionStep(t.db, as(ids.grace), {
        transitionId: transition.id,
        step: "get-password",
        done: true,
      })
    ).ok,
  ).toBe(true);
});

it("has no step for joining while someone is leaving", async () => {
  await t.db
    .update(positions)
    .set({ accountEmail: "president@example.test" })
    .where(eq(positions.id, ids.position));
  const transition = await start();
  expect(
    await markTransitionStep(t.db, as(ids.grace), {
      transitionId: transition.id,
      step: "get-password",
      done: true,
    }),
  ).toEqual({ ok: false, error: "not-found" });
});

it("waits for the incoming holder's tick when the last one leaving goes first", async () => {
  await t.db.insert(positionHolders).values([
    { positionId: ids.position, memberId: ids.sam, termId: ids.now },
    { positionId: ids.position, memberId: ids.maya, termId: ids.next },
  ]);
  const transition = await start();
  await removeHolder(t.db, as(ids.maya), {
    positionId: ids.position,
    termId: ids.now,
    memberId: ids.sam,
  });
  const [open] = await t.db.select().from(positionTransitions);
  expect(open.completedAt).toBeNull();
  expect(
    await tickOffTransition(t.db, as(ids.grace), {
      transitionId: transition.id,
    }),
  ).toMatchObject({ ok: true, data: { finished: true } });
});

it("keeps the task actions every other task uses off a transition's task", async () => {
  const transition = await start();
  const id = transition.taskId;
  const [role] = await t.db
    .select()
    .from(roles)
    .where(eq(roles.name, "Runs HQ"));
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "create-tasks" });
  expect(await markTaskDone(t.db, as(ids.grace), { id })).toEqual({
    ok: false,
    error: "not-found",
  });
  const changed = await updateTask(t.db, as(ids.maya), {
    id,
    title: "Something else",
    termId: ids.now,
    dueOn: "2027-05-14",
    audience: { memberIds: [ids.maya] },
  });
  expect(changed).toEqual({ ok: false, error: "not-found" });
  const [task] = await t.db.select().from(tasks).where(eq(tasks.id, id));
  expect(task.title).toBe("Hand over President");

  const lists = await Promise.all(
    [false, true].map((transitions) =>
      listOwnTasks(t.db, ids.grace, { termId: ids.now, transitions }),
    ),
  );
  expect(lists.map((l) => l.todo.map((x) => x.title))).toEqual([
    [],
    ["Hand over President"],
  ]);
});
