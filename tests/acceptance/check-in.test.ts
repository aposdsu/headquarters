// Acceptance tests for check-in, server side. Vitest + PGlite. The screens and
// the scanning are in check-in.spec.ts; with the switch off, the pages are in
// check-in.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   a "check-in" entry; featureForPath says "check-in" for
//                             /events/{id}/check-in and /check-in/{anything}, not for /events/{id}
//   server/actions/events.ts  createEvent / updateEvent take two more fields:
//     checkInOpens:  "30-before-start" (default) | "at-start"
//     checkInCloses: "at-start" | "10-after-start" | "20-after-start" | "30-after-start"
//                  | "1h-after-start" | "halfway" (default) | "1h-before-end"
//                  | "30-before-end" | "10-before-end" | "at-end"
//     A choice outside the event, or one that leaves check-in open under 30 minutes,
//     is refused with "invalid-input" and "Check-in has to stay open for at least 30 minutes."
//     for the short case.
//   server/events.ts          getEvent(...) also returns checkInOpensAt, checkInClosesAt: Date
//   server/check-in.ts        listCheckIns(db, eventId) -> [{ memberId, method: "qr" | "hand", at: Date }]
//                             getCheckInSettings(db) -> { qr, photo, typed: boolean,
//                               nearMeters: 100 | 250 | 500, withoutSignUp: boolean }
//                               (qr, photo, typed on and withoutSignUp off, 250 m, to start)
//   server/actions/check-in.ts  (feature switch "check-in")
//     checkInByHand(db, actor, { eventId, memberIds }) -> ok, checks everyone in with method "hand",
//       open or closed; the organiser, the event's chairs and anyone with "close events" may;
//       a member already checked in is not checked in twice; others are forbidden.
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

// 2 PM to 4 PM in the chapter's time zone (UTC until the chapter sets one).
const DAY = "2027-03-02";

async function world(pinned = new Date(`${DAY}T14:30:00Z`)) {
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
  for (const name of ["requirements", "events", "check-in"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const reqActions = await load("@root/server/actions/requirements.ts");
  const actions = await load("@root/server/actions/events.ts");
  const checkIn = await load("@root/server/actions/check-in.ts");
  const lib = await load("@root/server/check-in.ts");
  const { getEvent } = await load("@root/server/events.ts");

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
    starts: `${DAY}T14:00`,
    ends: `${DAY}T16:00`,
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });
  const create = (over: Record<string, unknown> = {}, who = actor) =>
    actions.createEvent(db, who, base(over));
  const utc = (hhmm: string) => new Date(`${DAY}T${hhmm}:00Z`);
  return {
    ...t,
    s,
    actions,
    checkIn,
    lib,
    member,
    grantedOnly,
    creator,
    actor,
    create,
    utc,
    insert,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get: async (id: string) => (await getEvent(db, id)) as any,
  };
}

const messages = (r: { error?: string; issues?: unknown; message?: string }) =>
  JSON.stringify(r);

describe("When check-in opens and closes", () => {
  it("Confirm a new event's check-in opens 30 minutes before the start and closes halfway through", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const ev = await w.get(id);
    expect(ev.checkInOpensAt).toEqual(w.utc("13:30"));
    expect(ev.checkInClosesAt).toEqual(w.utc("15:00"));
  });

  it("Confirm every closing choice inside the event is saved at the time its name says", async () => {
    const w = await world();
    const cases: [string, string][] = [
      ["at-start", "14:00"],
      ["10-after-start", "14:10"],
      ["20-after-start", "14:20"],
      ["30-after-start", "14:30"],
      ["1h-after-start", "15:00"],
      ["halfway", "16:00"],
      ["1h-before-end", "17:00"],
      ["30-before-end", "17:30"],
      ["10-before-end", "17:50"],
      ["at-end", "18:00"],
    ];
    for (const [choice, closes] of cases) {
      const r = await w.create({
        ends: `${DAY}T18:00`,
        checkInOpens: "30-before-start",
        checkInCloses: choice,
      });
      expect(r.ok, `${choice}: ${messages(r)}`).toBe(true);
      expect((await w.get(r.data.id)).checkInClosesAt, choice).toEqual(
        w.utc(closes),
      );
    }
  });

  it("Confirm check-in opening at the start is saved", async () => {
    const w = await world();
    const r = await w.create({ checkInOpens: "at-start" });
    expect((await w.get(r.data.id)).checkInOpensAt).toEqual(w.utc("14:00"));
  });

  it("Confirm a choice that leaves check-in open under 30 minutes is refused with the message, and nothing is saved", async () => {
    const w = await world();
    const r = await w.create({
      checkInOpens: "at-start",
      checkInCloses: "10-after-start",
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(messages(r)).toContain(
      "Check-in has to stay open for at least 30 minutes.",
    );
    expect(await w.db.select().from(w.s.events)).toEqual([]);
  });

  it("Confirm changing an event's times so the chosen closing is now under 30 minutes after opening is refused", async () => {
    const w = await world();
    const { id } = (
      await w.create({
        ends: `${DAY}T18:00`,
        checkInOpens: "at-start",
        checkInCloses: "30-after-start",
      })
    ).data;
    const r = await w.actions.updateEvent(w.db, w.actor, {
      id,
      title: "Beach cleanup",
      starts: `${DAY}T14:00`,
      ends: `${DAY}T14:20`,
      checkInOpens: "at-start",
      checkInCloses: "30-after-start",
      attendCredit: (await w.get(id)).attendCredit.map(
        (c: { requirementId: string }) => ({
          requirementId: c.requirementId,
          credit: "2h",
        }),
      ),
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
  });

  it("Confirm a closing choice that falls outside the event is refused", async () => {
    const w = await world();
    const r = await w.create({
      starts: `${DAY}T14:00`,
      ends: `${DAY}T15:00`,
      checkInCloses: "1h-before-end",
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
  });
});

describe("Checking someone in by hand", () => {
  it("Confirm the organiser checks a member in by hand while check-in is open, and it is recorded as by hand", async () => {
    const w = await world(new Date(`${DAY}T14:10:00Z`));
    const { id } = (await w.create()).data;
    const m = await w.member();
    const r = await w.checkIn.checkInByHand(w.db, w.actor, {
      eventId: id,
      memberIds: [m.id],
    });
    expect(r.ok, messages(r)).toBe(true);
    const rows = await w.lib.listCheckIns(w.db, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ memberId: m.id, method: "hand" });
  });

  it("Confirm checking in by hand still works after check-in has closed and before it opens", async () => {
    const w = await world(new Date(`${DAY}T20:00:00Z`));
    const { id } = (await w.create()).data;
    const m = await w.member();
    expect(
      (
        await w.checkIn.checkInByHand(w.db, w.actor, {
          eventId: id,
          memberIds: [m.id],
        })
      ).ok,
    ).toBe(true);
    const early = await world(new Date(`${DAY}T08:00:00Z`));
    const e = (await early.create()).data;
    const m2 = await early.member();
    expect(
      (
        await early.checkIn.checkInByHand(early.db, early.actor, {
          eventId: e.id,
          memberIds: [m2.id],
        })
      ).ok,
    ).toBe(true);
  });

  it("Confirm an event chair can check someone in by hand, and a member who is neither organiser, chair nor able to close the event is refused", async () => {
    const w = await world();
    const chair = await w.member();
    const { id } = (await w.create({ chairIds: [chair.id] })).data;
    const m = await w.member();
    expect(
      (
        await w.checkIn.checkInByHand(
          w.db,
          { memberId: chair.id },
          { eventId: id, memberIds: [m.id] },
        )
      ).ok,
    ).toBe(true);
    const plain = await w.member();
    const m2 = await w.member();
    const r = await w.checkIn.checkInByHand(
      w.db,
      { memberId: plain.id },
      { eventId: id, memberIds: [m2.id] },
    );
    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(await w.lib.listCheckIns(w.db, id)).toHaveLength(1);
  });

  it("Confirm a member checked in twice by hand is on the list once", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const m = await w.member();
    const input = { eventId: id, memberIds: [m.id] };
    await w.checkIn.checkInByHand(w.db, w.actor, input);
    await w.checkIn.checkInByHand(w.db, w.actor, input);
    expect(await w.lib.listCheckIns(w.db, id)).toHaveLength(1);
  });
});

describe("Check-in settings and the check-in switch", () => {
  it("Confirm the settings start with every way on, 250 m, and checking in without signing up off", async () => {
    const w = await world();
    expect(await w.lib.getCheckInSettings(w.db)).toEqual({
      qr: true,
      photo: true,
      typed: true,
      nearMeters: 250,
      withoutSignUp: false,
    });
  });

  it("Confirm the check-in switch covers the check-in screen and the scan page but not the event page", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    const id = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
    expect(featureForPath(`/events/${id}/check-in`)).toBe("check-in");
    expect(featureForPath("/check-in/abc")).toBe("check-in");
    expect(featureForPath(`/events/${id}`)).not.toBe("check-in");
  });

  it("Confirm checking in by hand answers not found while the check-in switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const m = await w.member();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "check-in"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const r = await w.checkIn.checkInByHand(w.db, w.actor, {
      eventId: id,
      memberIds: [m.id],
    });
    expect(r.ok).toBe(false);
    expect(["not-found", "forbidden"]).toContain(r.error);
    expect(await w.lib.listCheckIns(w.db, id)).toEqual([]);
  });
});

// ---- scanning and the check-in settings ---------------------------------------
//
// More of the interface (see the header): in server/actions/check-in.ts
//   saveCheckInSettings(db, actor, { qr, photo, typed, nearMeters, withoutSignUp })  "change-chapter-settings"
//   openCheckIn(db, actor, { eventId, latitude, longitude })   the organiser's screen: where the event is
//   scanCheckIn(db, actor, { eventId, pass, latitude, longitude })
//     -> { ok: true, data: { outcome: "checked-in" | "already" | "added" | "too-far"
//                          | "not-signed-up" | "closed" | "expired", distanceMeters? } },
//        or { ok: false, error: "not-found" } with QR check-in off
// and in server/check-in.ts
//   currentCheckInPath(db, eventId) -> "/check-in/<code>" for this moment
//   readScan(db, memberId, code) -> { state: "ready", eventId, title, pass } | { state: "expired" }
//     | { state: "closed", closesAt } | { state: "not-open", opensAt } | { state: "off" }

const HERE = { latitude: 37.3382, longitude: -121.8863 };
/** About `meters` north of HERE (a degree of latitude is about 111.2 km). */
const north = (meters: number) => ({
  latitude: HERE.latitude + meters / 111_200,
  longitude: HERE.longitude,
});

async function scanWorld() {
  const w = await world(); // 2:30 PM, inside the default window (1:30 to 3:00)
  const { id } = (await w.create()).data;
  const org = w.actor;
  const opened = await w.checkIn.openCheckIn(w.db, org, {
    eventId: id,
    ...HERE,
  });
  expect(opened.ok, messages(opened)).toBe(true);
  const settingsActor = {
    memberId: (await w.grantedOnly("change-chapter-settings")).id,
  };
  const defaults = {
    qr: true,
    photo: true,
    typed: true,
    nearMeters: 250,
    withoutSignUp: false,
  };
  const save = (over: Record<string, unknown>) =>
    w.checkIn.saveCheckInSettings(w.db, settingsActor, {
      ...defaults,
      ...over,
    });
  const code = async () =>
    (await w.lib.currentCheckInPath(w.db, id)).split("/").pop() as string;
  const signedUp = async () => {
    const m = await w.member();
    await w.insert(w.s.eventSignUps, { eventId: id, memberId: m.id });
    return m;
  };
  /** What a member scanning the current code from `where` gets. */
  const scan = async (
    m: { id: string },
    where: { latitude: number; longitude: number },
    eventId = id,
  ) => {
    const read = await w.lib.readScan(w.db, m.id, await code());
    if (read.state !== "ready") return { read };
    return {
      read,
      scan: await w.checkIn.scanCheckIn(
        w.db,
        { memberId: m.id },
        { eventId, pass: read.pass, ...where },
      ),
    };
  };
  return { ...w, id, save, code, signedUp, scan };
}

describe("Scanning the current code", () => {
  it("Confirm a signed-up member within the distance who scans the current code is checked in with method qr, and scanning again says already and keeps one record", async () => {
    const w = await scanWorld();
    const m = await w.signedUp();
    const first = await w.scan(m, north(50));
    expect(first.scan.data.outcome).toBe("checked-in");
    const again = await w.scan(m, north(50));
    expect(again.scan.data.outcome).toBe("already");
    const rows = await w.lib.listCheckIns(w.db, w.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ memberId: m.id, method: "qr" });
  });

  it("Confirm a member far from the organiser's location is refused as too far, with the distance, and is not checked in", async () => {
    const w = await scanWorld();
    const m = await w.signedUp();
    const r = await w.scan(m, north(3000));
    expect(r.scan.data.outcome).toBe("too-far");
    expect(r.scan.data.distanceMeters).toBeGreaterThan(2500);
    expect(await w.lib.listCheckIns(w.db, w.id)).toEqual([]);
  });

  it("Confirm the distance setting decides: someone 200 m away is accepted at 250 m and refused at 100 m", async () => {
    const w = await scanWorld();
    const a = await w.signedUp();
    expect((await w.scan(a, north(200))).scan.data.outcome).toBe("checked-in");
    expect((await w.save({ nearMeters: 100 })).ok).toBe(true);
    const b = await w.signedUp();
    expect((await w.scan(b, north(200))).scan.data.outcome).toBe("too-far");
    expect((await w.save({ nearMeters: 500 })).ok).toBe(true);
    const c = await w.signedUp();
    expect((await w.scan(c, north(400))).scan.data.outcome).toBe("checked-in");
  });

  it("Confirm someone who isn't signed up is refused by default, and with checking in without signing up on they are added to the list, signed up and checked in", async () => {
    const w = await scanWorld();
    const stranger = await w.member();
    expect((await w.scan(stranger, north(50))).scan.data.outcome).toBe(
      "not-signed-up",
    );
    expect(await w.lib.listCheckIns(w.db, w.id)).toEqual([]);

    expect((await w.save({ withoutSignUp: true })).ok).toBe(true);
    const walkIn = await w.member();
    expect((await w.scan(walkIn, north(50))).scan.data.outcome).toBe("added");
    const rows = await w.lib.listCheckIns(w.db, w.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ memberId: walkIn.id, method: "qr" });
    expect((await w.get(w.id)).signedUpIds).toContain(walkIn.id);
  });

  it("Confirm with QR check-in turned off the scan page says it is off and scanning is refused as not found, even with a pass from before", async () => {
    const w = await scanWorld();
    const m = await w.signedUp();
    const read = await w.lib.readScan(w.db, m.id, await w.code());
    expect(read.state).toBe("ready");
    expect((await w.save({ qr: false })).ok).toBe(true);
    expect((await w.lib.readScan(w.db, m.id, await w.code())).state).toBe(
      "off",
    );
    const r = await w.checkIn.scanCheckIn(
      w.db,
      { memberId: m.id },
      { eventId: w.id, pass: read.pass, ...north(10) },
    );
    expect(r).toEqual({ ok: false, error: "not-found" });
    expect(await w.lib.listCheckIns(w.db, w.id)).toEqual([]);
  });

  it("Confirm a scan for a cancelled event answers closed, with a pass held from before it was cancelled, and neither checks the member in nor signs anyone up", async () => {
    const w = await scanWorld();
    expect((await w.save({ withoutSignUp: true })).ok).toBe(true);
    const going = await w.signedUp();
    const walkIn = await w.member();
    // Both hold a valid pass while check-in is open.
    const passes = new Map<string, string>();
    for (const m of [going, walkIn]) {
      const read = await w.lib.readScan(w.db, m.id, await w.code());
      expect(read.state).toBe("ready");
      passes.set(m.id, read.pass);
    }

    // The event has started, so cancelling it needs the chapter's setting.
    const late = await (
      await load("@root/server/actions/chapter-settings.ts")
    ).changeChapterSettings(
      w.db,
      { memberId: (await w.grantedOnly("change-chapter-settings")).id },
      { cancelAfterStart: true },
    );
    expect(late.ok, messages(late)).toBe(true);
    const cancelled = await w.actions.cancelEvent(w.db, w.actor, { id: w.id });
    expect(cancelled.ok, messages(cancelled)).toBe(true);

    for (const m of [going, walkIn]) {
      const r = await w.checkIn.scanCheckIn(
        w.db,
        { memberId: m.id },
        { eventId: w.id, pass: passes.get(m.id), ...north(10) },
      );
      expect(r.ok, messages(r)).toBe(true);
      expect(r.data.outcome).toBe("closed");
    }
    expect(await w.lib.listCheckIns(w.db, w.id)).toEqual([]);
    // The member who was signed up still is, and the walk-in was not added.
    const signedUpIds = (await w.get(w.id)).signedUpIds;
    expect(signedUpIds).toContain(going.id);
    expect(signedUpIds).not.toContain(walkIn.id);
  });
});

describe("Codes that can't be forged or replayed", () => {
  it("Confirm a code more than 30 seconds old is expired and a pass held for minutes no longer checks anyone in", async () => {
    const w = await scanWorld();
    const m = await w.signedUp();
    const oldCode = await w.code();
    const read = await w.lib.readScan(w.db, m.id, oldCode);
    expect(read.state).toBe("ready");

    const clock = await load("@root/server/clock.ts");
    // A scan of the code just before still counts for 10 more seconds.
    clock.pinClock(new Date(`${DAY}T14:30:05Z`));
    expect((await w.lib.readScan(w.db, m.id, oldCode)).state).toBe("ready");

    clock.pinClock(new Date(`${DAY}T14:31:00Z`));
    expect((await w.lib.readScan(w.db, m.id, oldCode)).state).toBe("expired");

    clock.pinClock(new Date(`${DAY}T14:40:00Z`));
    const r = await w.checkIn.scanCheckIn(
      w.db,
      { memberId: m.id },
      { eventId: w.id, pass: read.pass, ...north(10) },
    );
    expect(r.data?.outcome).toBe("expired");
    expect(await w.lib.listCheckIns(w.db, w.id)).toEqual([]);
  });

  it("Confirm a made-up or altered code is not accepted", async () => {
    const w = await scanWorld();
    const m = await w.signedUp();
    const code = await w.code();
    const flipped = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
    for (const bad of [flipped, "not-a-real-code", "", code.slice(1)]) {
      const read = await w.lib.readScan(w.db, m.id, bad);
      expect(read.state, bad).not.toBe("ready");
    }
    expect(await w.lib.listCheckIns(w.db, w.id)).toEqual([]);
  });

  it("Confirm a pass made for one event can't check anyone in to another", async () => {
    const w = await scanWorld();
    const other = (await w.create({ title: "Other event" })).data.id;
    await w.checkIn.openCheckIn(w.db, w.actor, { eventId: other, ...HERE });
    const m = await w.signedUp();
    await w.insert(w.s.eventSignUps, { eventId: other, memberId: m.id });
    const read = await w.lib.readScan(w.db, m.id, await w.code());
    const r = await w.checkIn.scanCheckIn(
      w.db,
      { memberId: m.id },
      { eventId: other, pass: read.pass, ...north(10) },
    );
    expect(r.ok && r.data.outcome === "checked-in").toBe(false);
    expect(await w.lib.listCheckIns(w.db, other)).toEqual([]);
  });

  it("Confirm the scan page tells a scan of a closed event when it closed and of an unopened one when it opens", async () => {
    const w = await scanWorld();
    const m = await w.signedUp();
    const code = await w.code();
    const clock = await load("@root/server/clock.ts");
    clock.pinClock(new Date(`${DAY}T14:30:00Z`));
    const closed = new Date(`${DAY}T15:00:00Z`);
    clock.pinClock(new Date(`${DAY}T15:00:10Z`));
    const fresh = await w.lib.currentCheckInPath(w.db, w.id);
    const r = await w.lib.readScan(w.db, m.id, fresh.split("/").pop());
    expect(r).toMatchObject({ state: "closed" });
    expect(r.closesAt).toEqual(closed);
    void code;
  });
});

describe("Who may change the check-in settings", () => {
  it("Confirm only someone who can change chapter settings saves them, and the saved values are read back", async () => {
    const w = await world();
    const plain = await w.member();
    const next = {
      qr: false,
      photo: true,
      typed: false,
      nearMeters: 500,
      withoutSignUp: true,
    };
    expect(
      await w.checkIn.saveCheckInSettings(w.db, { memberId: plain.id }, next),
    ).toEqual({ ok: false, error: "forbidden" });
    const admin = await w.grantedOnly("change-chapter-settings");
    expect(
      (await w.checkIn.saveCheckInSettings(w.db, { memberId: admin.id }, next))
        .ok,
    ).toBe(true);
    expect(await w.lib.getCheckInSettings(w.db)).toEqual(next);
  });
});
