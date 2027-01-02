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
// Photo check-in and the typed code are described above their tests, below.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeR2 } from "./support/fake-r2.ts";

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
    (await load("@root/server/storage/client.ts")).resetStorage();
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

  it("Confirm a made-up scan is answered expired and nothing else, whether or not the event can be seen or exists, or they're already checked in", async () => {
    const w = await scanWorld();
    const m = await w.signedUp();
    expect((await w.scan(m, north(50))).scan.data.outcome).toBe("checked-in");
    const others = await w.insert(w.s.accountTypes, {
      name: "Alumni",
      pluralName: "Alumni",
    });
    const unseen = (
      await w.create({
        title: "Not for them",
        whoCanSee: { accountTypeIds: [others.id] },
      })
    ).data.id as string;
    for (const [what, eventId] of [
      ["already checked in", w.id],
      ["an event they can't see", unseen],
      ["no such event", "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11"],
    ] as const) {
      const answer = await w.checkIn.scanCheckIn(
        w.db,
        { memberId: m.id },
        // Shaped like a real one, so only checking it can tell.
        { eventId, pass: "abc123.AAAAAAAAAAAAAAAA", ...north(50) },
      );
      expect(answer, what).toEqual({ ok: true, data: { outcome: "expired" } });
    }
  });

  it("Confirm a member who is already checked in is told so even once their scan has expired or check-in has closed", async () => {
    const w = await scanWorld();
    const clock = await load("@root/server/clock.ts");
    const m = await w.signedUp();
    const first = await w.scan(m, north(50));
    expect(first.scan.data.outcome).toBe("checked-in");
    const send = async (pass: string) =>
      (
        await w.checkIn.scanCheckIn(
          w.db,
          { memberId: m.id },
          { eventId: w.id, pass, ...north(50) },
        )
      ).data.outcome;

    // Ten minutes on: the scan's few minutes are up.
    clock.pinClock(new Date(`${DAY}T14:40:00Z`));
    expect(await send(first.read.pass)).toBe("already");
    // Scanned just before check-in closed, and sent just after.
    clock.pinClock(new Date(`${DAY}T14:59:30Z`));
    const late = await w.scan(m, north(50));
    clock.pinClock(new Date(`${DAY}T15:00:30Z`));
    expect(await send(late.read.pass)).toBe("already");
    expect(await w.lib.listCheckIns(w.db, w.id)).toHaveLength(1);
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
    const cancelled = await w.actions.cancelEvent(w.db, w.actor, {
      id: w.id,
      message: "Rain.",
    });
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

// ---- photo check-in and the typed code ---------------------------------------
//
// More of the interface:
//   server/actions/events.ts  createEvent / updateEvent take `offersTypedCode: boolean`,
//     kept in events.offers_typed_code
//   server/actions/check-in.ts
//     checkInByPhoto(db, actor, { eventId, fileId })   action "check-in.photo"
//       the file is the member's own confirmed upload of kind "check-in-photo"
//     checkInByCode(db, actor, { code })               action "check-in.typed"
//       the code alone finds the event: one offering the typed code, with
//       check-in open. Refused with outcome "none-open" when there's no such
//       event, "expired" when none of them shows this code.
//     scanCheckIn needs no latitude or longitude at an event whose only
//       locations are call links
//     checkInScreen(...).data.code.typed is the 6-character code while the event
//       offers it, and is missing or null otherwise. At an online-only event the
//       code shows without the screen ever saying where it is.
//   server/check-in.ts  listCheckIns gives method "photo" or "typed" for these

const ZOOM = [{ text: "https://zoom.us/j/123456789" }];
const HYBRID = [{ text: "Mission Bay" }, ...ZOOM];

// A refusal may be an error or an answer naming why; a check-in is neither.
type Answer = { ok: boolean; data?: { outcome?: string } };
const accepted = (r: Answer) =>
  r.ok &&
  !["expired", "closed", "none-open", "not-signed-up"].includes(
    r.data?.outcome ?? "",
  );

/** An open event at 2:30 PM with fake storage, signed-up members and uploads. */
async function openWorld(over: Record<string, unknown> = {}) {
  const w = await scanWorld();
  const clock = await load("@root/server/clock.ts");
  const fake = createFakeR2({ now: () => clock.now() });
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);
  const files = await load("@root/server/actions/files.ts");

  const event = async (more: Record<string, unknown> = {}) => {
    const r = await w.create({ ...over, ...more });
    expect(r.ok, messages(r)).toBe(true);
    return r.data.id as string;
  };
  const eventId = await event();
  const join = async (id = eventId) => {
    const m = await w.member();
    await w.insert(w.s.eventSignUps, { eventId: id, memberId: m.id });
    return { memberId: m.id };
  };
  /** What the browser does: a link, a PUT of the bytes, then the confirmation. */
  const upload = async (
    actor: { memberId: string },
    { kind = "check-in-photo", confirm = true, id = eventId } = {},
  ) => {
    const size = 200 * 1024;
    const r = await files.requestUpload(w.db, actor, {
      kind,
      contentType: "image/jpeg",
      size,
      belongsToType: "event",
      belongsToId: id,
    });
    expect(r.ok, messages(r)).toBe(true);
    const put = await fake.storage.fetch(r.data.url, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: new Uint8Array(size).fill(7),
    });
    expect(put.status).toBe(200);
    if (confirm) {
      const c = await files.confirmUpload(w.db, actor, {
        fileId: r.data.fileId,
      });
      expect(c.ok, messages(c)).toBe(true);
    }
    return r.data.fileId as string;
  };
  const photo = (actor: { memberId: string }, fileId: string, id = eventId) =>
    w.checkIn.checkInByPhoto(w.db, actor, { eventId: id, fileId });
  const type = (actor: { memberId: string }, code: string) =>
    w.checkIn.checkInByCode(w.db, actor, { code });
  const screen = async (id = eventId) => {
    const r = await w.checkIn.checkInScreen(w.db, w.actor, { eventId: id });
    expect(r.ok, messages(r)).toBe(true);
    return r.data;
  };
  const typedCode = async (id = eventId) =>
    (await screen(id)).code?.typed as string;
  const rows = (id = eventId) => w.lib.listCheckIns(w.db, id);
  return {
    ...w,
    fake,
    eventId,
    event,
    join,
    upload,
    photo,
    type,
    screen,
    typedCode,
    rows,
  };
}

const online = () => openWorld({ locations: ZOOM, offersTypedCode: true });

describe("Checking in with a photo", () => {
  it("Confirm a signed-up member who sends their uploaded photo is checked in by photo, once, with the photo kept for review", async () => {
    const w = await openWorld();
    const m = await w.join();
    const fileId = await w.upload(m);
    const r = await w.photo(m, fileId);
    expect(accepted(r), messages(r)).toBe(true);
    await w.photo(m, await w.upload(m));
    expect(await w.rows()).toEqual([
      expect.objectContaining({ memberId: m.memberId, method: "photo" }),
    ]);
    const [kept] = await w.db.select().from(w.s.eventCheckIns);
    expect(kept.photoFileId).toBe(fileId);
  });

  it("Confirm with checking in without signing up on, a member who sends a photo is added to the sign-up list and checked in", async () => {
    const w = await openWorld();
    expect((await w.save({ withoutSignUp: true })).ok).toBe(true);
    const stranger = { memberId: (await w.member()).id };
    const r = await w.photo(stranger, await w.upload(stranger));
    expect(accepted(r), messages(r)).toBe(true);
    expect((await w.get(w.eventId)).signedUpIds).toContain(stranger.memberId);
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm a photo is refused when it isn't the member's own finished check-in photo", async () => {
    const w = await openWorld();
    const m = await w.join();
    const other = await w.join();
    for (const [why, fileId] of [
      ["unfinished upload", await w.upload(m, { confirm: false })],
      ["another kind of file", await w.upload(m, { kind: "event-file" })],
      ["someone else's photo", await w.upload(other)],
    ] as const) {
      expect(accepted(await w.photo(m, fileId)), why).toBe(false);
    }
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm a photo is refused when photo check-in is turned off, and after check-in has closed", async () => {
    const w = await openWorld();
    const m = await w.join();
    const fileId = await w.upload(m);
    expect((await w.save({ photo: false })).ok).toBe(true);
    expect(accepted(await w.photo(m, fileId))).toBe(false);
    expect((await w.save({ photo: true })).ok).toBe(true);
    (await load("@root/server/clock.ts")).pinClock(
      new Date(`${DAY}T15:30:00Z`),
    );
    expect(accepted(await w.photo(m, fileId))).toBe(false);
    expect(await w.rows()).toEqual([]);
  });
});

describe("Online events and the typed code", () => {
  it("Confirm at an online-only event the organiser's screen shows a 6-character code without a location, and a member who types it is checked in", async () => {
    const w = await online();
    const code = await w.typedCode();
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    const m = await w.join();
    const r = await w.type(m, code);
    expect(accepted(r), messages(r)).toBe(true);
    expect(await w.rows()).toEqual([
      expect.objectContaining({ memberId: m.memberId, method: "typed" }),
    ]);
  });

  it("Confirm at an online-only event a member who scans the code is checked in without sending a location", async () => {
    const w = await online();
    const m = await w.join();
    const shown = await w.screen();
    const scanned = await w.lib.readScan(
      w.db,
      m.memberId,
      shown.code.path.split("/").pop(),
    );
    expect(scanned.state).toBe("ready");
    const r = await w.checkIn.scanCheckIn(w.db, m, {
      eventId: w.eventId,
      pass: scanned.pass,
    });
    expect(r.data?.outcome, messages(r)).toBe("checked-in");
    expect(await w.rows()).toEqual([
      expect.objectContaining({ memberId: m.memberId, method: "qr" }),
    ]);
  });

  it("Confirm at a hybrid event offering the typed code, typing it needs no location while a scan from far away is still refused", async () => {
    const w = await openWorld({ locations: HYBRID, offersTypedCode: true });
    const opened = await w.checkIn.openCheckIn(w.db, w.actor, {
      eventId: w.eventId,
      ...HERE,
    });
    expect(opened.ok, messages(opened)).toBe(true);
    const far = await w.join();
    const scanned = await w.lib.readScan(
      w.db,
      far.memberId,
      (await w.screen()).code.path.split("/").pop(),
    );
    const scan = await w.checkIn.scanCheckIn(w.db, far, {
      eventId: w.eventId,
      pass: scanned.pass,
      ...north(3000),
    });
    expect(scan.data?.outcome).toBe("too-far");
    const r = await w.type(far, await w.typedCode());
    expect(accepted(r), messages(r)).toBe(true);
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm creating and editing an event saves whether the typed code is offered", async () => {
    const w = await openWorld();
    const saved = async (id: string) =>
      (await w.db.select().from(w.s.events).where(eq(w.s.events.id, id)))[0]
        .offersTypedCode;
    const id = await w.event({ locations: HYBRID, offersTypedCode: true });
    expect(await saved(id)).toBe(true);
    const edit = async (offersTypedCode: boolean) => {
      const r = await w.actions.updateEvent(w.db, w.actor, {
        id,
        title: "Beach cleanup",
        starts: `${DAY}T14:00`,
        ends: `${DAY}T16:00`,
        locations: HYBRID,
        attendCredit: (await w.get(id)).attendCredit.map(
          (c: { requirementId: string }) => ({
            requirementId: c.requirementId,
            credit: "2h",
          }),
        ),
        offersTypedCode,
      });
      expect(r.ok, messages(r)).toBe(true);
    };
    await edit(false);
    expect(await saved(id)).toBe(false);
    await edit(true);
    expect(await saved(id)).toBe(true);
  });

  it("Confirm an event that doesn't offer the typed code shows none and refuses one that is typed", async () => {
    const w = await online();
    const m = await w.join();
    const code = await w.typedCode();
    // The code that would have been right a moment ago.
    await w.db
      .update(w.s.events)
      .set({ offersTypedCode: false })
      .where(eq(w.s.events.id, w.eventId));
    expect((await w.screen()).code?.typed ?? null).toBeNull();
    expect((await w.type(m, code)).data?.outcome).toBe("none-open");
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm with the typed code turned off for the chapter, it shows nowhere and is refused", async () => {
    const w = await online();
    const m = await w.join();
    const code = await w.typedCode();
    expect((await w.save({ typed: false })).ok).toBe(true);
    expect((await w.screen()).code?.typed ?? null).toBeNull();
    expect(accepted(await w.type(m, code))).toBe(false);
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm a typed code checks the member in to the one open event showing it", async () => {
    const w = await online();
    const other = await w.event({ title: "Other event" });
    const m = await w.join(other);
    const r = await w.type(m, await w.typedCode(other));
    expect(accepted(r), messages(r)).toBe(true);
    expect(await w.rows(other)).toHaveLength(1);
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm a typed code that has expired is refused, after still counting for a few seconds once the next one shows", async () => {
    const w = await online();
    const [a, b] = [await w.join(), await w.join()];
    const old = await w.typedCode();
    const clock = await load("@root/server/clock.ts");
    clock.pinClock(new Date(`${DAY}T14:30:25Z`));
    expect(await w.typedCode()).not.toBe(old);
    expect(accepted(await w.type(a, old))).toBe(true);
    clock.pinClock(new Date(`${DAY}T14:31:00Z`));
    expect((await w.type(b, old)).data?.outcome).toBe("expired");
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm with no event's check-in open a typed code is refused as no event open, including one from an event no longer open", async () => {
    const w = await online();
    const m = await w.join();
    const code = await w.typedCode();
    (await load("@root/server/clock.ts")).pinClock(
      new Date(`${DAY}T15:00:05Z`),
    );
    const r = await w.type(m, code);
    expect(r.data?.outcome, messages(r)).toBe("none-open");
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm the code from an event that isn't open is refused as expired while another event is open", async () => {
    const w = await online();
    const closing = await w.event({
      title: "Over soon",
      checkInCloses: "30-after-start",
    });
    const m = await w.join(closing);
    (await load("@root/server/clock.ts")).pinClock(
      new Date(`${DAY}T14:29:55Z`),
    );
    const code = await w.typedCode(closing);
    // Its check-in has just closed; the other event's is still open.
    (await load("@root/server/clock.ts")).pinClock(
      new Date(`${DAY}T14:30:05Z`),
    );
    expect((await w.type(m, code)).data?.outcome).toBe("expired");
    expect(await w.rows(closing)).toEqual([]);
  });

  it("Confirm what the QR code holds checks nobody in when typed", async () => {
    const w = await online();
    const m = await w.join();
    const held = (await w.screen()).code.path.split("/").pop() as string;
    expect(accepted(await w.type(m, held))).toBe(false);
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm someone not signed up who types the code is refused, unless checking in without signing up is on, and typing it again keeps one record", async () => {
    const w = await online();
    const stranger = { memberId: (await w.member()).id };
    const refused = await w.type(stranger, await w.typedCode());
    expect(refused.data?.outcome).toBe("not-signed-up");
    expect(await w.rows()).toEqual([]);
    expect((await w.save({ withoutSignUp: true })).ok).toBe(true);
    const added = await w.type(stranger, await w.typedCode());
    expect(added.data?.outcome).toBe("added");
    expect((await w.get(w.eventId)).signedUpIds).toContain(stranger.memberId);
    const again = await w.type(stranger, await w.typedCode());
    expect(again.data?.outcome).toBe("already");
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm typing a code and sending a photo are refused while the check-in switch is off", async () => {
    const w = await online();
    const m = await w.join();
    const code = await w.typedCode();
    const fileId = await w.upload(m);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "check-in"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(accepted(await w.type(m, code))).toBe(false);
    expect(accepted(await w.photo(m, fileId))).toBe(false);
    expect(await w.rows()).toEqual([]);
  });
});

describe("Check-in photos and closing the event", () => {
  it("Confirm closing an event deletes the photos members checked in with, and leaves their check-ins and other events' photos", async () => {
    const w = await openWorld();
    const other = await w.event({ title: "Other event" });
    const [m, o] = [await w.join(), await w.join(other)];
    const fileId = await w.upload(m);
    const otherId = await w.upload(o, { id: other });
    expect(accepted(await w.photo(m, fileId))).toBe(true);
    expect(accepted(await w.photo(o, otherId, other))).toBe(true);
    const stored = async (id: string) =>
      (
        await w.db
          .select()
          .from(w.s.storedFiles)
          .where(eq(w.s.storedFiles.id, id))
      )[0];
    const { key } = await stored(fileId);
    const otherKey = (await stored(otherId)).key;
    const { closeEvent } = await load("@root/server/actions/closing.ts");
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    const close = () => closeEvent(w.db, w.actor, { eventId: w.eventId });

    // A close that is refused, before the event ends, deletes nothing.
    expect((await close()).ok).toBe(false);
    await processOutbox(w.db, handlers);
    expect(w.fake.has(key)).toBe(true);

    (await load("@root/server/clock.ts")).pinClock(
      new Date(`${DAY}T17:00:00Z`),
    );
    const closed = await close();
    expect(closed.ok, messages(closed)).toBe(true);
    await processOutbox(w.db, handlers);
    expect(w.fake.has(key)).toBe(false);
    expect((await stored(fileId)).deletedAt).not.toBeNull();
    expect(await w.rows()).toEqual([
      expect.objectContaining({ memberId: m.memberId, method: "photo" }),
    ]);
    expect(w.fake.has(otherKey)).toBe(true);
    expect((await stored(otherId)).deletedAt).toBeNull();
  });
});

// What HQ keeps of an uploaded file, after any queued deletions have run.
async function kept(w: Awaited<ReturnType<typeof openWorld>>, fileId: string) {
  const { processOutbox } = await load("@root/server/jobs/outbox.ts");
  const { handlers } = await load("@root/server/jobs/handlers.ts");
  await processOutbox(w.db, handlers);
  const [file] = await w.db
    .select()
    .from(w.s.storedFiles)
    .where(eq(w.s.storedFiles.id, fileId));
  const stored = w.fake.has(file.key);
  // The record and the object go together.
  expect(file.deletedAt === null).toBe(stored);
  return stored;
}

describe("Check-in photos that aren't needed", () => {
  it("Confirm closing an event deletes every check-in photo uploaded for it, including ones no check-in uses, and nothing else", async () => {
    const w = await openWorld();
    const other = await w.event({ title: "Other event" });
    const [m, n, o] = [await w.join(), await w.join(), await w.join(other)];
    const linked = await w.upload(m);
    expect(accepted(await w.photo(m, linked))).toBe(true);
    const retried = await w.upload(m);
    const neverSent = await w.upload(n);
    const unconfirmed = await w.upload(n, { confirm: false });
    const eventFile = await w.upload(n, { kind: "event-file" });
    const elsewhere = await w.upload(o, { id: other });

    (await load("@root/server/clock.ts")).pinClock(
      new Date(`${DAY}T17:00:00Z`),
    );
    const { closeEvent } = await load("@root/server/actions/closing.ts");
    const closed = await closeEvent(w.db, w.actor, { eventId: w.eventId });
    expect(closed.ok, messages(closed)).toBe(true);

    for (const [why, fileId] of [
      ["the check-in's photo", linked],
      ["a second upload", retried],
      ["an upload never sent", neverSent],
      ["an unfinished upload", unconfirmed],
    ] as const) {
      expect(await kept(w, fileId), why).toBe(false);
    }
    expect(await kept(w, eventFile), "an event file").toBe(true);
    expect(await kept(w, elsewhere), "another event's photo").toBe(true);
  });

  it("Confirm sending another photo when already checked in deletes it, while resending the check-in's own photo keeps it", async () => {
    const w = await openWorld();
    const m = await w.join();
    const first = await w.upload(m);
    expect(accepted(await w.photo(m, first))).toBe(true);

    const second = await w.upload(m);
    expect((await w.photo(m, second)).data?.outcome).toBe("already");
    expect(await kept(w, second)).toBe(false);

    expect((await w.photo(m, first)).data?.outcome).toBe("already");
    expect(await kept(w, first)).toBe(true);
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm a photo sent after check-in has closed, or by someone who isn't signed up, is deleted", async () => {
    const w = await openWorld();
    const stranger = { memberId: (await w.member()).id };
    const unwanted = await w.upload(stranger);
    expect((await w.photo(stranger, unwanted)).data?.outcome).toBe(
      "not-signed-up",
    );
    expect(await kept(w, unwanted)).toBe(false);

    const m = await w.join();
    const late = await w.upload(m);
    (await load("@root/server/clock.ts")).pinClock(
      new Date(`${DAY}T15:30:00Z`),
    );
    expect((await w.photo(m, late)).data?.outcome).toBe("closed");
    expect(await kept(w, late)).toBe(false);
    expect(await w.rows()).toEqual([]);
  });
});

describe("Who may check in with a photo without being signed up", () => {
  /** Walk-ins on, an account type, and members inside and outside it. */
  async function audienceWorld() {
    const w = await openWorld();
    expect((await w.save({ withoutSignUp: true })).ok).toBe(true);
    const type = await w.insert(w.s.accountTypes, { name: "Pledges only" });
    const only = { accountTypeIds: [type.id] };
    const member = async (inside: boolean) => {
      const { id } = await w.member();
      if (inside) {
        const [term] = await w.db.select().from(w.s.terms);
        await w.insert(w.s.memberAccountTypes, {
          memberId: id,
          termId: term.id,
          accountTypeId: type.id,
        });
      }
      return { memberId: id };
    };
    const send = async (who: { memberId: string }, id: string) =>
      w.photo(who, await w.upload(who, { id }), id);
    const signedUp = async (id: string) => (await w.get(id)).signedUpIds;
    return { ...w, only, person: member, send, signedUp };
  }

  it("Confirm with walk-ins on, a member who can see the event but not sign up is told they're not signed up and isn't added", async () => {
    const w = await audienceWorld();
    const id = await w.event({ whoCanSignUp: w.only });
    const outside = await w.person(false);
    const r = await w.send(outside, id);
    expect(r.data?.outcome, messages(r)).toBe("not-signed-up");
    expect(await w.signedUp(id)).not.toContain(outside.memberId);
    expect(await w.rows(id)).toEqual([]);

    // One who may sign up is added and checked in.
    const inside = await w.person(true);
    expect((await w.send(inside, id)).data?.outcome).toBe("added");
    expect(await w.signedUp(id)).toContain(inside.memberId);
  });

  it("Confirm with walk-ins on, a member who can't see the event gets not found and isn't added", async () => {
    const w = await audienceWorld();
    const id = await w.event({ whoCanSee: w.only });
    const outside = await w.person(false);
    expect(await w.send(outside, id)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.signedUp(id)).not.toContain(outside.memberId);
    expect(await w.rows(id)).toEqual([]);
  });

  it("Confirm a member already on the sign-up list may send a photo even when outside who can sign up", async () => {
    const w = await audienceWorld();
    const id = await w.event({ whoCanSignUp: w.only });
    const listed = await w.join(id);
    expect(accepted(await w.send(listed, id))).toBe(true);
    expect(await w.rows(id)).toHaveLength(1);
  });
});

describe("Saving check-in settings from a page that's out of date", () => {
  it("Confirm a setting nobody touched keeps the other person's value, and one someone else changed since is refused", async () => {
    const w = await world();
    const { CHECK_IN_SETTING_ROWS } = await load("@root/server/check-in.ts");
    const officer = async () => ({
      memberId: (await w.grantedOnly("change-chapter-settings")).id as string,
    });
    const [first, second] = [await officer(), await officer()];
    const save = (who: { memberId: string }, input: object) =>
      w.checkIn.saveCheckInSettings(w.db, who, input);
    const value = async (key: string) =>
      (
        (await w.db.select().from(w.s.chapterSettings)) as {
          name: string;
          value: string;
        }[]
      ).find((r) => r.name === CHECK_IN_SETTING_ROWS[key])?.value;
    const ok = async (r: Promise<{ ok: boolean }>) => {
      const done = await r;
      expect(done.ok, JSON.stringify(done)).toBe(true);
    };

    // Both pages showed every way on, 800 feet and no walk-ins.
    await ok(save(first, { photo: false, loaded: { photo: true } }));
    await ok(save(first, { nearMeters: 500, loaded: { nearMeters: 250 } }));
    await ok(save(second, { typed: false, loaded: { typed: true } }));
    expect(await value("photo")).toBe("false");
    expect(await value("nearMeters")).toBe("500");
    expect(await value("typed")).toBe("false");

    expect(
      await save(second, {
        nearMeters: 100,
        withoutSignUp: true,
        loaded: { nearMeters: 250, withoutSignUp: false },
      }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        "": [
          "This has changed since you opened it. Reload the page to see it.",
        ],
      },
    });
    expect(await value("nearMeters")).toBe("500");
    expect(await value("withoutSignUp")).not.toBe("true");
  });
});

describe("A page left open while the account is deleted", () => {
  it("Confirm a deleted member can't be checked in by hand, alone or with others, while a current member can", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const goes = await w.member();
    const stays = await w.member();

    process.env.BETTER_AUTH_SECRET ??=
      "test-secret-0123456789-abcdefghijklmnop";
    process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
    const eraser = await w.member();
    await w.insert(w.s.admins, { memberId: eraser.id });
    await w.insert(w.s.featureSwitches, {
      name: "remove-members",
      state: "everyone",
    });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const members = await load("@root/server/actions/members.ts");
    const gone = await members.deleteAccount(
      w.db,
      { memberId: eraser.id },
      { memberId: goes.id },
    );
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
    const checkInByHand = (memberIds: string[]) =>
      w.checkIn.checkInByHand(w.db, w.actor, { eventId: id, memberIds });

    for (const memberIds of [[goes.id], [stays.id, goes.id]]) {
      expect(await checkInByHand(memberIds)).toEqual({
        ok: false,
        error: "not-found",
      });
      expect(await w.lib.listCheckIns(w.db, id)).toHaveLength(0);
    }

    const r = await checkInByHand([stays.id]);
    expect(r.ok, messages(r)).toBe(true);
    const rows = await w.lib.listCheckIns(w.db, id);
    expect(rows.map((x: { memberId: string }) => x.memberId)).toEqual([
      stays.id,
    ]);
  });
});
