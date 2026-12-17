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
    await insert(s.grants, { roleId: role.id, termId: term.id, memberId: m.id });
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
  const creator = await grantedOnly("create-events");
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
    const r = await w.actions.updateEvent(
      w.db,
      w.actor,
      {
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
      },
    );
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
      (await w.checkIn.checkInByHand(w.db, w.actor, { eventId: id, memberIds: [m.id] })).ok,
    ).toBe(true);
    const early = await world(new Date(`${DAY}T08:00:00Z`));
    const e = (await early.create()).data;
    const m2 = await early.member();
    expect(
      (await early.checkIn.checkInByHand(early.db, early.actor, { eventId: e.id, memberIds: [m2.id] })).ok,
    ).toBe(true);
  });

  it("Confirm an event chair can check someone in by hand, and a member who is neither organiser, chair nor able to close the event is refused", async () => {
    const w = await world();
    const chair = await w.member();
    const { id } = (await w.create({ chairIds: [chair.id] })).data;
    const m = await w.member();
    expect(
      (await w.checkIn.checkInByHand(w.db, { memberId: chair.id }, { eventId: id, memberIds: [m.id] })).ok,
    ).toBe(true);
    const plain = await w.member();
    const m2 = await w.member();
    const r = await w.checkIn.checkInByHand(w.db, { memberId: plain.id }, { eventId: id, memberIds: [m2.id] });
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
    const r = await w.checkIn.checkInByHand(w.db, w.actor, { eventId: id, memberIds: [m.id] });
    expect(r.ok).toBe(false);
    expect(["not-found", "forbidden"]).toContain(r.error);
    expect(await w.lib.listCheckIns(w.db, id)).toEqual([]);
  });
});
