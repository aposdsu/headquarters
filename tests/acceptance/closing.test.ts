// Acceptance tests for the one rule on who can close an event. Vitest, no database:
// both functions are pure.
//
// The interface these tests build to (written before any code):
//   server/closing.ts
//     canCloseEvent(access, { organiserId: string | null, chairIds: string[] }) -> boolean
//       the organiser, one of the event's chairs, or anyone with "close-events"
//     canApproveClose(access, { organiserId: string | null, closedById: string | null }) -> boolean
//       the organiser or anyone with "close-events", and never closedById
//   server/check-in.ts  canRunCheckIn gives the same answers as canCloseEvent
//
// The second half of this file (closing and reopening, with a database) builds to:
//   server/actions/closing.ts   (feature switch "events"; each takes db, actor, input and
//     answers { ok: true, data } or { ok: false, error })
//     saveDecisions({ eventId, decisions: [{ memberId, decision: "approved" | "rejected" | "excused",
//         amounts?: { "<kind>:<position>": minutes }, drove: boolean }] })   closers only
//     closeEvent({ eventId })     closers only; credit at once, or after approveClose when
//                                  the chapter setting closeNeedsApproval is on
//     approveClose({ eventId })   canApproveClose only; refused unless closed and not yet approved
//     reopenEvent({ eventId })    closers only
//   server/closing.ts  getClosingList(db, access, eventId) -> { rows: [{ memberId,
//     checkIn: { method } | null, attendance: { summary } | null, decision: string | null,
//     drove: boolean, extras: string[] }] }, extras reading "Chair · +1h" and "Drove · +1h"
//   server/actions/chapter-settings.ts  changeChapterSettings accepts { closeNeedsApproval: boolean }
// Credit rows closing writes have source "event" and eventId; hand credit has source "hand".
// chapter_settings.chairCredit is seeded as the text "true" (its own screen is built elsewhere).
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

// An Access as loadAccess builds it, without the database.
function access(memberId: string, ...permissions: string[]) {
  return {
    memberId,
    isAdmin: false,
    groupIds: [],
    positionIds: [],
    accountTypeId: null,
    accountTypeIds: [],
    permissions: new Map(permissions.map((p) => [p, [{ kind: "member" }]])),
    takenAway: new Map(),
    roleIds: [] as string[],
    editsCalendarIds: new Set<string>(),
    chairsCanEdit: false,
  };
}

const organiser = access("organiser");
const chair = access("chair"); // a chair without "Close events"
const closer = access("holder", "close-events");
const other = access("other");
const holder2 = access("holder2", "close-events");

const answers = (
  fn: (a: ReturnType<typeof access>) => boolean,
  who: ReturnType<typeof access>[],
) => who.map(fn);

describe("who can close an event", () => {
  const event = { organiserId: "organiser", chairIds: ["chair"] };

  it("Confirm canCloseEvent says yes to the organiser, a chair and a Close events holder, and no to anyone else", async () => {
    const { canCloseEvent } = await load("server/closing.ts");
    expect(
      answers(
        (a) => canCloseEvent(a, event),
        [organiser, chair, closer, other],
      ),
    ).toEqual([true, true, true, false]);
  });

  it("Confirm canCloseEvent says no to everyone but a Close events holder when the event has no organiser or chairs", async () => {
    const { canCloseEvent } = await load("server/closing.ts");
    const bare = { organiserId: null, chairIds: [] };
    expect(
      answers((a) => canCloseEvent(a, bare), [organiser, chair, closer, other]),
    ).toEqual([false, false, true, false]);
  });

  it("Confirm canApproveClose, for an event closed by someone else, says yes to the organiser, no to a chair without Close events, yes to a Close events holder, and no to the closer and anyone else", async () => {
    const { canApproveClose } = await load("server/closing.ts");
    const closedByHolder = { organiserId: "organiser", closedById: "holder" };
    expect(
      answers(
        (a) => canApproveClose(a, closedByHolder),
        [
          organiser,
          chair,
          holder2,
          closer, // the closer, even holding "Close events"
          other,
        ],
      ),
    ).toEqual([true, false, true, false, false]);
  });

  it("Confirm canApproveClose, for an event closed by its organiser, says no to the organiser and yes to a Close events holder", async () => {
    const { canApproveClose } = await load("server/closing.ts");
    const closedByOrganiser = {
      organiserId: "organiser",
      closedById: "organiser",
    };
    expect(
      answers(
        (a) => canApproveClose(a, closedByOrganiser),
        [organiser, closer],
      ),
    ).toEqual([false, true]);
  });

  it("Confirm check-in's canRunCheckIn gives the same answers as canCloseEvent", async () => {
    const { canCloseEvent } = await load("server/closing.ts");
    const { canRunCheckIn } = await load("server/check-in.ts");
    const everyone = [organiser, chair, closer, other];
    for (const event of [
      { organiserId: "organiser", chairIds: ["chair"] },
      { organiserId: null, chairIds: [] },
    ]) {
      expect(answers((a) => canRunCheckIn(a, event), everyone)).toEqual(
        answers((a) => canCloseEvent(a, event), everyone),
      );
    }
  });

  // Reading of "a removed member": HQ signs a removed member out and strips their
  // positions (so they are no longer one of the event's chairs and, with no access,
  // hold nothing), and never lets them act. So (1) a removed chair, with the chair
  // position gone and no permissions, is answered no, and (2) a removed closer,
  // whose id still sits in closedById, doesn't stop the organiser or a Close events
  // holder from approving, while nobody who is removed can be given a yes.
  it("Confirm a removed member who lost their chair position and permissions can neither close nor approve", async () => {
    const { canCloseEvent, canApproveClose } = await load("server/closing.ts");
    const removed = access("removed-chair");
    expect(
      canCloseEvent(removed, { organiserId: "organiser", chairIds: ["chair"] }),
    ).toBe(false);
    expect(
      canApproveClose(removed, {
        organiserId: "organiser",
        closedById: "holder",
      }),
    ).toBe(false);
  });

  it("Confirm a removed member who closed the event doesn't stop the organiser or a Close events holder approving", async () => {
    const { canApproveClose } = await load("server/closing.ts");
    const event = { organiserId: "organiser", closedById: "removed-closer" };
    expect(
      answers((a) => canApproveClose(a, event), [organiser, closer, other]),
    ).toEqual([true, true, false]);
  });
});

// ---- Closing and reopening an event (Vitest + PGlite) ----
/* eslint-disable @typescript-eslint/no-explicit-any */

type Opened = { db: any; close: () => Promise<void> };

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
    (await load("server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const DAY = "2027-03-02";
const H = 60; // an hour, in the minutes an hours requirement stores

async function world() {
  (await load("server/clock.ts")).pinClock(new Date(`${DAY}T20:00:00Z`));
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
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
  await insert(s.featureSwitches, { name: "events", state: "everyone" });
  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });
  (await load("server/features/check.ts")).clearSwitchCache();

  const requirement = async (name: string) => {
    const r = await insert(s.requirements, {
      name,
      color: "blue",
      kind: "hours",
    });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    return r;
  };
  const main = await requirement("Service");
  const extra = await requirement("Fellowship");

  const organiser = await member();
  const chair = await member(); // a chair without "Close events"
  const holder = await grantedOnly("close-events");
  const holder2 = await grantedOnly("close-events");
  const other = await member();
  const settingsOfficer = await grantedOnly("change-chapter-settings");
  const [a1, a2, a3] = [await member(), await member(), await member()];

  const event = await insert(s.events, {
    title: "Beach cleanup",
    startsAt: new Date(`${DAY}T14:00:00Z`),
    endsAt: new Date(`${DAY}T16:00:00Z`),
    organiserMemberId: organiser.id,
  });
  // Attending: 2h of Service (the main requirement) and 30 minutes of Fellowship.
  await db.insert(s.eventCredits).values([
    {
      eventId: event.id,
      kind: "attending",
      position: 0,
      requirementId: main.id,
      amount: 2 * H,
    },
    {
      eventId: event.id,
      kind: "attending",
      position: 1,
      requirementId: extra.id,
      amount: H / 2,
    },
    {
      eventId: event.id,
      kind: "driving",
      position: 0,
      requirementId: main.id,
      amount: H,
    },
  ]);
  await db
    .insert(s.eventChairs)
    .values({ eventId: event.id, memberId: chair.id });
  for (const m of [a1, a2, a3]) {
    await db
      .insert(s.eventSignUps)
      .values({ eventId: event.id, memberId: m.id });
  }
  await db
    .insert(s.eventCheckIns)
    .values({ eventId: event.id, memberId: a1.id, method: "hand" });
  await db.insert(s.eventAttendance).values({
    eventId: event.id,
    memberId: a2.id,
    summary: "Came at 3 and sorted cans",
  });

  const actions = await load("server/actions/closing.ts");
  const settings = await load("server/actions/chapter-settings.ts");
  const { loadAccess } = await load("server/permissions/check.ts");
  const as = (m: { id: string }) => ({ memberId: m.id });
  const decide = (
    who: { id: string },
    decisions: {
      memberId: string;
      decision: string;
      amounts?: Record<string, number>;
      drove?: boolean;
    }[],
  ) =>
    actions.saveDecisions(db, as(who), {
      eventId: event.id,
      decisions: decisions.map((d) => ({ drove: false, ...d })),
    });
  const approveAll = (...ms: { id: string }[]) =>
    decide(
      holder,
      ms.map((m) => ({ memberId: m.id, decision: "approved" })),
    );
  const close = (who: { id: string }) =>
    actions.closeEvent(db, as(who), { eventId: event.id });
  const approve = (who: { id: string }) =>
    actions.approveClose(db, as(who), { eventId: event.id });
  const reopen = (who: { id: string }) =>
    actions.reopenEvent(db, as(who), { eventId: event.id });
  const needApproval = async (on: boolean) => {
    const r = await settings.changeChapterSettings(db, as(settingsOfficer), {
      closeNeedsApproval: on,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const chairCreditOn = async (
    ...rows: { member: { id: string }; amount: number }[]
  ) => {
    await db
      .insert(s.chapterSettings)
      .values({ name: "chairCredit", value: "true" });
    for (const r of rows) {
      await db.insert(s.eventChairCredits).values({
        eventId: event.id,
        memberId: r.member.id,
        requirementId: main.id,
        amount: r.amount,
      });
    }
  };
  const credits = async () => (await db.select().from(s.credits)) as any[];
  const total = async (m: { id: string }, requirementId: string) =>
    (await credits())
      .filter((c) => c.memberId === m.id && c.requirementId === requirementId)
      .reduce((sum, c) => sum + c.amount, 0);
  const row = async () =>
    (
      await db.select().from(s.events).where(eq(s.events.id, event.id))
    )[0] as any;
  return {
    ...t,
    s,
    term,
    insert,
    event,
    main,
    extra,
    organiser,
    chair,
    holder,
    holder2,
    other,
    settingsOfficer,
    a1,
    a2,
    a3,
    decide,
    approveAll,
    close,
    approve,
    reopen,
    needApproval,
    chairCreditOn,
    credits,
    total,
    row,
    as,
    actions,
    loadAccess,
    member,
  };
}

describe("Closing an event", () => {
  it("Confirm the closing list holds everyone signed up or checked in, with check-in, attendance and saved decision, and not a cancelled sign-up", async () => {
    const w = await world();
    const cancelled = await w.member();
    await w.insert(w.s.eventSignUps, {
      eventId: w.event.id,
      memberId: cancelled.id,
      cancelledAt: new Date(),
    });
    const walkIn = await w.member();
    await w.insert(w.s.eventCheckIns, {
      eventId: w.event.id,
      memberId: walkIn.id,
      method: "qr",
    });
    await w.decide(w.holder, [{ memberId: w.a3.id, decision: "excused" }]);
    const { getClosingList } = await load("server/closing.ts");
    const list = await getClosingList(
      w.db,
      await w.loadAccess(w.db, w.holder.id),
      w.event.id,
    );
    const byId = new Map<string, any>(
      list.rows.map((r: any) => [r.memberId, r]),
    );
    expect([...byId.keys()].sort()).toEqual(
      [w.a1.id, w.a2.id, w.a3.id, walkIn.id].sort(),
    );
    expect(byId.get(w.a1.id).checkIn.method).toBe("hand");
    expect(byId.get(walkIn.id).checkIn.method).toBe("qr");
    expect(byId.get(w.a2.id).attendance.summary).toBe(
      "Came at 3 and sorted cans",
    );
    expect(byId.get(w.a3.id).decision).toBe("excused");
    expect(byId.get(w.a1.id).decision).toBeNull();
  });

  it("Confirm closing gives approved members the event's credit for the main and extra requirements once, and rejected and excused members none", async () => {
    const w = await world();
    await w.decide(w.holder, [
      { memberId: w.a1.id, decision: "approved" },
      { memberId: w.a2.id, decision: "rejected" },
      { memberId: w.a3.id, decision: "excused" },
    ]);
    const r = await w.close(w.holder);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const rows = (await w.credits()).filter((c) => c.memberId === w.a1.id);
    expect(rows).toHaveLength(2);
    expect(
      rows.every((c) => c.source === "event" && c.eventId === w.event.id),
    ).toBe(true);
    expect(await w.total(w.a1, w.main.id)).toBe(2 * H);
    expect(await w.total(w.a1, w.extra.id)).toBe(H / 2);
    expect(await w.total(w.a2, w.main.id)).toBe(0);
    expect(await w.total(w.a3, w.main.id)).toBe(0);
    const ev = await w.row();
    expect(ev.closedAt).toBeInstanceOf(Date);
    expect(ev.closedByMemberId).toBe(w.holder.id);
  });

  it("Confirm a changed credit amount gives that person that amount and everyone else the event's amounts", async () => {
    const w = await world();
    await w.decide(w.holder, [
      {
        memberId: w.a1.id,
        decision: "approved",
        amounts: { "attending:0": H / 2, "attending:1": H / 2 },
      },
      { memberId: w.a2.id, decision: "approved" },
    ]);
    expect((await w.close(w.holder)).ok).toBe(true);
    expect(await w.total(w.a1, w.main.id)).toBe(H / 2);
    expect(await w.total(w.a1, w.extra.id)).toBe(H / 2);
    expect(await w.total(w.a2, w.main.id)).toBe(2 * H);
    expect(await w.total(w.a2, w.extra.id)).toBe(H / 2);
  });

  it("Confirm two officers closing at the same moment give credit once", async () => {
    const w = await world();
    await w.approveAll(w.a1, w.a2);
    const results = await Promise.all([w.close(w.holder), w.close(w.holder2)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(
      (await w.credits()).filter((c) => c.memberId === w.a1.id),
    ).toHaveLength(2);
    expect(await w.total(w.a1, w.main.id)).toBe(2 * H);
    expect(await w.total(w.a2, w.main.id)).toBe(2 * H);
  });

  it("Confirm closing an event that is already closed is refused and gives no more credit", async () => {
    const w = await world();
    await w.approveAll(w.a1);
    expect((await w.close(w.holder)).ok).toBe(true);
    expect((await w.close(w.holder2)).ok).toBe(false);
    expect(await w.total(w.a1, w.main.id)).toBe(2 * H);
  });

  it("Confirm a member who isn't the organiser, a chair or a Close events holder is refused closing and saving decisions", async () => {
    const w = await world();
    const saved = await w.decide(w.other, [
      { memberId: w.a1.id, decision: "approved" },
    ]);
    expect(saved).toEqual({ ok: false, error: "forbidden" });
    expect(await w.close(w.other)).toEqual({ ok: false, error: "forbidden" });
    expect((await w.row()).closedAt).toBeNull();
    expect(await w.credits()).toHaveLength(0);
    expect(await w.db.select().from(w.s.eventAttendanceDecisions)).toHaveLength(
      0,
    );
  });

  it("Confirm the organiser and a chair without Close events can close", async () => {
    const w = await world();
    expect((await w.close(w.chair)).ok).toBe(true);
    const again = await world();
    expect((await again.close(again.organiser)).ok).toBe(true);
  });
});

describe("Closing with a driving and chair extra", () => {
  it("Confirm drivers get the driving credit on top of their approved credit, and the list ticks Drove for everyone who offered to drive", async () => {
    const w = await world();
    await w.db
      .insert(w.s.eventCars)
      .values({ eventId: w.event.id, driverId: w.a1.id, seats: 3 });
    await w.db
      .insert(w.s.eventCars)
      .values({ eventId: w.event.id, driverId: w.a2.id, seats: 3 });
    const { getClosingList } = await load("server/closing.ts");
    const list = await getClosingList(
      w.db,
      await w.loadAccess(w.db, w.holder.id),
      w.event.id,
    );
    const rowOf = (m: { id: string }) =>
      list.rows.find((r: any) => r.memberId === m.id);
    expect(rowOf(w.a1).drove).toBe(true);
    expect(rowOf(w.a1).extras).toContain("Drove · +1h");
    expect(rowOf(w.a3).drove).toBe(false);
    expect(rowOf(w.a3).extras).not.toContain("Drove · +1h");
    // a2 offered to drive but the closer unticks it; a1 drove; a3 did not.
    await w.decide(w.holder, [
      { memberId: w.a1.id, decision: "approved", drove: true },
      { memberId: w.a2.id, decision: "approved", drove: false },
      { memberId: w.a3.id, decision: "approved" },
    ]);
    expect((await w.close(w.holder)).ok).toBe(true);
    expect(await w.total(w.a1, w.main.id)).toBe(2 * H + H);
    expect(await w.total(w.a2, w.main.id)).toBe(2 * H);
    expect(await w.total(w.a3, w.main.id)).toBe(2 * H);
  });

  it("Confirm chair credit is written at the close for the chairs the organiser chose, and the list shows Chair · +1h under them", async () => {
    const w = await world();
    await w.chairCreditOn({ member: w.chair, amount: H });
    await w.approveAll(w.a1);
    const { getClosingList } = await load("server/closing.ts");
    const list = await getClosingList(
      w.db,
      await w.loadAccess(w.db, w.holder.id),
      w.event.id,
    );
    const chairRow = list.rows.find((r: any) => r.memberId === w.chair.id);
    expect(chairRow?.extras).toContain("Chair · +1h");
    expect((await w.close(w.holder)).ok).toBe(true);
    const mine = (await w.credits()).filter((c) => c.memberId === w.chair.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toEqual(
      expect.objectContaining({
        amount: H,
        requirementId: w.main.id,
        source: "event",
        eventId: w.event.id,
      }),
    );
  });

  it("Confirm the organiser and chairs get nothing for running the event when chair credit is off or none was chosen", async () => {
    const off = await world();
    await off.db.insert(off.s.eventChairCredits).values({
      eventId: off.event.id,
      memberId: off.chair.id,
      requirementId: off.main.id,
      amount: H,
    });
    await off.approveAll(off.a1);
    expect((await off.close(off.holder)).ok).toBe(true);
    expect(
      (await off.credits()).filter((c) => c.memberId !== off.a1.id),
    ).toHaveLength(0);

    const none = await world();
    await none.chairCreditOn(); // setting on, no chair chosen
    await none.approveAll(none.a1);
    expect((await none.close(none.holder)).ok).toBe(true);
    expect(await none.total(none.organiser, none.main.id)).toBe(0);
    expect(await none.total(none.chair, none.main.id)).toBe(0);
  });
});

describe("Reopening an event", () => {
  it("Confirm reopening takes back exactly the credit closing gave, keeps credit added by hand, and keeps the decisions", async () => {
    const w = await world();
    await w.chairCreditOn({ member: w.chair, amount: H });
    await w.approveAll(w.a1, w.a2);
    await w.insert(w.s.credits, {
      requirementId: w.main.id,
      termId: w.term.id,
      memberId: w.a1.id,
      amount: H,
      note: "Tutoring",
      source: "hand",
    });
    expect((await w.close(w.holder)).ok).toBe(true);
    expect((await w.credits()).length).toBeGreaterThan(1);
    expect(await w.reopen(w.other)).toEqual({ ok: false, error: "forbidden" });
    const r = await w.reopen(w.holder2);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const left = await w.credits();
    expect(left).toHaveLength(1);
    expect(left[0]).toEqual(
      expect.objectContaining({
        source: "hand",
        memberId: w.a1.id,
        amount: H,
        eventId: null,
      }),
    );
    const ev = await w.row();
    expect([
      ev.closedAt,
      ev.closedByMemberId,
      ev.closeApprovedAt,
      ev.closeApprovedByMemberId,
    ]).toEqual([null, null, null, null]);
    expect(await w.db.select().from(w.s.eventAttendanceDecisions)).toHaveLength(
      2,
    );
    // Closing again starts from the kept decisions and gives credit once more, not twice.
    expect((await w.close(w.holder)).ok).toBe(true);
    expect(await w.total(w.a2, w.main.id)).toBe(2 * H);
  });
});

describe("Closing that needs a second approval", () => {
  it("Confirm with the second approval off a close is approved at once with no approver", async () => {
    const w = await world();
    await w.approveAll(w.a1);
    expect((await w.close(w.holder)).ok).toBe(true);
    const ev = await w.row();
    expect(ev.closeApprovedAt).toBeInstanceOf(Date);
    expect(ev.closeApprovedByMemberId).toBeNull();
  });

  it("Confirm with the second approval on, closing gives only chair credit, waits for approval and notifies the people who can approve", async () => {
    const w = await world();
    await w.needApproval(true);
    await w.chairCreditOn({ member: w.chair, amount: H });
    await w.approveAll(w.a1, w.a2);
    expect((await w.close(w.holder)).ok).toBe(true);
    const ev = await w.row();
    expect(ev.closedAt).toBeInstanceOf(Date);
    expect(ev.closeApprovedAt).toBeNull();
    const all = await w.credits();
    expect(all).toHaveLength(1);
    expect(all[0]).toEqual(
      expect.objectContaining({
        memberId: w.chair.id,
        amount: H,
        source: "event",
      }),
    );
    const notified = async (m: { id: string }) =>
      (
        await w.db
          .select()
          .from(w.s.notifications)
          .where(eq(w.s.notifications.memberId, m.id))
      ).filter((n: any) => (n.href ?? "").includes(w.event.id)).length;
    expect(await notified(w.organiser)).toBe(1);
    expect(await notified(w.holder2)).toBe(1);
    expect(await notified(w.holder)).toBe(0); // the closer
    expect(await notified(w.chair)).toBe(0); // a chair can't approve
    expect(await notified(w.other)).toBe(0);
  });

  it("Confirm the organiser, or a Close events holder other than the closer, approving gives each approved member credit once, even when two approve at the same moment", async () => {
    const w = await world();
    await w.needApproval(true);
    await w.approveAll(w.a1, w.a2);
    expect((await w.close(w.holder)).ok).toBe(true);
    const results = await Promise.all([
      w.approve(w.organiser),
      w.approve(w.holder2),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(
      (await w.credits()).filter((c) => c.memberId === w.a1.id),
    ).toHaveLength(2);
    expect(await w.total(w.a1, w.main.id)).toBe(2 * H);
    expect(await w.total(w.a2, w.extra.id)).toBe(H / 2);
    const ev = await w.row();
    expect(ev.closeApprovedAt).toBeInstanceOf(Date);
    expect([w.organiser.id, w.holder2.id]).toContain(
      ev.closeApprovedByMemberId,
    );
    // Approving again changes nothing.
    expect((await w.approve(w.organiser)).ok).toBe(false);
    expect(await w.total(w.a1, w.main.id)).toBe(2 * H);
  });

  it("Confirm the closer, a chair without Close events and any other member are refused approving, and so is approving an event that isn't closed", async () => {
    const w = await world();
    await w.needApproval(true);
    await w.approveAll(w.a1);
    expect((await w.approve(w.organiser)).ok).toBe(false); // not closed yet
    expect((await w.close(w.holder)).ok).toBe(true);
    for (const who of [w.holder, w.chair, w.other]) {
      expect(await w.approve(who)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.total(w.a1, w.main.id)).toBe(0);
    expect((await w.row()).closeApprovedAt).toBeNull();
  });

  it("Confirm reopening an event waiting for approval opens it again and takes away only chair credit", async () => {
    const w = await world();
    await w.needApproval(true);
    await w.chairCreditOn({ member: w.chair, amount: H });
    await w.approveAll(w.a1);
    expect((await w.close(w.holder)).ok).toBe(true);
    const r = await w.reopen(w.holder2);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.credits()).toHaveLength(0);
    const ev = await w.row();
    expect([ev.closedAt, ev.closedByMemberId, ev.closeApprovedAt]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("Confirm changing the second approval needs permission to change chapter settings, applies to later closes, and leaves an event already waiting waiting", async () => {
    const w = await world();
    const settings = await load("server/actions/chapter-settings.ts");
    expect(
      await settings.changeChapterSettings(w.db, w.as(w.other), {
        closeNeedsApproval: true,
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    await w.needApproval(true);
    await w.approveAll(w.a1);
    expect((await w.close(w.holder)).ok).toBe(true);
    await w.needApproval(false); // turning it off approves nothing that's waiting
    let ev = await w.row();
    expect(ev.closeApprovedAt).toBeNull();
    expect(await w.total(w.a1, w.main.id)).toBe(0);
    // From then on a close counts at once.
    expect((await w.reopen(w.holder)).ok).toBe(true);
    expect((await w.close(w.holder)).ok).toBe(true);
    ev = await w.row();
    expect(ev.closeApprovedAt).toBeInstanceOf(Date);
    expect(await w.total(w.a1, w.main.id)).toBe(2 * H);
    // The saved setting.
    await w.needApproval(true);
    const [saved] = await w.db
      .select()
      .from(w.s.chapterSettings)
      .where(eq(w.s.chapterSettings.name, "closeNeedsApproval"));
    expect(saved.value).toMatch(/true/);
  });
});

describe("the closing queue's numbers", () => {
  /** The world's event with decisions to count, and a second with other numbers. */
  async function twoEvents() {
    const w = await world();
    const [b1, b2, b3] = [w.organiser, w.chair, w.other];
    const second = await w.insert(w.s.events, {
      title: "Food bank",
      startsAt: new Date(`${DAY}T15:00:00Z`),
      endsAt: new Date(`${DAY}T17:00:00Z`),
      organiserMemberId: w.organiser.id,
    });
    // Two on the second event's list, and one who cancelled.
    await w.db.insert(w.s.eventSignUps).values([
      { eventId: second.id, memberId: b1.id },
      { eventId: second.id, memberId: b2.id },
      {
        eventId: second.id,
        memberId: b3.id,
        cancelledAt: new Date(`${DAY}T12:00:00Z`),
      },
    ]);
    await w.db.insert(w.s.eventAttendance).values(
      [b1, b2].map((m) => ({
        eventId: second.id,
        memberId: m.id,
        summary: "Packed boxes",
      })),
    );
    const { listEventsToClose } = await load("server/closing.ts");
    const { loadAccess } = await load("server/permissions/check.ts");
    const queue = async () =>
      listEventsToClose(w.db, await loadAccess(w.db, w.holder.id));
    return { w, second, queue };
  }

  it("Confirm each event waiting to be closed shows how many are on its own list and how many sent attendance, leaving out cancelled sign-ups", async () => {
    const { w, second, queue } = await twoEvents();
    expect(
      (await queue()).toClose.map((e: any) => [
        e.id,
        e.onList,
        e.sentAttendance,
      ]),
    ).toEqual([
      [w.event.id, 3, 1],
      [second.id, 2, 2],
    ]);
  });

  it("Confirm each close waiting for approval shows how many of its own event's members were approved and rejected", async () => {
    const { w, second, queue } = await twoEvents();
    const decided = (eventId: string, decisions: string[]) =>
      w.db.insert(w.s.eventAttendanceDecisions).values(
        [w.a1, w.a2, w.a3].slice(0, decisions.length).map((m, i) => ({
          eventId,
          memberId: m.id,
          decision: decisions[i]!,
        })),
      );
    await decided(w.event.id, ["approved", "approved", "rejected"]);
    await decided(second.id, ["rejected", "rejected", "excused"]);
    await w.db.update(w.s.events).set({
      closedAt: new Date(`${DAY}T18:00:00Z`),
      closedByMemberId: w.organiser.id,
    });
    const rows = (await queue()).toApprove;
    expect(
      Object.fromEntries(
        rows.map((e: any) => [e.id, [e.approved, e.rejected]]),
      ),
    ).toEqual({ [w.event.id]: [2, 1], [second.id]: [0, 2] });
  });
});

describe("Saving only the part that changed", () => {
  /** What's saved for a member, with amounts not changed read as the event's own. */
  async function stored(
    w: Awaited<ReturnType<typeof world>>,
    member: { id: string },
  ) {
    const rows = (await w.db
      .select()
      .from(w.s.eventAttendanceDecisions)) as unknown as {
      memberId: string;
      decision: string;
      drove: boolean;
      amounts: Record<string, number> | null;
    }[];
    const d = rows.find((r) => r.memberId === member.id);
    return (
      d && {
        decision: d.decision,
        drove: d.drove,
        main: d.amounts?.["attending:0"] ?? 2 * H,
        extra: d.amounts?.["attending:1"] ?? H / 2,
      }
    );
  }
  const saver =
    (w: Awaited<ReturnType<typeof world>>) =>
    async (part: Record<string, unknown>) => {
      const r = await w.actions.saveDecisions(w.db, w.as(w.holder), {
        eventId: w.event.id,
        decisions: [part],
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };

  it("Confirm a decision, a credit or the drove tick left out of a save stays as it was, and only the credits sent change", async () => {
    const w = await world();
    const save = saver(w);
    const memberId = w.a1.id;
    await save({
      memberId,
      decision: "approved",
      drove: true,
      amounts: { "attending:0": 3 * H },
    });

    await save({ memberId, drove: false });
    expect(await stored(w, w.a1)).toEqual({
      decision: "approved",
      drove: false,
      main: 3 * H,
      extra: H / 2,
    });
    await save({ memberId, amounts: { "attending:1": H } });
    expect(await stored(w, w.a1)).toEqual({
      decision: "approved",
      drove: false,
      main: 3 * H,
      extra: H,
    });
    await save({ memberId, decision: "rejected" });
    expect(await stored(w, w.a1)).toEqual({
      decision: "rejected",
      drove: false,
      main: 3 * H,
      extra: H,
    });
    // Back to the event's own amount, the other change still standing.
    await save({ memberId, amounts: { "attending:0": 2 * H } });
    expect(await stored(w, w.a1)).toMatchObject({ main: 2 * H, extra: H });
  });

  it("Confirm with no decision yet, leaving the decision out approves them and leaving drove out uses whether they offered to drive", async () => {
    const w = await world();
    const save = saver(w);
    await w.db
      .insert(w.s.eventCars)
      .values({ eventId: w.event.id, driverId: w.a1.id, seats: 3 });

    await save({ memberId: w.a1.id, amounts: { "attending:0": 3 * H } });
    expect(await stored(w, w.a1)).toMatchObject({
      decision: "approved",
      drove: true,
      main: 3 * H,
    });
    await save({ memberId: w.a2.id, amounts: { "attending:0": 3 * H } });
    expect(await stored(w, w.a2)).toMatchObject({
      decision: "approved",
      drove: false,
    });
    await save({ memberId: w.a3.id, drove: true });
    expect(await stored(w, w.a3)).toEqual({
      decision: "approved",
      drove: true,
      main: 2 * H,
      extra: H / 2,
    });
  });
});
