// Acceptance tests for tasks, server side. Vitest + PGlite. The screens are in
// tasks.spec.ts (Playwright); with the switch off the pages are in
// tasks.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts  a "tasks" entry; featureForPath says "tasks" for /tasks/new,
//                            /tasks/{id}, /tasks/{id}/edit and /tasks/{id}/members, not for /tasks
//   server/actions/tasks.ts  (feature switch "tasks")
//     createTask(db, actor, input)           permission "create-tasks"
//     updateTask(db, actor, { id, ...input })  permission "create-tasks"
//     markTaskDone(db, actor, { id })        a member the task is for; refuses a closed task with error "closed"
//     markTaskNotDone(db, actor, { id })     the same, until the task closes
//     input: {
//       title, instructions?: string,
//       termId, dueOn: "YYYY-MM-DD",
//       how?: "tick"                          (the only choice; left out means "tick")
//       audience: { accountTypeIds?, groupIds?, positionIds?, memberIds? }
//     }
//   server/tasks.ts
//     taskAudience(db, id) -> string[]        member ids the task is for, now
//     taskClosesOn(db, id) -> "YYYY-MM-DD"    the later of the due date and the term's last day
//     listOwnTasks(db, memberId, { termId }) -> { todo, done, closed }, each [{ id, title, dueOn }]
//                                             a task is closed once today is past taskClosesOn
//                                             and its member hadn't done it; closing is worked out
//                                             from dates when read, nothing is written by a job
//
// Field errors, by field name: title "Give the task a title.", dueOn "Choose a due date.",
// audience "Choose who it's for.".
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = "2027-02-10T20:00:00Z";

async function world(at: string = PINNED) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date(at));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });
  await insert(s.featureSwitches, { name: "tasks", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/tasks.ts");
  const tasks = await load("@root/server/tasks.ts");

  const type = await insert(s.accountTypes, { name: "Active" });
  const inType = async () => {
    const m = await member();
    await insert(s.memberAccountTypes, {
      memberId: m.id,
      termId: term.id,
      accountTypeId: type.id,
    });
    return m;
  };
  const group = await insert(s.groups, { name: "Fellowship" });
  const position = await insert(s.positions, {
    groupId: group.id,
    name: "Fellowship Chair",
  });
  const holds = (m: { id: string }) =>
    insert(s.positionHolders, {
      positionId: position.id,
      memberId: m.id,
      termId: term.id,
    });

  const target = await member();
  const creator = await grantedOnly("create-tasks");
  const actor = { memberId: creator.id };
  const base = (over: Record<string, unknown> = {}) => ({
    title: "Sign the risk waiver",
    termId: term.id,
    dueOn: "2027-03-19",
    audience: { memberIds: [target.id] },
    ...over,
  });
  const create = (over: Record<string, unknown> = {}, who = actor) =>
    actions.createTask(db, who, base(over));
  const made = async (over: Record<string, unknown> = {}) => {
    const r = await create(over);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const own = (m: { id: string }) =>
    tasks.listOwnTasks(db, m.id, { termId: term.id });

  return {
    ...t,
    s,
    insert,
    term,
    actions,
    tasks,
    member,
    grantedOnly,
    inType,
    type,
    group,
    position,
    holds,
    creator,
    actor,
    base,
    create,
    made,
    own,
  };
}

// ---- who it's for -----------------------------------------------------------

describe("Creating a task for an audience", () => {
  it("Confirm a task for an account type covers the members who have that type in its term, and no one else", async () => {
    const w = await world();
    const a = await w.inType();
    const b = await w.inType();
    const outside = await w.member();
    const id = await w.made({ audience: { accountTypeIds: [w.type.id] } });
    expect((await w.tasks.taskAudience(w.db, id)).sort()).toEqual(
      [a.id, b.id].sort(),
    );
    expect((await w.own(outside)).todo).toEqual([]);
    const titles = (await w.own(a)).todo.map((t: { title: string }) => t.title);
    expect(titles).toEqual(["Sign the risk waiver"]);
  });

  it("Confirm a task for a group covers the people who hold a position in it that term", async () => {
    const w = await world();
    const holder = await w.member();
    await w.holds(holder);
    const outside = await w.member();
    const id = await w.made({ audience: { groupIds: [w.group.id] } });
    expect(await w.tasks.taskAudience(w.db, id)).toEqual([holder.id]);
    expect((await w.own(outside)).todo).toEqual([]);
  });

  it("Confirm a task for a position covers its holders, and a task for single members covers just them", async () => {
    const w = await world();
    const holder = await w.member();
    await w.holds(holder);
    const one = await w.member();
    const other = await w.member();
    const byPosition = await w.made({
      audience: { positionIds: [w.position.id] },
    });
    expect(await w.tasks.taskAudience(w.db, byPosition)).toEqual([holder.id]);
    const bySingle = await w.made({
      title: "Bring a photo",
      audience: { memberIds: [one.id] },
    });
    expect(await w.tasks.taskAudience(w.db, bySingle)).toEqual([one.id]);
    expect((await w.own(other)).todo).toEqual([]);
  });

  it("Confirm a task for several kinds at once covers each member once", async () => {
    const w = await world();
    const both = await w.inType();
    await w.holds(both);
    const id = await w.made({
      audience: {
        accountTypeIds: [w.type.id],
        groupIds: [w.group.id],
        memberIds: [both.id],
      },
    });
    expect(await w.tasks.taskAudience(w.db, id)).toEqual([both.id]);
  });

  it("Confirm a member who joins a covered group after the task was made sees the task", async () => {
    const w = await world();
    const early = await w.member();
    await w.holds(early);
    const late = await w.member();
    const id = await w.made({ audience: { groupIds: [w.group.id] } });
    expect((await w.own(late)).todo).toEqual([]);
    await w.holds(late);
    expect((await w.own(late)).todo.map((t: any) => t.id)).toEqual([id]); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await w.tasks.taskAudience(w.db, id)).sort()).toEqual(
      [early.id, late.id].sort(),
    );
  });

  it("Confirm a missing title, due date or audience shows the form's messages and saves nothing", async () => {
    const w = await world();
    const noTitle = await w.create({ title: "  " });
    expect(noTitle.error).toBe("invalid-input");
    expect(noTitle.fieldErrors.title).toEqual(["Give the task a title."]);
    const noDate = await w.create({ dueOn: "" });
    expect(noDate.fieldErrors.dueOn).toEqual(["Choose a due date."]);
    const noAudience = await w.create({ audience: {} });
    expect(noAudience.fieldErrors.audience).toEqual(["Choose who it's for."]);
    expect(await w.db.select().from(w.s.tasks)).toEqual([]);
  });
});

// ---- ticking off ------------------------------------------------------------

describe("Ticking a task off", () => {
  it("Confirm a member ticks their task off, it moves from To do to Done, and unticking puts it back", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.made({ audience: { memberIds: [m.id] } });
    const done = await w.actions.markTaskDone(w.db, { memberId: m.id }, { id });
    expect(done.ok, JSON.stringify(done)).toBe(true);
    let own = await w.own(m);
    expect(own.todo).toEqual([]);
    expect(own.done.map((t: any) => t.id)).toEqual([id]); // eslint-disable-line @typescript-eslint/no-explicit-any
    const undone = await w.actions.markTaskNotDone(
      w.db,
      { memberId: m.id },
      { id },
    );
    expect(undone.ok, JSON.stringify(undone)).toBe(true);
    own = await w.own(m);
    expect(own.done).toEqual([]);
    expect(own.todo.map((t: any) => t.id)).toEqual([id]); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it("Confirm ticking one member's task leaves everyone else's open, and a member it isn't for can't tick it", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const stranger = await w.member();
    const id = await w.made({ audience: { memberIds: [a.id, b.id] } });
    await w.actions.markTaskDone(w.db, { memberId: a.id }, { id });
    expect((await w.own(b)).todo).toHaveLength(1);
    const refused = await w.actions.markTaskDone(
      w.db,
      { memberId: stranger.id },
      { id },
    );
    expect(refused).toEqual({ ok: false, error: "forbidden" });
    expect((await w.own(stranger)).done).toEqual([]);
  });
});

// ---- closing ----------------------------------------------------------------

describe("When a task closes", () => {
  it("Confirm a task due before its term ends closes at the end of the term, not on its due date", async () => {
    const w = await world("2027-03-02T20:00:00Z"); // two days past the due date
    const m = await w.member();
    const id = await w.made({
      dueOn: "2027-02-28",
      audience: { memberIds: [m.id] },
    });
    expect(await w.tasks.taskClosesOn(w.db, id)).toBe("2027-05-14");
    expect((await w.own(m)).todo.map((t: any) => t.id)).toEqual([id]); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await w.own(m)).closed).toEqual([]);
    const ticked = await w.actions.markTaskDone(
      w.db,
      { memberId: m.id },
      { id },
    );
    expect(ticked.ok).toBe(true);
  });

  it("Confirm a task due after its term ends closes on its due date", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.made({
      dueOn: "2027-05-28",
      audience: { memberIds: [m.id] },
    });
    // The task is made while the term runs; the day is checked after it ends.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-20T20:00:00Z"),
    );
    expect(await w.tasks.taskClosesOn(w.db, id)).toBe("2027-05-28");
    expect((await w.own(m)).todo.map((t: any) => t.id)).toEqual([id]); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it("Confirm a task past its closing date is under Closed, can't be ticked, and the action refuses without changing anything", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.made({
      dueOn: "2027-05-28",
      audience: { memberIds: [m.id] },
    });
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-30T20:00:00Z"),
    );
    const own = await w.own(m);
    expect(own.closed.map((t: any) => t.id)).toEqual([id]); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(own.todo).toEqual([]);
    const r = await w.actions.markTaskDone(w.db, { memberId: m.id }, { id });
    expect(r).toEqual({ ok: false, error: "closed" });
    expect((await w.own(m)).done).toEqual([]);
  });

  it("Confirm the same task is open the day before it closes and closed the day after, with no job running between", async () => {
    const w = await world("2027-05-14T20:00:00Z"); // still the term's last day
    const m = await w.member();
    const id = await w.made({
      dueOn: "2027-03-01",
      audience: { memberIds: [m.id] },
    });
    expect((await w.own(m)).todo).toHaveLength(1);
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-16T20:00:00Z"),
    );
    const after = await w.own(m);
    expect(after.todo).toEqual([]);
    expect(after.closed.map((t: any) => t.id)).toEqual([id]); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
});

// ---- who may, and the switch ------------------------------------------------

describe("Who may create tasks, and the tasks switch", () => {
  it("Confirm a member without 'create tasks' is refused on the server, even with other permissions, and nothing is saved", async () => {
    const w = await world();
    const other = await w.grantedOnly("set-requirements", "edit-all-calendars");
    expect(await w.create({}, { memberId: other.id })).toEqual({
      ok: false,
      error: "forbidden",
    });
    const plain = await w.member();
    expect(await w.create({}, { memberId: plain.id })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await w.db.select().from(w.s.tasks)).toEqual([]);
  });

  it("Confirm a member can't edit a task either, and nobody signed in can create one", async () => {
    const w = await world();
    const id = await w.made();
    const plain = await w.member();
    const r = await w.actions.updateTask(
      w.db,
      { memberId: plain.id },
      { ...w.base({ title: "Mine" }), id },
    );
    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect((await w.actions.createTask(w.db, null, w.base())).error).toBe(
      "not-signed-in",
    );
  });

  it("Confirm only the executive board and chairs have 'create tasks' by default", async () => {
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const p = PERMISSIONS.find(
      (x: { name: string }) => x.name === "create-tasks",
    );
    expect([...p.defaultHolders].sort()).toEqual(["chair", "executive-board"]);
  });

  it("Confirm the tasks switch covers the task pages but not the Requirements page", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    const id = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
    for (const path of [
      "/tasks/new",
      `/tasks/${id}`,
      `/tasks/${id}/edit`,
      `/tasks/${id}/members`,
    ]) {
      expect(featureForPath(path), path).toBe("tasks");
    }
    expect(featureForPath("/tasks")).not.toBe("tasks");
  });

  it("Confirm every task action answers not found while the tasks switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.made({ audience: { memberIds: [m.id] } });
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where((await load("drizzle-orm")).eq(w.s.featureSwitches.name, "tasks"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    const who = { memberId: admin.id };
    for (const r of [
      await w.actions.createTask(w.db, who, w.base({ title: "Mine" })),
      await w.actions.updateTask(w.db, who, {
        ...w.base({ title: "Mine" }),
        id,
      }),
      await w.actions.markTaskDone(w.db, { memberId: m.id }, { id }),
    ]) {
      expect(r.error).toBe("not-found");
    }
    expect(await w.db.select().from(w.s.tasks)).toHaveLength(1);
  });
});

describe("Positions in who a task is for", () => {
  it("Confirm the officer's task list writes a position with its group when another has the same name, even when only one is chosen, and just the name of one nobody else in the chapter has", async () => {
    const w = await world();
    const position = async (group: string, name: string, more = {}) => {
      const g = await w.insert(w.s.groups, { name: group });
      const p = await w.insert(w.s.positions, {
        groupId: g.id,
        name,
        ...more,
      });
      return p.id as string;
    };
    const east = await position("East House", "Warden");
    await position("West House", "Warden");
    // A deleted one of the same name isn't another one in the chapter.
    await position("Old House", "Fellowship Chair", {
      deletedAt: new Date(PINNED),
    });
    const forWords = async (title: string, positionIds: string[]) => {
      const id = await w.made({ title, audience: { positionIds } });
      const listed = await w.tasks.listManagedTasks(w.db, w.term.id, {
        setBy: w.creator.id,
        dues: false,
        forms: false,
      });
      return listed.find((t: { id: string }) => t.id === id)!
        .audience as string;
    };

    expect(await forWords("One warden", [east])).toBe("Warden (East House)");
    expect(await forWords("The chair", [w.position.id])).toBe(
      "Fellowship Chair",
    );
  });
});
