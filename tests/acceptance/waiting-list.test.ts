// Acceptance tests for the waiting list, server side. Vitest + PGlite. The
// screens are in waiting-list.spec.ts and waiting-list.alone.spec.ts; with the
// switch off, the pages are in waiting-list.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts      a "waiting-list" entry with no pages (paths []): its parts
//                                sit on the event page
//   server/actions/events.ts     (feature switch "waiting-list"; every action answers
//                                { ok: true, data } or { ok: false, error }, and "not-found"
//                                or "forbidden" while the switch is off)
//     joinWaitlist(db, actor, { eventId, askFirst? })   the event is full, sign-ups are open
//         and the member may sign up; a member already signed up, an event with room or an
//         event whose sign-ups closed is refused (not ok) and nothing is saved. Inserts an
//         `event_waitlist` row. `askFirst` is kept only while the chapter setting
//         `waitlistAskFirst` ("true") is on; otherwise the row has ask_first false.
//     leaveWaitlist(db, actor, { eventId })             deletes the member's row
//     acceptSpot(db, actor, { eventId })                the member holds a spot: signs them
//         up, takes them off the list. Not ok for a member who holds none, or whose hold ended
//     declineSpot(db, actor, { eventId })               takes the member off the list and
//         the spot goes to the next person waiting (as when any spot opens)
//     addToEventList(db, actor, { eventId, memberIds })     whoever `canEditEvent` allows
//         ("forbidden" for anyone else); at any time, even after sign-ups lock; signs the
//         members up, even past the limit (and then nobody is moved in); a member on the
//         waiting list leaves it; each is told with a notification of kind "sign-up-confirmed"
//     removeFromEventList(db, actor, { eventId, memberId }) the same permission and timing;
//         cancels the member's sign-up (a spot opens)
//     cancelEventSignUp, removeFromEventList and updateEvent (limit raised) each run
//         fillSpot(tx, eventId) for every spot they open, in their own transaction, and
//         only while sign-ups are open (before sign_ups_lock_at, or the event's end when
//         it has none): the next member waiting moves onto the sign-up list at once and is
//         told (notification kind "sign-up-confirmed"), leaving the list. Someone waiting who
//         may no longer sign up (who can sign up was narrowed) is passed over: they keep
//         their place, get no hold and no notification, and the spot goes to the next
//         person who may. Widening it again with updateEvent fills an open spot at once.
//         A spot already held stays theirs and can still be accepted. With the chapter
//         setting `waitlistAskFirst` on and that member having chosen ask-me-first, they
//         get `hold_until` instead and a notification of kind "spot-opened"; the spot stays
//         taken for everyone else.
//   Hold length is `waitlistHoldHours` (3), counted only inside `wakingHoursStart` (08:00)
//     to `wakingHoursEnd` (22:00) in the chapter's time zone, never past the time sign-ups
//     close. Inside the last `waitlistHoldHours` before sign-ups close everyone is moved in
//     at once. A `scheduled_job` with key `waitlist-hold:<eventId>:<memberId>` and kind
//     "spot-opened" runs at `hold_until` rounded up to the next 15-minute slot; when it
//     runs and the member still holds the spot, they leave the list and the spot goes to
//     the next person (fillSpot again). Run once the spot was accepted or declined, it
//     changes nothing.
//   server/jobs/handlers.ts      handlers["spot-opened"] carries that job out.
//
import { and, asc, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier.slice("@root/".length));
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

// Noon in the chapter (America/Los_Angeles, UTC-8 in February). Times below
// are written in UTC with the Pacific time beside them.
const NOON = new Date("2027-02-10T20:00:00Z");
const NINE_PM = "2027-02-11T05:00:00Z"; // Feb 10, 9:00 pm
const TEN_AM_NEXT = "2027-02-11T18:00:00Z"; // Feb 11, 10:00 am

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOON);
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
  for (const name of ["requirements", "events", "waiting-list"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });

  const reqActions = await load("@root/server/actions/requirements.ts");
  const actions = await load("@root/server/actions/events.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");

  const setter = await grantedOnly("set-requirements");
  const service = (
    await reqActions.createRequirement(
      db,
      { memberId: setter.id },
      { name: "Service", kind: "hours" },
    )
  ).data.id as string;
  const creator = await grantedOnly("edit-all-calendars");
  const actor = { memberId: creator.id };

  const base = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });
  const makeEvent = async (over: Record<string, unknown> = {}) => {
    const r = await actions.createEvent(db, actor, base(over));
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.data.id as string;
  };
  const setSetting = async (name: string, value: string) => {
    await db
      .insert(s.chapterSettings)
      .values({ name, value })
      .onConflictDoUpdate({ target: s.chapterSettings.name, set: { value } });
  };
  const at = (iso: string) => clock.pinClock(new Date(iso));
  const person = async () => {
    const m = await member();
    return { id: m.id as string, actor: { memberId: m.id as string } };
  };
  type Person = Awaited<ReturnType<typeof person>>;

  /** Signs members up through the real action, until the event is full. */
  const fill = async (eventId: string, count: number) => {
    const people: Person[] = [];
    for (let i = 0; i < count; i++) {
      const p = await person();
      const r = await actions.signUpForEvent(db, p.actor, { id: eventId });
      if (!r.ok) throw new Error(JSON.stringify(r));
      people.push(p);
    }
    return people;
  };
  /** Members join the waiting list one second apart, so their order is fixed. */
  const join = async (
    eventId: string,
    askFirst: boolean[],
    from = NOON.getTime(),
  ) => {
    const people: Person[] = [];
    for (let i = 0; i < askFirst.length; i++) {
      clock.pinClock(new Date(from + (i + 1) * 1000));
      const p = await person();
      const r = await actions.joinWaitlist(db, p.actor, {
        eventId,
        askFirst: askFirst[i],
      });
      if (!r.ok) throw new Error(JSON.stringify(r));
      people.push(p);
    }
    return people;
  };
  const waiting = async (eventId: string) =>
    (await db
      .select()
      .from(s.eventWaitlist)
      .where(eq(s.eventWaitlist.eventId, eventId))
      .orderBy(asc(s.eventWaitlist.joinedAt))) as {
      memberId: string;
      askFirst: boolean;
      holdUntil: Date | null;
    }[];
  const waitingIds = async (eventId: string) =>
    (await waiting(eventId)).map((r) => r.memberId);
  const signedUp = async (eventId: string) =>
    (
      (await db
        .select({ memberId: s.eventSignUps.memberId })
        .from(s.eventSignUps)
        .where(
          and(
            eq(s.eventSignUps.eventId, eventId),
            isNull(s.eventSignUps.cancelledAt),
          ),
        )) as { memberId: string }[]
    ).map((r) => r.memberId);
  const notes = async (memberId: string, kind: string) =>
    (await db
      .select()
      .from(s.notifications)
      .where(
        and(
          eq(s.notifications.memberId, memberId),
          eq(s.notifications.kind, kind),
        ),
      )) as unknown[];
  const job = async (eventId: string, memberId: string) =>
    (
      await db
        .select()
        .from(s.scheduledJob)
        .where(eq(s.scheduledJob.key, `waitlist-hold:${eventId}:${memberId}`))
    )[0] as { kind: string; runAt: Date } | undefined;
  /** Carries out the hold's job the way QStash's call does, at its time. */
  const runHoldJob = async (eventId: string, memberId: string) => {
    const j = await job(eventId, memberId);
    // A job taken away when the spot was answered is as good as one that does nothing.
    if (!j) return false;
    clock.pinClock(j.runAt);
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    await outbox.processOutbox(db, handlers, {
      forJob: `waitlist-hold:${eventId}:${memberId}`,
    });
    return true;
  };

  return {
    ...t,
    s,
    actions,
    clock,
    actor,
    creator,
    grantedOnly,
    base,
    makeEvent,
    setSetting,
    at,
    person,
    fill,
    join,
    waiting,
    waitingIds,
    signedUp,
    notes,
    job,
    runHoldJob,
  };
}

const text = (r: unknown) => JSON.stringify(r);

describe("The waiting-list switch", () => {
  it("Confirm the event page's waiting list has a switch named waiting-list", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(FEATURES.map((f: { name: string }) => f.name)).toContain(
      "waiting-list",
    );
  });

  it("Confirm every waiting-list action answers not found while the waiting-list switch is off, and nothing changes", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [waiter] = await w.join(id, [false]);
    const newcomer = await w.person();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "waiting-list"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const calls = [
      w.actions.joinWaitlist(w.db, newcomer.actor, {
        eventId: id,
        askFirst: false,
      }),
      w.actions.leaveWaitlist(w.db, waiter!.actor, { eventId: id }),
      w.actions.acceptSpot(w.db, waiter!.actor, { eventId: id }),
      w.actions.declineSpot(w.db, waiter!.actor, { eventId: id }),
    ];
    for (const r of await Promise.all(calls)) {
      expect(r.ok).toBe(false);
      expect(["not-found", "forbidden"]).toContain(r.error);
    }
    expect(await w.waitingIds(id)).toEqual([waiter!.id]);
    expect(await w.signedUp(id)).toEqual([holder!.id]);
  });

  it("Confirm a spot that opens while the waiting-list switch is off moves nobody in", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [waiter] = await w.join(id, [false]);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "waiting-list"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    w.at(NOON.toISOString());
    const r = await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    expect(r.ok, text(r)).toBe(true);
    expect(await w.signedUp(id)).toEqual([]);
    expect(await w.waitingIds(id)).toEqual([waiter!.id]);
  });
});

describe("Joining the waiting list", () => {
  it("Confirm members who join a full event are placed in the order they joined", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 2 });
    await w.fill(id, 2);
    const people = await w.join(id, [false, false, false]);
    expect(await w.waitingIds(id)).toEqual(people.map((p) => p.id));
  });

  it("Confirm a member is refused joining an event that still has room, or one they are already signed up for, and nothing is saved", async () => {
    const w = await world();
    const roomy = await w.makeEvent({ attendanceLimit: 3 });
    await w.fill(roomy, 1);
    const full = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(full, 1);
    const joiner = await w.person();
    const room = await w.actions.joinWaitlist(w.db, joiner.actor, {
      eventId: roomy,
      askFirst: false,
    });
    expect(room.ok).toBe(false);
    const own = await w.actions.joinWaitlist(w.db, holder!.actor, {
      eventId: full,
      askFirst: false,
    });
    expect(own.ok).toBe(false);
    expect(await w.waitingIds(roomy)).toEqual([]);
    expect(await w.waitingIds(full)).toEqual([]);
  });

  it("Confirm a member is refused joining once sign-ups have closed", async () => {
    const w = await world();
    const id = await w.makeEvent({
      attendanceLimit: 1,
      signUpsLock: "2027-02-11T12:00",
    });
    await w.fill(id, 1);
    w.at("2027-02-11T20:30:00Z"); // after the lock, 12:30 pm
    const late = await w.person();
    const r = await w.actions.joinWaitlist(w.db, late.actor, {
      eventId: id,
      askFirst: false,
    });
    expect(r.ok).toBe(false);
    expect(await w.waitingIds(id)).toEqual([]);
  });

  it("Confirm that while the ask-me-first setting is off a member's choice of ask me first is not kept, and that while it is on the choice is kept", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    await w.fill(id, 1);
    const [off] = await w.join(id, [true]);
    expect((await w.waiting(id))[0]).toMatchObject({
      memberId: off!.id,
      askFirst: false,
    });
    await w.actions.leaveWaitlist(w.db, off!.actor, { eventId: id });

    await w.setSetting("waitlistAskFirst", "true");
    const [on, auto] = await w.join(id, [true, false]);
    expect(await w.waiting(id)).toEqual([
      expect.objectContaining({ memberId: on!.id, askFirst: true }),
      expect.objectContaining({ memberId: auto!.id, askFirst: false }),
    ]);
  });

  it("Confirm leaving the waiting list takes the member off it and keeps the order of the others", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    await w.fill(id, 1);
    const [a, b, c] = await w.join(id, [false, false, false]);
    const r = await w.actions.leaveWaitlist(w.db, b!.actor, { eventId: id });
    expect(r.ok, text(r)).toBe(true);
    expect(await w.waitingIds(id)).toEqual([a!.id, c!.id]);
  });
});

describe("Leaving a list the member isn't on the way they think", () => {
  it("Confirm leaving after being moved in is refused and keeps the sign-up, while leaving a list already left succeeds quietly", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const r = await w.actions.leaveWaitlist(w.db, holder!.actor, {
      eventId: id,
    });
    expect(r, text(r)).toMatchObject({
      ok: false,
      fieldErrors: {
        "": [
          "You're signed up now, because a spot opened. Cancel your sign-up if you can't come.",
        ],
      },
    });
    expect(await w.signedUp(id)).toEqual([holder!.id]);

    const [waiter] = await w.join(id, [false]);
    for (let i = 0; i < 2; i++) {
      const left = await w.actions.leaveWaitlist(w.db, waiter!.actor, {
        eventId: id,
      });
      expect(left.ok, text(left)).toBe(true);
    }
  });

  it("Confirm leaving just after a spot is held for the member is refused, says to decline it, and the spot stays theirs, while leaving after the hold ran out takes them off", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker, behind] = await w.join(id, [true, true]);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const [held] = await w.waiting(id);
    expect(held!.holdUntil).not.toBeNull();

    const leave = () =>
      w.actions.leaveWaitlist(w.db, asker!.actor, { eventId: id });
    expect(await leave()).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        "": ["A spot is held for you now. Decline it if you don't want it."],
      },
    });
    expect(await w.waitingIds(id)).toEqual([asker!.id, behind!.id]);
    const accepted = await w.actions.acceptSpot(w.db, asker!.actor, {
      eventId: id,
    });
    expect(accepted.ok, text(accepted)).toBe(true);

    await w.actions.cancelEventSignUp(w.db, asker!.actor, { id });
    const [next] = await w.waiting(id);
    w.at(new Date(next!.holdUntil!.getTime() + 60_000).toISOString());
    const late = await w.actions.leaveWaitlist(w.db, behind!.actor, {
      eventId: id,
    });
    expect(late.ok, text(late)).toBe(true);
    expect(await w.waitingIds(id)).toEqual([]);
  });

  it("Confirm leaving answers not found for an event the member can't see and isn't waiting for, and never carries its title", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    await w.fill(id, 1);
    const [waiter] = await w.join(id, [false]);
    const stranger = await w.person();
    const [type] = await w.db
      .insert(w.s.accountTypes)
      .values({ name: "Officer", pluralName: "Officers", sortOrder: 9 })
      .returning();
    w.at(NOON.toISOString());
    const changed = await w.actions.updateEvent(w.db, w.actor, {
      id,
      ...w.base({
        attendanceLimit: 1,
        whoCanSee: { accountTypeIds: [type!.id] },
      }),
    });
    expect(changed.ok, text(changed)).toBe(true);
    expect(await w.waitingIds(id)).toEqual([waiter!.id]);

    expect(
      await w.actions.leaveWaitlist(w.db, stranger.actor, { eventId: id }),
    ).toEqual({ ok: false, error: "not-found" });

    const left = await w.actions.leaveWaitlist(w.db, waiter!.actor, {
      eventId: id,
    });
    expect(left.ok, text(left)).toBe(true);
    expect(JSON.stringify(left)).not.toContain("Beach cleanup");
    expect(await w.waitingIds(id)).toEqual([]);
  });
});

describe("A spot opens", () => {
  it("Confirm a spot that opens goes straight to the next member waiting, who leaves the list and is told at once, and the event stays at its limit", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 2 });
    const [leaver, stays] = await w.fill(id, 2);
    const [first, second] = await w.join(id, [false, false]);
    w.at(NOON.toISOString());
    const r = await w.actions.cancelEventSignUp(w.db, leaver!.actor, { id });
    expect(r.ok, text(r)).toBe(true);
    expect((await w.signedUp(id)).sort()).toEqual(
      [stays!.id, first!.id].sort(),
    );
    expect(await w.waitingIds(id)).toEqual([second!.id]);
    expect(await w.notes(first!.id, "sign-up-confirmed")).toHaveLength(1);
    expect(await w.notes(second!.id, "sign-up-confirmed")).toHaveLength(0);
    expect(await w.job(id, first!.id)).toBeUndefined();
  });

  it("Confirm that with nobody waiting a spot that opens is open to any member allowed to sign up", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    expect(await w.signedUp(id)).toEqual([]);
    const newcomer = await w.person();
    const r = await w.actions.signUpForEvent(w.db, newcomer.actor, { id });
    expect(r.ok, text(r)).toBe(true);
    expect(await w.signedUp(id)).toEqual([newcomer.id]);
  });

  it("Confirm raising the limit moves as many members in from the waiting list as there are new spots, in order", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    await w.fill(id, 1);
    const [a, b, c] = await w.join(id, [false, false, false]);
    w.at(NOON.toISOString());
    const r = await w.actions.updateEvent(w.db, w.actor, {
      id,
      ...w.base({ attendanceLimit: 3 }),
    });
    expect(r.ok, text(r)).toBe(true);
    const inside = await w.signedUp(id);
    expect(inside).toHaveLength(3);
    expect(inside).toEqual(expect.arrayContaining([a!.id, b!.id]));
    expect(inside).not.toContain(c!.id);
    expect(await w.waitingIds(id)).toEqual([c!.id]);
  });

  it("Confirm a spot that opens an hour before the event starts still goes to the next member, and one that opens after sign-ups closed moves nobody in", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [waiter] = await w.join(id, [false]);
    const closed = await w.makeEvent({
      attendanceLimit: 1,
      signUpsLock: "2027-02-11T12:00",
    });
    const [h2] = await w.fill(closed, 1);
    const [w2] = await w.join(closed, [false]);

    w.at("2027-02-11T20:30:00Z"); // after the lock
    const removed = await w.actions.removeFromEventList(w.db, w.actor, {
      eventId: closed,
      memberId: h2!.id,
    });
    expect(removed.ok, text(removed)).toBe(true);
    expect(await w.signedUp(closed)).toEqual([]);
    expect(await w.waitingIds(closed)).toEqual([w2!.id]);

    // An hour before the 2 pm start, with no lock of its own, the other event
    // is still open for sign-ups.
    w.at("2027-03-02T21:00:00Z");
    const r = await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    expect(r.ok, text(r)).toBe(true);
    expect(await w.signedUp(id)).toEqual([waiter!.id]);
  });

  it("Confirm two members leaving a full event at the same moment move exactly two members in from the waiting list, never past the limit", async () => {
    const w = await world();
    for (let round = 0; round < 3; round++) {
      const id = await w.makeEvent({ attendanceLimit: 2 });
      const [a, b] = await w.fill(id, 2);
      const waiters = await w.join(id, [false, false, false]);
      w.at(NOON.toISOString());
      const results = await Promise.all(
        [a!, b!].map((m) => w.actions.cancelEventSignUp(w.db, m.actor, { id })),
      );
      for (const r of results) expect(r.ok, text(results)).toBe(true);
      const inside = await w.signedUp(id);
      expect(inside, `round ${round}`).toHaveLength(2);
      expect(inside.sort()).toEqual([waiters[0]!.id, waiters[1]!.id].sort());
      expect(await w.waitingIds(id)).toEqual([waiters[2]!.id]);
    }
  });
});

describe("Asking first", () => {
  it("Confirm a spot that opens at 9 pm for a member who chose ask me first is held until 10 am the next day, counting only 8 am to 10 pm, with a job at that time and a notification, and nobody else can take it", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker, behind] = await w.join(id, [true, false]);
    w.at(NINE_PM);
    const r = await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    expect(r.ok, text(r)).toBe(true);

    expect(await w.signedUp(id)).toEqual([]);
    const [row] = await w.waiting(id);
    expect(row).toMatchObject({ memberId: asker!.id, askFirst: true });
    expect(row!.holdUntil).toEqual(new Date(TEN_AM_NEXT));
    const j = await w.job(id, asker!.id);
    expect(j).toMatchObject({ kind: "spot-opened" });
    expect(j!.runAt).toEqual(new Date(TEN_AM_NEXT));
    expect(await w.notes(asker!.id, "spot-opened")).toHaveLength(1);
    expect(await w.notes(asker!.id, "sign-up-confirmed")).toHaveLength(0);
    expect(await w.notes(behind!.id, "spot-opened")).toHaveLength(0);

    // The held spot is not open to anyone else, member waiting or not.
    const stranger = await w.person();
    for (const p of [stranger, behind!]) {
      const taken = await w.actions.signUpForEvent(w.db, p.actor, { id });
      expect(taken.ok).toBe(false);
    }
    expect(await w.signedUp(id)).toEqual([]);
  });

  it("Confirm a hold that would end at 10:07 am has its job at the next 15-minute slot, 10:15 am, so it never ends early", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker] = await w.join(id, [true]);
    w.at("2027-02-11T05:07:00Z"); // 9:07 pm
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const j = await w.job(id, asker!.id);
    expect(j!.runAt).toEqual(new Date("2027-02-11T18:15:00Z"));
    const [row] = await w.waiting(id);
    expect(row!.holdUntil!.getTime()).toBeGreaterThanOrEqual(
      new Date("2027-02-11T18:07:00Z").getTime(),
    );
    expect(row!.holdUntil!.getTime()).toBeLessThanOrEqual(j!.runAt.getTime());
  });

  it("Confirm a spot that opens at 3 am starts counting at 8 am, so the hold ends at 11 am the same day", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    await w.join(id, [true]);
    w.at("2027-02-11T11:00:00Z"); // 3 am
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const [row] = await w.waiting(id);
    expect(row!.holdUntil).toEqual(new Date("2027-02-11T19:00:00Z")); // 11 am
  });

  it("Confirm a changed hold length and waking hours are used by the next hold", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    await w.setSetting("waitlistHoldHours", "1");
    await w.setSetting("wakingHoursStart", "09:00");
    await w.setSetting("wakingHoursEnd", "17:00");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    await w.join(id, [true]);
    w.at("2027-02-11T00:30:00Z"); // 4:30 pm: half an hour left in the day
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const [row] = await w.waiting(id);
    expect(row!.holdUntil).toEqual(new Date("2027-02-11T17:30:00Z")); // 9:30 am
  });

  it("Confirm a hold never runs past the time sign-ups close", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({
      attendanceLimit: 1,
      signUpsLock: "2027-02-11T09:00", // 9 am, an hour before the hold would end
    });
    const [holder] = await w.fill(id, 1);
    const [asker] = await w.join(id, [true]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const lock = new Date("2027-02-11T17:00:00Z");
    const [row] = await w.waiting(id);
    expect(row!.holdUntil).toEqual(lock);
    expect((await w.job(id, asker!.id))!.runAt.getTime()).toBeLessThanOrEqual(
      lock.getTime(),
    );
  });

  it("Confirm inside the last 3 hours before sign-ups close a spot goes straight to the next member whatever they chose, and just outside them it is held", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const lock = { signUpsLock: "2027-02-11T12:00" }; // noon, 20:00Z

    const inside = await w.makeEvent({ attendanceLimit: 1, ...lock });
    const [h1] = await w.fill(inside, 1);
    const [asker] = await w.join(inside, [true]);
    w.at("2027-02-11T17:30:00Z"); // 9:30 am, 2.5 hours before
    await w.actions.cancelEventSignUp(w.db, h1!.actor, { id: inside });
    expect(await w.signedUp(inside)).toEqual([asker!.id]);
    expect(await w.waitingIds(inside)).toEqual([]);
    expect(await w.notes(asker!.id, "sign-up-confirmed")).toHaveLength(1);

    const outside = await w.makeEvent({ attendanceLimit: 1, ...lock });
    w.at(NOON.toISOString());
    const [h2] = await w.fill(outside, 1);
    const [asker2] = await w.join(outside, [true]);
    w.at("2027-02-11T16:30:00Z"); // 8:30 am, 3.5 hours before
    await w.actions.cancelEventSignUp(w.db, h2!.actor, { id: outside });
    expect(await w.signedUp(outside)).toEqual([]);
    const [row] = await w.waiting(outside);
    expect(row).toMatchObject({ memberId: asker2!.id });
    expect(row!.holdUntil).toEqual(new Date("2027-02-11T19:30:00Z")); // 11:30 am
  });

  it("Confirm a member who chose to be moved in at once is moved in at once even while the ask-me-first setting is on", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [auto] = await w.join(id, [false]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    expect(await w.signedUp(id)).toEqual([auto!.id]);
  });

  it("Confirm accepting a held spot signs the member up and takes them off the list, and the hold's job then changes nothing", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker, behind] = await w.join(id, [true, false]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    w.at("2027-02-11T16:00:00Z"); // 8 am
    const r = await w.actions.acceptSpot(w.db, asker!.actor, { eventId: id });
    expect(r.ok, text(r)).toBe(true);
    expect(await w.signedUp(id)).toEqual([asker!.id]);
    expect(await w.waitingIds(id)).toEqual([behind!.id]);

    await w.runHoldJob(id, asker!.id);
    expect(await w.signedUp(id)).toEqual([asker!.id]);
    expect(await w.waitingIds(id)).toEqual([behind!.id]);
  });

  it("Confirm declining a held spot takes the member off the list and sends the spot to the next member", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker, behind] = await w.join(id, [true, false]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const r = await w.actions.declineSpot(w.db, asker!.actor, { eventId: id });
    expect(r.ok, text(r)).toBe(true);
    expect(await w.signedUp(id)).toEqual([behind!.id]);
    expect(await w.waitingIds(id)).toEqual([]);
  });

  it("Confirm a member who holds no spot is refused accepting or declining one", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 1 });
    await w.fill(id, 1);
    const [waiter] = await w.join(id, [false]);
    const outsider = await w.person();
    for (const who of [waiter!, outsider]) {
      expect(
        (await w.actions.acceptSpot(w.db, who.actor, { eventId: id })).ok,
      ).toBe(false);
      expect(
        (await w.actions.declineSpot(w.db, who.actor, { eventId: id })).ok,
      ).toBe(false);
    }
    expect(await w.signedUp(id)).toHaveLength(1);
    expect(await w.waitingIds(id)).toEqual([waiter!.id]);
  });

  it("Confirm a hold that ends without an answer passes the spot to the next member when its slot comes, and the first member is no longer on the list", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker, behind] = await w.join(id, [true, false]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    expect(await w.runHoldJob(id, asker!.id), "the hold's job exists").toBe(
      true,
    );
    expect(await w.signedUp(id)).toEqual([behind!.id]);
    expect(await w.waitingIds(id)).toEqual([]);
    expect(await w.notes(behind!.id, "sign-up-confirmed")).toHaveLength(1);

    // Late, the member who let it lapse is refused.
    const late = await w.actions.acceptSpot(w.db, asker!.actor, {
      eventId: id,
    });
    expect(late.ok).toBe(false);
    expect(await w.signedUp(id)).toEqual([behind!.id]);
  });

  it("Confirm a hold that ends with nobody else waiting leaves the spot open to anyone allowed to sign up", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker] = await w.join(id, [true]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    await w.runHoldJob(id, asker!.id);
    const newcomer = await w.person();
    const r = await w.actions.signUpForEvent(w.db, newcomer.actor, { id });
    expect(r.ok, text(r)).toBe(true);
  });
});

describe("Held spots and the last hours before sign-ups close", () => {
  const LOCK = { signUpsLock: "2027-02-11T12:00" }; // noon, 20:00Z

  /** An event with one spot held for an asker; `openedAt` is when it opened. */
  async function held(
    w: Awaited<ReturnType<typeof world>>,
    openedAt: string,
    over: Record<string, unknown> = {},
  ) {
    const id = await w.makeEvent({ attendanceLimit: 1, ...over });
    const [holder] = await w.fill(id, 1);
    const [asker] = await w.join(id, [true]);
    w.at(openedAt);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    return { id, asker: asker! };
  }
  const spotNotification = async (
    w: Awaited<ReturnType<typeof world>>,
    memberId: string,
  ) => {
    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "notifications", state: "everyone" })
      .onConflictDoNothing();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const [n] = (await w.notes(memberId, "spot-opened")) as { id: string }[];
    return n!.id;
  };
  const pressAccept = async (
    w: Awaited<ReturnType<typeof world>>,
    memberId: string,
    id: string,
  ) =>
    (await load("@root/server/actions/notifications.ts")).actOnNotification(
      w.db,
      { memberId },
      { id, action: "accept-spot" },
    );

  it("Confirm the last 3 hours before sign-ups close are fixed, so with a 1.5-hour hold a spot that opens 2 hours before goes straight to the next member who chose ask me first", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    await w.setSetting("waitlistHoldHours", "1.5");
    const { id, asker } = await held(w, "2027-02-11T18:00:00Z", LOCK); // 10 am
    expect(await w.signedUp(id)).toEqual([asker.id]);
    expect(await w.waitingIds(id)).toEqual([]);
  });

  it("Confirm with a 5-hour hold a spot that opens 4 hours before sign-ups close is held, no later than the time they close", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    await w.setSetting("waitlistHoldHours", "5");
    const { id, asker } = await held(w, "2027-02-11T16:00:00Z", LOCK); // 8 am
    expect(await w.signedUp(id)).toEqual([]);
    const [row] = await w.waiting(id);
    expect(row).toMatchObject({ memberId: asker.id });
    const lock = new Date("2027-02-11T20:00:00Z").getTime();
    expect(row!.holdUntil!.getTime()).toBeLessThanOrEqual(lock);
    expect((await w.job(id, asker.id))!.runAt.getTime()).toBeLessThanOrEqual(
      lock,
    );
  });

  it("Confirm a held spot can't be accepted once its event is cancelled, by acceptSpot or by the notification's Accept spot button, and the member isn't signed up", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const { id, asker } = await held(w, NINE_PM);
    const note = await spotNotification(w, asker.id);
    const cancelled = await w.actions.cancelEvent(w.db, w.actor, {
      id,
      applyTo: "this",
      message: "Rain.",
    });
    expect(cancelled.ok, text(cancelled)).toBe(true);

    const direct = await w.actions.acceptSpot(w.db, asker.actor, {
      eventId: id,
    });
    expect(direct.ok).toBe(false);
    expect(direct.error).toBe("invalid-input");
    const viaButton = await pressAccept(w, asker.id, note);
    expect(viaButton.ok).toBe(false);
    expect(await w.signedUp(id)).toEqual([]);
  });

  it("Confirm with the waiting-list switch off the notification's Accept spot button is refused and the member isn't signed up", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const { id, asker } = await held(w, NINE_PM);
    const note = await spotNotification(w, asker.id);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "waiting-list"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const r = await pressAccept(w, asker.id, note);
    expect(r.ok).toBe(false);
    expect(await w.signedUp(id)).toEqual([]);
  });

  it("Confirm accepting a held spot a second time is safe: it answers ok, the member is signed up once and nothing else changes", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker, behind] = await w.join(id, [true, false]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const first = await w.actions.acceptSpot(w.db, asker!.actor, {
      eventId: id,
    });
    expect(first.ok, text(first)).toBe(true);
    const confirmed = await w.notes(asker!.id, "sign-up-confirmed");
    const again = await w.actions.acceptSpot(w.db, asker!.actor, {
      eventId: id,
    });
    expect(again.ok, text(again)).toBe(true);
    expect(await w.signedUp(id)).toEqual([asker!.id]);
    expect(await w.waitingIds(id)).toEqual([behind!.id]);
    expect(await w.notes(asker!.id, "sign-up-confirmed")).toHaveLength(
      confirmed.length,
    );
  });
});

describe("The waiting-list chapter settings", () => {
  // server/actions/waitlist.ts saveWaitlistSettings(db, actor, { askFirst, holdHours?, waking?: { start, end } })
  // (action "chapter-settings.waiting-list", permission "change-chapter-settings", behind
  // the "waiting-list" switch). Failures are { ok: false, error: "invalid-input", fieldErrors }.
  const settingRows = async (w: Awaited<ReturnType<typeof world>>) =>
    Object.fromEntries(
      (
        (await w.db.select().from(w.s.chapterSettings)) as {
          name: string;
          value: string;
        }[]
      ).map((r) => [r.name, r.value]),
    );
  const save = async (
    w: Awaited<ReturnType<typeof world>>,
    actor: { memberId: string },
    input: Record<string, unknown>,
  ) =>
    (await load("@root/server/actions/waitlist.ts")).saveWaitlistSettings(
      w.db,
      actor,
      input,
    );

  it("Confirm an admin saves a hold of 1.5 hours and waking hours of 9:00 to 17:00, and the next hold uses them", async () => {
    const w = await world();
    const admin = await w.grantedOnly("change-chapter-settings");
    const r = await save(
      w,
      { memberId: admin.id },
      {
        askFirst: true,
        holdHours: 1.5,
        waking: { start: "09:00", end: "17:00" },
      },
    );
    expect(r.ok, text(r)).toBe(true);
    expect(await settingRows(w)).toMatchObject({
      waitlistAskFirst: "true",
      waitlistHoldHours: "1.5",
      wakingHoursStart: "09:00",
      wakingHoursEnd: "17:00",
    });

    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker] = await w.join(id, [true]);
    w.at("2027-02-10T18:00:00Z"); // 10:00 am
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const [row] = await w.waiting(id);
    expect(row!.holdUntil).toEqual(new Date("2027-02-10T19:30:00Z")); // 11:30 am
    expect((await w.job(id, asker!.id))!.runAt).toEqual(
      new Date("2027-02-10T19:30:00Z"),
    );
  });

  it("Confirm a setting nobody touched keeps the other person's value, and one someone else changed since the page showed it is refused", async () => {
    const w = await world();
    const officer = async () => ({
      memberId: (await w.grantedOnly("change-chapter-settings")).id as string,
    });
    const [first, second] = [await officer(), await officer()];
    const ok = async (who: { memberId: string }, input: object) => {
      const r = await save(w, who, input as Record<string, unknown>);
      expect(r.ok, text(r)).toBe(true);
    };
    const nine = { start: "09:00", end: "21:00" };
    await ok(first, { askFirst: false, holdHours: 2, waking: nine });

    await ok(first, { holdHours: 4, loaded: { holdHours: 2 } });
    await ok(second, { askFirst: true, loaded: { askFirst: false } });
    expect(await settingRows(w)).toMatchObject({
      waitlistAskFirst: "true",
      waitlistHoldHours: "4",
      wakingHoursStart: "09:00",
      wakingHoursEnd: "21:00",
    });

    const before = await settingRows(w);
    expect(
      await save(w, second, {
        holdHours: 6,
        waking: { start: "08:00", end: "20:00" },
        loaded: { holdHours: 2, waking: nine },
      }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        "": [
          "This has changed since you opened it. Reload the page to see it.",
        ],
      },
    });
    expect(await settingRows(w)).toEqual(before);
  });

  it("Confirm a hold under 1 hour or over 48, and an end time at or before the start, are refused with the field's message and nothing is saved", async () => {
    const w = await world();
    const admin = await w.grantedOnly("change-chapter-settings");
    const actor = { memberId: admin.id };
    const before = await settingRows(w);
    for (const holdHours of [0.5, 0, 49]) {
      const r = await save(w, actor, { askFirst: true, holdHours });
      expect(r.ok).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(r.fieldErrors.holdHours).toEqual([
        "Enter a hold from 1 to 48 hours.",
      ]);
    }
    for (const waking of [
      { start: "17:00", end: "09:00" },
      { start: "09:00", end: "09:00" },
    ]) {
      const r = await save(w, actor, { askFirst: true, waking });
      expect(r.ok).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(r.fieldErrors.waking).toEqual([
        "Enter an end time after the start time.",
      ]);
    }
    expect(await settingRows(w)).toEqual(before);
  });

  it("Confirm a member without Change chapter settings is refused saving the waiting-list settings, and nothing is saved", async () => {
    const w = await world();
    const other = await w.grantedOnly("change-the-menu");
    const before = await settingRows(w);
    const r = await save(
      w,
      { memberId: other.id },
      {
        askFirst: true,
        holdHours: 2,
      },
    );
    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(await settingRows(w)).toEqual(before);
  });

  it("Confirm a changed hold length applies only to holds that start after the save, so a spot already held keeps its deadline", async () => {
    const w = await world();
    const admin = await w.grantedOnly("change-chapter-settings");
    await w.setSetting("waitlistAskFirst", "true");
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [asker] = await w.join(id, [true]);
    w.at(NINE_PM);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    const [held] = await w.waiting(id);
    expect(held!.holdUntil).toEqual(new Date(TEN_AM_NEXT));
    const runAt = (await w.job(id, asker!.id))!.runAt;

    const r = await save(
      w,
      { memberId: admin.id },
      {
        askFirst: true,
        holdHours: 1,
      },
    );
    expect(r.ok, text(r)).toBe(true);
    const [after] = await w.waiting(id);
    expect(after!.holdUntil).toEqual(new Date(TEN_AM_NEXT));
    expect((await w.job(id, asker!.id))!.runAt).toEqual(runAt);
  });
});

describe("Changing the list as someone who can edit the event", () => {
  it("Confirm the organiser adds and removes members after sign-ups have locked, the people added are told, and a member who can't edit the event is refused", async () => {
    const w = await world();
    const id = await w.makeEvent({
      attendanceLimit: 5,
      signUpsLock: "2027-02-11T12:00",
    });
    const [a, b] = [await w.person(), await w.person()];
    w.at("2027-02-11T21:00:00Z"); // an hour after the lock
    const added = await w.actions.addToEventList(w.db, w.actor, {
      eventId: id,
      memberIds: [a.id, b.id],
    });
    expect(added.ok, text(added)).toBe(true);
    expect((await w.signedUp(id)).sort()).toEqual([a.id, b.id].sort());
    expect(await w.notes(a.id, "sign-up-confirmed")).toHaveLength(1);
    expect(await w.notes(b.id, "sign-up-confirmed")).toHaveLength(1);

    const removed = await w.actions.removeFromEventList(w.db, w.actor, {
      eventId: id,
      memberId: a.id,
    });
    expect(removed.ok, text(removed)).toBe(true);
    expect(await w.signedUp(id)).toEqual([b.id]);

    const plain = await w.person();
    const extra = await w.person();
    const refusedAdd = await w.actions.addToEventList(w.db, plain.actor, {
      eventId: id,
      memberIds: [extra.id],
    });
    expect(refusedAdd.ok).toBe(false);
    expect(refusedAdd.error).toBe("forbidden");
    const refusedRemove = await w.actions.removeFromEventList(
      w.db,
      plain.actor,
      { eventId: id, memberId: b.id },
    );
    expect(refusedRemove.ok).toBe(false);
    expect(refusedRemove.error).toBe("forbidden");
    expect(await w.signedUp(id)).toEqual([b.id]);
  });

  it("Confirm adding people to a full event is allowed, puts it over its limit and moves nobody in from the waiting list, and a member on the waiting list who is added leaves it", async () => {
    const w = await world();
    const id = await w.makeEvent({ attendanceLimit: 2 });
    await w.fill(id, 2);
    const [first, second, third] = await w.join(id, [false, false, false]);
    const extra = await w.person();
    w.at(NOON.toISOString());
    const r = await w.actions.addToEventList(w.db, w.actor, {
      eventId: id,
      memberIds: [extra.id, second!.id],
    });
    expect(r.ok, text(r)).toBe(true);
    expect(await w.signedUp(id)).toHaveLength(4);
    expect(await w.signedUp(id)).toEqual(
      expect.arrayContaining([extra.id, second!.id]),
    );
    expect(await w.waitingIds(id)).toEqual([first!.id, third!.id]);
  });
});

describe("Who can sign up is narrowed while people wait", () => {
  /** An account type, and a way to narrow a one-spot event to those who have it. */
  async function narrowing(w: Awaited<ReturnType<typeof world>>) {
    const [term] = await w.db.select().from(w.s.terms);
    const [type] = await w.db
      .insert(w.s.accountTypes)
      .values({ name: "Officer", pluralName: "Officers", sortOrder: 9 })
      .returning();
    const update = async (id: string, over: Record<string, unknown>) => {
      const r = await w.actions.updateEvent(w.db, w.actor, {
        id,
        ...w.base({ attendanceLimit: 1, ...over }),
      });
      expect(r.ok, text(r)).toBe(true);
    };
    return {
      mayStill: async (...people: { id: string }[]) => {
        for (const p of people)
          await w.db.insert(w.s.memberAccountTypes).values({
            memberId: p.id,
            termId: term.id,
            accountTypeId: type.id,
          });
      },
      narrow: (id: string) =>
        update(id, { whoCanSignUp: { accountTypeIds: [type.id] } }),
      widen: (id: string) =>
        update(id, { whoCanSignUp: "everyone-who-can-see" }),
    };
  }
  /** What a member has been told about a spot. */
  const told = async (
    w: Awaited<ReturnType<typeof world>>,
    memberId: string,
  ) => [
    ...(await w.notes(memberId, "sign-up-confirmed")),
    ...(await w.notes(memberId, "spot-opened")),
  ];

  it("Confirm someone who may no longer sign up is passed over for being moved in, keeps their place and is told nothing, and gets an open spot at once when they may again", async () => {
    const w = await world();
    const n = await narrowing(w);
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [out, may] = await w.join(id, [false, false]);
    await n.mayStill(may!);
    w.at(NOON.toISOString());
    await n.narrow(id);

    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
    expect(await w.signedUp(id)).toEqual([may!.id]);
    expect(await w.waitingIds(id)).toEqual([out!.id]);

    // With only them left in line, the spot stays open.
    await w.actions.cancelEventSignUp(w.db, may!.actor, { id });
    expect(await w.signedUp(id)).toEqual([]);
    expect(await w.waitingIds(id)).toEqual([out!.id]);
    expect(await told(w, out!.id)).toHaveLength(0);

    await n.widen(id);
    expect(await w.signedUp(id)).toEqual([out!.id]);
    expect(await w.waitingIds(id)).toEqual([]);
    expect(await w.notes(out!.id, "sign-up-confirmed")).toHaveLength(1);
  });

  it("Confirm someone who may no longer sign up gets no hold, and the spot is held for the next person who may", async () => {
    const w = await world();
    await w.setSetting("waitlistAskFirst", "true");
    const n = await narrowing(w);
    const id = await w.makeEvent({ attendanceLimit: 1 });
    const [holder] = await w.fill(id, 1);
    const [out, may] = await w.join(id, [true, true]);
    await n.mayStill(may!);
    w.at(NOON.toISOString());
    await n.narrow(id);
    await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });

    const line = await w.waiting(id);
    expect(line.map((r) => r.memberId)).toEqual([out!.id, may!.id]);
    expect(line.map((r) => r.holdUntil !== null)).toEqual([false, true]);
    expect(await w.job(id, out!.id)).toBeUndefined();
    expect(await told(w, out!.id)).toHaveLength(0);
    expect(await w.notes(may!.id, "spot-opened")).toHaveLength(1);
  });

  for (const ending of ["accepted", "declined", "left to run out"] as const) {
    it(`Confirm a spot already held when who can sign up is narrowed stays theirs, and ${ending === "accepted" ? "can still be accepted" : `when it is ${ending} goes to the next person who may sign up`}`, async () => {
      const w = await world();
      await w.setSetting("waitlistAskFirst", "true");
      const n = await narrowing(w);
      const id = await w.makeEvent({ attendanceLimit: 1 });
      const [holder] = await w.fill(id, 1);
      const [held, out, may] = await w.join(id, [true, false, false]);
      await n.mayStill(may!);
      w.at(NINE_PM);
      await w.actions.cancelEventSignUp(w.db, holder!.actor, { id });
      await n.narrow(id);
      expect((await w.waiting(id))[0]!.holdUntil).not.toBeNull();

      if (ending === "accepted") {
        const r = await w.actions.acceptSpot(w.db, held!.actor, {
          eventId: id,
        });
        expect(r.ok, text(r)).toBe(true);
        expect(await w.signedUp(id)).toEqual([held!.id]);
        expect(await w.waitingIds(id)).toEqual([out!.id, may!.id]);
        return;
      }
      if (ending === "declined") {
        const r = await w.actions.declineSpot(w.db, held!.actor, {
          eventId: id,
        });
        expect(r.ok, text(r)).toBe(true);
      } else {
        expect(await w.runHoldJob(id, held!.id), "the hold's job").toBe(true);
      }
      expect(await w.signedUp(id)).toEqual([may!.id]);
      expect(await w.waitingIds(id)).toEqual([out!.id]);
      expect(await told(w, out!.id)).toHaveLength(0);
    });
  }
});
