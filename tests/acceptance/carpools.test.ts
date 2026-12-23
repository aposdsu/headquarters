// Acceptance tests for carpools, server side. Vitest + PGlite. The screens are
// in carpools.spec.ts; with the switch off, the pages are in
// carpools.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts      a "carpools" entry; featureForPath says "carpools"
//                                for /events/{id}/carpools, not for /events/{id}
//   server/actions/carpools.ts   (feature switch "carpools"; every action needs the
//                                member to have an uncancelled sign-up for the event)
//     offerToDrive(db, actor, { eventId, seats, leavingFrom?, leavingAt? })
//     changeSeats(db, actor, { eventId, seats })   fewer seats than riders is
//         refused "invalid-input" with "You have 2 riders, so you need at least 2 seats."
//     takeSeat(db, actor, { eventId, driverId })   the member is in no car yet;
//         when the car is full it is refused with "That seat was just taken."
//     leaveCar(db, actor, { eventId })
//     stopDriving(db, actor, { eventId })          the riders get one notification each
//         (a row in `notifications` whose href is /events/{id}/carpools) and are in no car
//   server/actions/events.ts     cancelEventSignUp(db, actor, { id }) also stops driving
//                                (riders told, as stopDriving does) or leaves the car
//   server/carpools.ts           listCars(db, eventId) -> [{ driverId, seats, seatsLeft,
//                                  leavingFrom: string | null, riderIds: string[] }]
//     Once the event is cancelled or closed, every action is refused with
//     "This event was cancelled, so its carpools can't be changed." or "This
//     event is closed, so its carpools can't be changed." and nothing changes.
// Every action answers { ok: true, data } or { ok: false, error }, with
// "forbidden" for a member who isn't signed up and "not-found" or "forbidden"
// while the switch is off.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

// Pinned inside the term and before the event, so the tests don't depend on today's date.
async function world(pinned = new Date("2027-03-02T12:00:00Z")) {
  (await load("@root/server/clock.ts")).pinClock(pinned);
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
  for (const name of ["requirements", "events", "carpools"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const reqActions = await load("@root/server/actions/requirements.ts");
  const events = await load("@root/server/actions/events.ts");
  const actions = await load("@root/server/actions/carpools.ts");
  const lib = await load("@root/server/carpools.ts");

  const setter = await grantedOnly("set-requirements");
  const service = (
    await reqActions.createRequirement(
      db,
      { memberId: setter.id },
      { name: "Service", kind: "hours" },
    )
  ).data.id as string;
  const creator = await grantedOnly("edit-all-calendars");
  const made = await events.createEvent(
    db,
    { memberId: creator.id },
    {
      title: "Beach cleanup",
      starts: "2027-03-02T14:00",
      ends: "2027-03-02T16:00",
      attendCredit: [{ requirementId: service, credit: "2h" }],
    },
  );
  const eventId = made.data.id as string;
  /** A member signed up for the event, as the actor the actions take. */
  const rider = async () => {
    const m = await member();
    await insert(s.eventSignUps, { eventId, memberId: m.id });
    return { id: m.id, actor: { memberId: m.id } };
  };
  return { ...t, s, actions, lib, eventId, member, rider };
}

const messages = (r: unknown) => JSON.stringify(r);

describe("Offering to drive", () => {
  it("Confirm a member signed up for the event who offers to drive with 3 seats is listed as a driver with 3 seats", async () => {
    const w = await world();
    const d = await w.rider();
    const r = await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 3,
      leavingFrom: "Aztec Student Union lot",
    });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([
      expect.objectContaining({
        driverId: d.id,
        seats: 3,
        seatsLeft: 3,
        leavingFrom: "Aztec Student Union lot",
        riderIds: [],
      }),
    ]);
  });

  it("Confirm a member who is not signed up, or whose sign-up was cancelled, is refused when offering to drive or taking a seat, and nothing is saved", async () => {
    const w = await world();
    const d = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 2,
    });
    const outsider = { memberId: (await w.member()).id };
    const cancelled = await w.rider();
    await w.db
      .update(w.s.eventSignUps)
      .set({ cancelledAt: new Date() })
      .where(eq(w.s.eventSignUps.memberId, cancelled.id));
    for (const who of [outsider, cancelled.actor]) {
      const offer = await w.actions.offerToDrive(w.db, who, {
        eventId: w.eventId,
        seats: 2,
      });
      expect(offer.ok).toBe(false);
      expect(offer.error).toBe("forbidden");
      const take = await w.actions.takeSeat(w.db, who, {
        eventId: w.eventId,
        driverId: d.id,
      });
      expect(take.ok).toBe(false);
      expect(take.error).toBe("forbidden");
    }
    const cars = await w.lib.listCars(w.db, w.eventId);
    expect(cars).toHaveLength(1);
    expect(cars[0].riderIds).toEqual([]);
  });
});

describe("Offering to drive twice", () => {
  const car = { seats: 3, leavingFrom: "Aztec Student Union lot" };

  it("Confirm sending the same offer again succeeds and makes one car, while an offer with other seats from another tab is refused, says so, and changes nothing", async () => {
    const w = await world();
    const d = await w.rider();
    const offer = (over = {}) =>
      w.actions.offerToDrive(w.db, d.actor, {
        eventId: w.eventId,
        ...car,
        ...over,
      });
    for (let i = 0; i < 2; i++) {
      const same = await offer();
      expect(same.ok, messages(same)).toBe(true);
    }
    for (const over of [
      { seats: 5 },
      { leavingFrom: "Lot 12" },
      { leavingAt: 600 },
    ]) {
      expect(await offer(over)).toMatchObject({
        ok: false,
        error: "invalid-input",
        fieldErrors: {
          "": [
            "You're already driving, so nothing was saved. Use Change seats on your car.",
          ],
        },
      });
    }
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([
      expect.objectContaining({ ...car, leavingAt: null }),
    ]);
  });
});

describe("Carpools of an event that's over with", () => {
  for (const [how, set, words] of [
    [
      "cancelled",
      { cancelledAt: new Date("2027-03-02T12:30:00Z") },
      "This event was cancelled, so its carpools can't be changed.",
    ],
    [
      "closed",
      { closedAt: new Date("2027-03-03T12:00:00Z") },
      "This event is closed, so its carpools can't be changed.",
    ],
  ] as const) {
    it(`Confirm once an event is ${how} nobody can offer to drive, change seats, take a seat, leave a car or stop driving, and the cars stay as they were`, async () => {
      const w = await world();
      const d = await w.rider();
      const riding = await w.rider();
      const other = await w.rider();
      const on = { eventId: w.eventId };
      await w.actions.offerToDrive(w.db, d.actor, { ...on, seats: 3 });
      await w.actions.takeSeat(w.db, riding.actor, { ...on, driverId: d.id });
      const before = await w.lib.listCars(w.db, w.eventId);
      await w.db
        .update(w.s.events)
        .set(set)
        .where(eq(w.s.events.id, w.eventId));

      for (const r of [
        await w.actions.offerToDrive(w.db, other.actor, { ...on, seats: 2 }),
        await w.actions.changeSeats(w.db, d.actor, { ...on, seats: 5 }),
        await w.actions.takeSeat(w.db, other.actor, { ...on, driverId: d.id }),
        await w.actions.leaveCar(w.db, riding.actor, on),
        await w.actions.stopDriving(w.db, d.actor, on),
      ]) {
        expect(r).toMatchObject({
          ok: false,
          error: "invalid-input",
          fieldErrors: { "": [words] },
        });
      }
      expect(await w.lib.listCars(w.db, w.eventId)).toEqual(before);
      expect(await w.db.select().from(w.s.notifications)).toEqual([]);
    });
  }
});

describe("Taking a seat", () => {
  it("Confirm taking a seat drops the seats left by one and puts the member in that car", async () => {
    const w = await world();
    const d = await w.rider();
    const r1 = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 3,
    });
    const r = await w.actions.takeSeat(w.db, r1.actor, {
      eventId: w.eventId,
      driverId: d.id,
    });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([
      expect.objectContaining({ seatsLeft: 2, riderIds: [r1.id] }),
    ]);
  });

  it("Confirm when two members take the last seat at the same moment only one gets it, and the other is told the seat was just taken", async () => {
    const w = await world();
    const d = await w.rider();
    const a = await w.rider();
    const b = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 1,
    });
    const take = (who: { actor: { memberId: string } }) =>
      w.actions.takeSeat(w.db, who.actor, {
        eventId: w.eventId,
        driverId: d.id,
      });
    const results = await Promise.all([take(a), take(b)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const loser = results.find((r) => !r.ok);
    expect(messages(loser)).toContain("That seat was just taken.");
    const [car] = await w.lib.listCars(w.db, w.eventId);
    expect(car.seatsLeft).toBe(0);
    expect(car.riderIds).toHaveLength(1);
  });

  it("Confirm taking a seat in a full car is refused", async () => {
    const w = await world();
    const d = await w.rider();
    const a = await w.rider();
    const b = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 1,
    });
    await w.actions.takeSeat(w.db, a.actor, {
      eventId: w.eventId,
      driverId: d.id,
    });
    const r = await w.actions.takeSeat(w.db, b.actor, {
      eventId: w.eventId,
      driverId: d.id,
    });
    expect(r.ok).toBe(false);
    expect(messages(r)).toContain("That seat was just taken.");
  });
});

describe("A driver stopping", () => {
  it("Confirm when a driver stops driving their riders are each told and are in no car, and the car is gone", async () => {
    const w = await world();
    const d = await w.rider();
    const a = await w.rider();
    const b = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 3,
    });
    for (const who of [a, b]) {
      await w.actions.takeSeat(w.db, who.actor, {
        eventId: w.eventId,
        driverId: d.id,
      });
    }
    const r = await w.actions.stopDriving(w.db, d.actor, {
      eventId: w.eventId,
    });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([]);
    for (const who of [a, b]) {
      const told = await w.db
        .select()
        .from(w.s.notifications)
        .where(eq(w.s.notifications.memberId, who.id));
      expect(told, who.id).toHaveLength(1);
      expect(told[0].href).toBe(`/events/${w.eventId}/carpools`);
    }
    const driverTold = await w.db
      .select()
      .from(w.s.notifications)
      .where(eq(w.s.notifications.memberId, d.id));
    expect(driverTold).toEqual([]);
    // Unassigned, they can take a seat in another car.
    const other = await w.rider();
    await w.actions.offerToDrive(w.db, other.actor, {
      eventId: w.eventId,
      seats: 2,
    });
    const again = await w.actions.takeSeat(w.db, a.actor, {
      eventId: w.eventId,
      driverId: other.id,
    });
    expect(again.ok, messages(again)).toBe(true);
  });

  it("Confirm changing seats to fewer than the riders is refused with the message and the car is unchanged", async () => {
    const w = await world();
    const d = await w.rider();
    const a = await w.rider();
    const b = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 3,
    });
    for (const who of [a, b]) {
      await w.actions.takeSeat(w.db, who.actor, {
        eventId: w.eventId,
        driverId: d.id,
      });
    }
    const r = await w.actions.changeSeats(w.db, d.actor, {
      eventId: w.eventId,
      seats: 1,
    });
    expect(r.ok).toBe(false);
    expect(messages(r)).toContain(
      "You have 2 riders, so you need at least 2 seats.",
    );
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([
      expect.objectContaining({ seats: 3, seatsLeft: 1 }),
    ]);
  });
});

// Closing an event starts "Drove" ticked for everyone who is a driver in
// listCars, so a driver is listed for as long as their car exists, with or
// without riders, and not once they stop driving or leave the event's list.
describe("A driver or rider cancelling their sign-up", () => {
  it("Confirm when a driver cancels their sign-up their riders are each told and are in no car, and the driver is no longer listed", async () => {
    const w = await world();
    const events = await load("@root/server/actions/events.ts");
    const d = await w.rider();
    const a = await w.rider();
    const b = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 3,
    });
    for (const who of [a, b]) {
      await w.actions.takeSeat(w.db, who.actor, {
        eventId: w.eventId,
        driverId: d.id,
      });
    }
    const r = await events.cancelEventSignUp(w.db, d.actor, { id: w.eventId });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([]);
    for (const who of [a, b]) {
      const told = await w.db
        .select()
        .from(w.s.notifications)
        .where(eq(w.s.notifications.memberId, who.id));
      expect(told, who.id).toHaveLength(1);
      expect(told[0].href).toBe(`/events/${w.eventId}/carpools`);
    }
    const driverTold = await w.db
      .select()
      .from(w.s.notifications)
      .where(eq(w.s.notifications.memberId, d.id));
    expect(driverTold).toEqual([]);
    // Unassigned, they can take a seat in another car.
    const other = await w.rider();
    await w.actions.offerToDrive(w.db, other.actor, {
      eventId: w.eventId,
      seats: 2,
    });
    const again = await w.actions.takeSeat(w.db, a.actor, {
      eventId: w.eventId,
      driverId: other.id,
    });
    expect(again.ok, messages(again)).toBe(true);
  });

  it("Confirm a driver with no riders who cancels their sign-up, or who stops driving, is no longer listed as a driver", async () => {
    const w = await world();
    const events = await load("@root/server/actions/events.ts");
    const cancelling = await w.rider();
    const stopping = await w.rider();
    const staying = await w.rider();
    for (const who of [cancelling, stopping, staying]) {
      await w.actions.offerToDrive(w.db, who.actor, {
        eventId: w.eventId,
        seats: 2,
      });
    }
    // A car with no riders still counts as offered.
    const before = await w.lib.listCars(w.db, w.eventId);
    expect(before.map((c: { driverId: string }) => c.driverId).sort()).toEqual(
      [cancelling.id, stopping.id, staying.id].sort(),
    );
    const cancelled = await events.cancelEventSignUp(w.db, cancelling.actor, {
      id: w.eventId,
    });
    expect(cancelled.ok, messages(cancelled)).toBe(true);
    const stopped = await w.actions.stopDriving(w.db, stopping.actor, {
      eventId: w.eventId,
    });
    expect(stopped.ok, messages(stopped)).toBe(true);
    const after = await w.lib.listCars(w.db, w.eventId);
    expect(after.map((c: { driverId: string }) => c.driverId)).toEqual([
      staying.id,
    ]);
  });

  it("Confirm a rider who cancels their sign-up leaves the car, the seat is free again, and the driver is not told", async () => {
    const w = await world();
    const events = await load("@root/server/actions/events.ts");
    const d = await w.rider();
    const a = await w.rider();
    const b = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 1,
    });
    await w.actions.takeSeat(w.db, a.actor, {
      eventId: w.eventId,
      driverId: d.id,
    });
    const r = await events.cancelEventSignUp(w.db, a.actor, { id: w.eventId });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([
      expect.objectContaining({ driverId: d.id, seatsLeft: 1, riderIds: [] }),
    ]);
    const driverTold = await w.db
      .select()
      .from(w.s.notifications)
      .where(eq(w.s.notifications.memberId, d.id));
    expect(driverTold).toEqual([]);
    const taken = await w.actions.takeSeat(w.db, b.actor, {
      eventId: w.eventId,
      driverId: d.id,
    });
    expect(taken.ok, messages(taken)).toBe(true);
  });
});

describe("The carpools switch", () => {
  it("Confirm the carpools switch covers the carpools page but not the event page", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    const id = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
    expect(featureForPath(`/events/${id}/carpools`)).toBe("carpools");
    expect(featureForPath(`/events/${id}`)).not.toBe("carpools");
  });

  it("Confirm every carpool action answers not found while the carpools switch is off, even for a signed-up member, and nothing changes", async () => {
    const w = await world();
    const d = await w.rider();
    const a = await w.rider();
    await w.actions.offerToDrive(w.db, d.actor, {
      eventId: w.eventId,
      seats: 2,
    });
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "carpools"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const calls = [
      w.actions.offerToDrive(w.db, a.actor, { eventId: w.eventId, seats: 2 }),
      w.actions.takeSeat(w.db, a.actor, {
        eventId: w.eventId,
        driverId: d.id,
      }),
      w.actions.changeSeats(w.db, d.actor, { eventId: w.eventId, seats: 4 }),
      w.actions.leaveCar(w.db, a.actor, { eventId: w.eventId }),
      w.actions.stopDriving(w.db, d.actor, { eventId: w.eventId }),
    ];
    for (const r of await Promise.all(calls)) {
      expect(r.ok).toBe(false);
      expect(["not-found", "forbidden"]).toContain(r.error);
    }
    expect(await w.lib.listCars(w.db, w.eventId)).toEqual([
      expect.objectContaining({ driverId: d.id, seats: 2, riderIds: [] }),
    ]);
  });
});
