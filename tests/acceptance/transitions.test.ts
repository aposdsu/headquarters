// Acceptance tests for the hand-over between terms, server side. Vitest +
// PGlite with a pinned clock. The screens are in transitions.spec.ts.
//
// Dates (the chapter's time zone is America/Los_Angeles):
//   this term  Spring 2027  2027-01-19 .. 2027-05-14
//   next term  Fall 2027    2027-08-23 .. 2027-12-17
// "Today" is pinned to 2027-02-10 unless a test pins another day.
//
// The interface these tests build to:
//   feature switch "transitions" (groups-and-positions must be on too)
//   groups.addHolders (exists): adding holders to a position for the term
//     after the term it is already held in starts a hand-over when
//     "transitions" is on: one row in position_transitions (positionId,
//     fromTermId, toTermId, taskId) and one task with how = 'transition',
//     titled "Hand over <position name>", due on the from term's last day,
//     for the position's holders in both terms. Adding more holders later
//     doesn't start a second one. With nobody holding it next term, or
//     "transitions" off, there is none.
//   server/actions/transitions.ts, each as action(db, { memberId }, input):
//     markTransitionStep        { transitionId, step, done }  step is "backup-phone",
//                            "backup-email", "two-step" or "password"; only
//                            an incoming holder, only when the position has an
//                            account
//     tickOffTransition         { transitionId }  an outgoing holder's or an incoming
//                            holder's tick; an incoming holder's is refused
//                            ("invalid-input") until all four account steps
//                            are done, when the position has an account.
//                            The second side's tick completes it.
//     completeTransition        { transitionId }  admins and executive board officers
//                            only; completes it at once and writes an audit
//                            entry whose summary mentions the hand-over.
//   Anyone not in the hand-over who calls the first two gets "forbidden".
//   Completing it moves the permissions at once: the incoming holders have
//   the position's permissions for the next term's grants from then on, and
//   the outgoing holders lose the position's permissions for this term's
//   grants. A member who holds the position in both terms keeps them, and a
//   hand-over never touches the admins table.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  close: () => Promise<void>;
};

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: Opened[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

async function pin(iso: string) {
  (await load("@root/server/clock.ts")).pinClock(new Date(iso));
}

const STEPS = ["backup-phone", "backup-email", "two-step", "password"];

async function world(
  options: { transitions?: boolean; account?: boolean } = {},
) {
  const { transitions = true, account = true } = options;
  await pin("2027-02-10T20:00:00Z");
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const check = await load("@root/server/permissions/check.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });
  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const next = await insert(s.terms, {
    name: "Fall 2027",
    startsOn: "2027-08-23",
    endsOn: "2027-12-17",
    isCurrent: false,
  });
  await insert(s.featureSwitches, {
    name: "groups-and-positions",
    state: "everyone",
  });
  await insert(s.featureSwitches, {
    name: "transitions",
    state: transitions ? "everyone" : "off",
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };

  const board = await insert(s.groups, {
    name: "Executive Board",
    isExecutiveBoard: true,
  });
  const group = await insert(s.groups, { name: "Service Committee" });
  const treasurer = await insert(s.positions, {
    groupId: group.id,
    name: "Treasurer",
    ...(account ? { accountEmail: "treasurer@example.org" } : {}),
  });
  const president = await insert(s.positions, {
    groupId: board.id,
    name: "President",
  });

  const hold = (positionId: string, memberId: string, termId: string) =>
    insert(s.positionHolders, { positionId, memberId, termId });

  // The role the position gives: "Manage the roster", granted for both terms.
  const role = await insert(s.roles, { name: "Money for test" });
  await insert(s.rolePermissions, {
    roleId: role.id,
    permission: "manage-the-roster",
  });
  for (const termId of [current.id, next.id]) {
    await insert(s.grants, {
      roleId: role.id,
      termId,
      positionId: treasurer.id,
    });
  }
  const allowed = async (memberId: string) =>
    check.can(
      await check.loadAccess(db, memberId),
      "manage-the-roster",
    ) as boolean;

  const actions = await load("@root/server/actions/groups.ts");
  const hand = await load("@root/server/actions/transitions.ts");
  const root = await admin();

  const addNext = (...memberIds: string[]) =>
    actions.addHolders(
      db,
      { memberId: root.id },
      {
        positionId: treasurer.id,
        termId: next.id,
        memberIds,
      },
    );
  const transitionRows = async () =>
    (await db.select().from(s.positionTransitions)) as {
      id: string;
      taskId: string;
      positionId: string;
      completedAt: Date | null;
    }[];
  const handOverTasks = async () =>
    (
      (await db.select().from(s.tasks)) as {
        how: string;
        title: string;
        dueOn: string;
      }[]
    ).filter((task) => task.how === "transition");
  const doSteps = async (taskId: string, memberId: string) => {
    for (const step of STEPS) {
      const r = await hand.markTransitionStep(
        db,
        { memberId },
        { transitionId: taskId, step, done: true },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
  };

  return {
    ...t,
    s,
    insert,
    current,
    next,
    member,
    admin,
    treasurer,
    president,
    hold,
    allowed,
    actions,
    hand,
    root,
    addNext,
    transitionRows,
    handOverTasks,
    doSteps,
  };
}

describe("starting a hand-over", () => {
  it("Confirm adding next term's holders to a position creates one hand-over task for the outgoing and incoming holders, due on this term's last day", async () => {
    const w = await world();
    const out = await w.member();
    const inc = await w.member();
    await w.hold(w.treasurer.id, out.id, w.current.id);
    expect((await w.addNext(inc.id)).ok).toBe(true);

    expect(await w.transitionRows()).toHaveLength(1);
    const tasks = await w.handOverTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.title).toBe("Hand over Treasurer");
    expect(tasks[0]!.dueOn).toBe("2027-05-14");

    const { taskAudience } = await load("@root/server/tasks.ts");
    const [row] = await w.transitionRows();
    const reached = await taskAudience(w.db, row!.taskId);
    expect(reached).toContain(out.id);
    expect(reached).toContain(inc.id);

    // More holders later don't start a second one.
    const more = await w.member();
    await w.addNext(more.id);
    expect(await w.transitionRows()).toHaveLength(1);
  });

  it("Confirm no hand-over exists while nobody is added to next term, and none starts with the transitions switch off", async () => {
    const off = await world({ transitions: false });
    const out = await off.member();
    const inc = await off.member();
    await off.hold(off.treasurer.id, out.id, off.current.id);
    await off.addNext(inc.id);
    expect(await off.transitionRows()).toHaveLength(0);
    expect(await off.handOverTasks()).toHaveLength(0);
    await off.close();
    open.length = 0;

    const on = await world();
    const holder = await on.member();
    await on.hold(on.treasurer.id, holder.id, on.current.id);
    expect(await on.transitionRows()).toHaveLength(0);
    expect(await on.handOverTasks()).toHaveLength(0);
  });
});

describe("completing a hand-over", () => {
  async function started() {
    const w = await world();
    const out = await w.member();
    const inc = await w.member();
    await w.hold(w.treasurer.id, out.id, w.current.id);
    await w.addNext(inc.id);
    const [row] = await w.transitionRows();
    return { w, out, inc, taskId: row!.id };
  }

  it("Confirm the incoming holder is refused the tick until the four account steps are done, then both ticks move the permissions at once, before next term starts", async () => {
    const { w, out, inc, taskId } = await started();
    expect(await w.allowed(out.id)).toBe(true);
    expect(await w.allowed(inc.id)).toBe(false);

    const tooSoon = await w.hand.tickOffTransition(
      w.db,
      { memberId: inc.id },
      { transitionId: taskId },
    );
    expect(tooSoon).toMatchObject({ ok: false, error: "invalid-input" });
    // Someone outside the hand-over can't tick anything.
    const stranger = await w.member();
    expect(
      await w.hand.tickOffTransition(
        w.db,
        { memberId: stranger.id },
        { transitionId: taskId },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await w.hand.markTransitionStep(
        w.db,
        { memberId: out.id },
        { transitionId: taskId, step: "password", done: true },
      ),
    ).toEqual({ ok: false, error: "forbidden" });

    expect(
      (
        await w.hand.tickOffTransition(
          w.db,
          { memberId: out.id },
          { transitionId: taskId },
        )
      ).ok,
    ).toBe(true);
    // One side alone changes nothing.
    expect(await w.allowed(out.id)).toBe(true);
    expect(await w.allowed(inc.id)).toBe(false);

    await w.doSteps(taskId, inc.id);
    expect(
      (
        await w.hand.tickOffTransition(
          w.db,
          { memberId: inc.id },
          { transitionId: taskId },
        )
      ).ok,
    ).toBe(true);

    expect(await w.allowed(inc.id)).toBe(true);
    expect(await w.allowed(out.id)).toBe(false);
    const [row] = await w.transitionRows();
    expect(row!.completedAt).not.toBeNull();
  });

  it("Confirm a position with no account of its own needs no account steps before the incoming holder ticks", async () => {
    const w = await world({ account: false });
    const out = await w.member();
    const inc = await w.member();
    await w.hold(w.treasurer.id, out.id, w.current.id);
    await w.addNext(inc.id);
    const [row] = await w.transitionRows();
    const taskId = row!.id;
    expect(
      (
        await w.hand.tickOffTransition(
          w.db,
          { memberId: inc.id },
          { transitionId: taskId },
        )
      ).ok,
    ).toBe(true);
    expect(
      (
        await w.hand.tickOffTransition(
          w.db,
          { memberId: out.id },
          { transitionId: taskId },
        )
      ).ok,
    ).toBe(true);
    expect(await w.allowed(inc.id)).toBe(true);
    expect(await w.allowed(out.id)).toBe(false);
  });

  it("Confirm an admin or an executive board officer completes it for them, the permissions move at once, and it is audited with who did it; anyone else is refused", async () => {
    const { w, out, inc, taskId } = await started();
    const officer = await w.member();
    await w.hold(w.president.id, officer.id, w.current.id);
    const stranger = await w.member();
    expect(
      await w.hand.completeTransition(
        w.db,
        { memberId: stranger.id },
        { transitionId: taskId },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    // The outgoing holder can't use the override on themselves either.
    expect(
      await w.hand.completeTransition(
        w.db,
        { memberId: out.id },
        { transitionId: taskId },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await w.allowed(inc.id)).toBe(false);

    const before = (await w.db.select().from(w.s.auditLog)).length;
    const r = await w.hand.completeTransition(
      w.db,
      { memberId: officer.id },
      { transitionId: taskId },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.allowed(inc.id)).toBe(true);
    expect(await w.allowed(out.id)).toBe(false);

    const rows = (await w.db.select().from(w.s.auditLog)) as {
      summary: string;
      actorMemberId: string | null;
    }[];
    expect(rows.length).toBeGreaterThan(before);
    expect(
      rows.some(
        (a) => /hand-?over/i.test(a.summary) && a.actorMemberId === officer.id,
      ),
    ).toBe(true);
    const [row] = await w.transitionRows();
    expect(row!.completedAt).not.toBeNull();
  });

  it("Confirm a member who holds the position in both terms keeps its permissions when the hand-over completes", async () => {
    const w = await world();
    const keeper = await w.member();
    const out = await w.member();
    const inc = await w.member();
    await w.hold(w.treasurer.id, keeper.id, w.current.id);
    await w.hold(w.treasurer.id, out.id, w.current.id);
    await w.addNext(keeper.id, inc.id);
    const [row] = await w.transitionRows();
    const r = await w.hand.completeTransition(
      w.db,
      { memberId: w.root.id },
      { transitionId: row!.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.allowed(keeper.id)).toBe(true);
    expect(await w.allowed(inc.id)).toBe(true);
    expect(await w.allowed(out.id)).toBe(false);
  });

  it("Confirm a hand-over never changes anyone's admin role, even an outgoing holder who is an admin", async () => {
    const w = await world();
    const out = await w.admin();
    const inc = await w.member();
    await w.hold(w.treasurer.id, out.id, w.current.id);
    await w.addNext(inc.id);
    const [row] = await w.transitionRows();
    const before = (await w.db.select().from(w.s.admins)).length;
    await w.hand.completeTransition(
      w.db,
      { memberId: w.root.id },
      { transitionId: row!.id },
    );
    const admins = (await w.db.select().from(w.s.admins)) as {
      memberId: string;
    }[];
    expect(admins).toHaveLength(before);
    expect(admins.map((a) => a.memberId)).toContain(out.id);
    expect(await w.allowed(out.id)).toBe(true);
  });
});

describe("a hand-over that never completes", () => {
  it("Confirm the outgoing holders' permissions end on this term's last day and the incoming holders' start on next term's first day", async () => {
    const w = await world();
    const out = await w.member();
    const inc = await w.member();
    await w.hold(w.treasurer.id, out.id, w.current.id);
    await w.addNext(inc.id);

    // The last day, late evening in Los Angeles: still theirs.
    await pin("2027-05-15T05:00:00Z");
    expect(await w.allowed(out.id)).toBe(true);
    expect(await w.allowed(inc.id)).toBe(false);
    // The day after: over, and the incoming holders have nothing yet.
    await pin("2027-05-15T09:00:00Z");
    expect(await w.allowed(out.id)).toBe(false);
    expect(await w.allowed(inc.id)).toBe(false);
    // Next term's first day.
    await pin("2027-08-23T09:00:00Z");
    expect(await w.allowed(inc.id)).toBe(true);
  });

  it("Confirm completing a hand-over after the term ended is refused and moves nothing", async () => {
    const w = await world();
    const out = await w.member();
    const inc = await w.member();
    await w.hold(w.treasurer.id, out.id, w.current.id);
    await w.addNext(inc.id);
    const [row] = await w.transitionRows();
    await pin("2027-05-15T09:00:00Z");
    const r = await w.hand.completeTransition(
      w.db,
      { memberId: w.root.id },
      { transitionId: row!.id },
    );
    expect(r).toEqual({ ok: false, error: "closed" });
    expect(await w.allowed(inc.id)).toBe(false);
  });
});

describe("the transitions feature switch", () => {
  it("Confirm every hand-over action answers not found while the switch is off, and nothing changes", async () => {
    const w = await world();
    const out = await w.member();
    const inc = await w.member();
    await w.hold(w.treasurer.id, out.id, w.current.id);
    await w.addNext(inc.id);
    const [row] = await w.transitionRows();
    const taskId = row!.id;
    await w.db.$client.query(
      `update feature_switch set state = 'off' where name = 'transitions'`,
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const audit = (await w.db.select().from(w.s.auditLog)).length;

    for (const r of [
      await w.hand.markTransitionStep(
        w.db,
        { memberId: inc.id },
        { transitionId: taskId, step: "password", done: true },
      ),
      await w.hand.tickOffTransition(
        w.db,
        { memberId: out.id },
        { transitionId: taskId },
      ),
      await w.hand.completeTransition(
        w.db,
        { memberId: w.root.id },
        { transitionId: taskId },
      ),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }
    expect((await w.transitionRows())[0]!.completedAt).toBeNull();
    expect((await w.db.select().from(w.s.auditLog)).length).toBe(audit);
    expect(await w.allowed(inc.id)).toBe(false);
  });
});
