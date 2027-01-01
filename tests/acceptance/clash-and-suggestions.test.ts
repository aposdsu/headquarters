// Acceptance tests for clash marks and event suggestions, server side
// (Vitest + PGlite): which events "Fits your free time" suggests and in what
// order, the requirement it leads with, the Google event a clash is with, and
// what the event page asks for. The screens are in
// clash-and-suggestions.spec.ts; with the switch off, the Events page is in
// events-calendar.switches-off.spec.ts.
//
// What the first version of the calendar already tests, so it isn't repeated:
// events-calendar.test.ts has `clash` on an entry (an overlap with a busy
// Google event, never the event's own copy), Show "fits" (open upcoming events
// the member may sign up for that don't clash, `counts.fits` null while not
// connected) and the entries Google adds. events-calendar.spec.ts has the List
// "Clash" label. The "Clash" mark in Month and the side-by-side blocks in Day
// and Week, the connect invitation and everything below are new here.
//
// The four things the ticket asks for, and where each is checked:
// - a clash is marked in Month and List and shows as an overlap in Day and
//   Week: `clash` and `clashWith` here, the screens in the spec;
// - a member behind on Service sees the Service events first: the ranking
//   tests here and "Fits your free time" in the spec;
// - a member who hasn't connected is invited to connect: `fitsFirst` and
//   `lists.fits` here, the invitation in the spec;
// - with calendar reading off there are no marks or suggestions: the switch
//   test here, the Events page in events-calendar.switches-off.spec.ts. The
//   event page can't be opened with a single switch off in the e2e servers
//   (they force every switch, and the page needs the events switch), so the
//   event page's rule is checked on `clashWith`, which the page calls.
//
// The interface these tests build to (written before any code):
//   server/calendar-view.ts
//     CalendarView.lists.fits: ordered by what the member is behind on.
//       The requirements they're behind on are the rows of memberProgress
//       (server/progress.ts) whose status is "behind", most behind first. An
//       event counts for a requirement through its eventCredits rows of kind
//       "attending", whichever position they're on (not "running" or
//       "driving"). The events giving credit to the most behind requirement
//       come first, then those for the next most behind, and so on, then every
//       other event; inside each group by start time. A member who is behind on
//       nothing gets plain start-time order. The same order is the Fits view's
//       and the summary box's.
//     CalendarView.fitsFirst: { requirementId: string; name: string } | null
//       the most behind requirement that at least one event in lists.fits gives
//       credit for; null when none does, when Google Calendar isn't connected
//       and when the calendar-reading switch is off.
//     lists.fits / counts.fits / Show "fits" leave out an event that is full
//       (attendanceLimit reached by spots taken), as well as the signed-up,
//       closed-to-them, clashing and cancelled events and those not open yet.
//     ChapterEntry.clashWith: { title: string; starts: Date; ends: Date } | null
//       the first (by start) busy event in a shown Google calendar that
//       overlaps the chapter event, never the event's own copy; set exactly
//       when `clash` is true, otherwise null.
//   server/free-time.ts
//     clashWith(db, memberId, event, deps?) -> { title, starts, ends } | null
//       `event` is what getEvent (server/events.ts) returns: it uses its id
//       (to skip the event's own copy), starts and ends. Read live from Google
//       like the calendar view, from the calendars the member shows; `deps` is
//       what loadOwnEvents takes ({ fetch, env, timeoutMs }). null when the
//       member hasn't connected, when the calendar-reading switch is off (and
//       then Google isn't called at all) and when nothing overlaps.
import { symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createFakeGoogleCalendar,
  type FakeCalendar,
} from "./fake-google-calendar";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

const SECRET = "test-secret-for-calendar-0123456789abcdef0123456789";
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const PINNED = new Date("2027-02-10T20:00:00Z");
const FEBRUARY = {
  from: new Date("2027-02-01T08:00:00Z"),
  to: new Date("2027-03-01T08:00:00Z"),
};
const ORIGIN = "https://hq.example.test";
const HOUR = 60; // credit and targets for "hours" requirements are in minutes

// The server modules' first load and the first PGlite start can take longer
// than one test's 30 seconds on a cold machine, so they happen here.
beforeAll(async () => {
  for (const path of [
    "server/clock.ts",
    "server/db/schema.ts",
    "server/features/check.ts",
    "server/actions/requirements.ts",
    "server/actions/events.ts",
    "server/events.ts",
    "server/calendar-view.ts",
    "server/free-time.ts",
  ]) {
    await load(`@root/${path}`);
  }
  const { createTestDb } = await load("@root/tests/support/db.ts");
  await (await createTestDb()).close();
}, 180_000);

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = {
    APP_SWITCHES: process.env.APP_SWITCHES,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  };
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_URL = ORIGIN;
});
const open: Opened[] = [];
afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

type Row = {
  eventId: string;
  title: string;
  clash: boolean;
  clashWith: { title: string; starts: Date; ends: Date } | null;
};
type View = {
  entries: (Row & { kind: string })[];
  lists: { signedUp: Row[]; fits: Row[] | null };
  fitsFirst: { requirementId: string; name: string } | null;
  google: string;
  counts: { signedUp: number; fits: number | null };
};

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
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
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  // Everyone is an Active, who owes what the requirements ask of Actives.
  const active = await insert(s.accountTypes, {
    name: "Active",
    pluralName: "Actives",
  });
  const alumni = await insert(s.accountTypes, {
    name: "Alumni",
    pluralName: "Alumni",
  });
  let n = 0;
  const member = async () => {
    n += 1;
    const userId = `user-${n}`;
    await db.insert(s.accounts).values({
      id: userId,
      name: `Person ${n}`,
      email: `person${n}@example.test`,
    });
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
      accountId: userId,
    });
    await insert(s.memberAccountTypes, {
      memberId: m.id,
      termId: term.id,
      accountTypeId: active.id,
    });
    return { ...m, userId };
  };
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
  for (const name of [
    "requirements",
    "events",
    "month-calendar",
    "calendar-reading",
    "google-calendars",
  ]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  // Times in these tests are Pacific, as the chapter's own.
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });

  const reqActions = await load("@root/server/actions/requirements.ts");
  const events = await load("@root/server/actions/events.ts");
  const { getEvent } = await load("@root/server/events.ts");
  const { loadCalendarView } = await load("@root/server/calendar-view.ts");

  const setter = await grantedOnly("set-requirements");
  const creator = await grantedOnly("edit-all-calendars");
  /**
   * A requirement in hours. With `owed`, Actives owe that many hours this
   * term: with nothing done that is behind on any day of it.
   */
  const requirement = async (name: string, owed: number | null = null) => {
    const r = await reqActions.createRequirement(
      db,
      { memberId: setter.id },
      { name, kind: "hours" },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const id = r.data.id as string;
    if (owed !== null) {
      await insert(s.requirementTargets, {
        requirementId: id,
        termId: term.id,
        accountTypeId: active.id,
        amount: owed * HOUR,
      });
    }
    return id;
  };
  const credit = (requirementId: string, memberId: string, hours: number) =>
    insert(s.credits, {
      requirementId,
      termId: term.id,
      memberId,
      amount: hours * HOUR,
    });
  /** An event on February `day`, 2 to 4 PM, giving 1h for `requirementId`. */
  const event = async (
    title: string,
    day: number,
    requirementId: string,
    over: Record<string, unknown> = {},
  ) => {
    const d = String(day).padStart(2, "0");
    const r = await events.createEvent(
      db,
      { memberId: creator.id },
      {
        title,
        starts: `2027-02-${d}T14:00`,
        ends: `2027-02-${d}T16:00`,
        attendCredit: [{ requirementId, credit: "1h" }],
        ...over,
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };

  const fake = createFakeGoogleCalendar();
  const deps = {
    fetch: fake.fetch,
    env: {
      BETTER_AUTH_SECRET: SECRET,
      GOOGLE_MEMBERS_CLIENT_ID: "client",
      GOOGLE_MEMBERS_CLIENT_SECRET: "secret",
    },
    timeoutMs: 300,
  };
  /** Connects the member's Google Calendar, with these calendars in it. */
  const connect = async (
    who: { userId: string },
    calendars: FakeCalendar[] = [],
  ) => {
    const address = `${who.userId}@example.com`;
    fake.set(
      calendars.length
        ? calendars
        : [{ id: address, name: "Personal", events: [] }],
    );
    await db.insert(s.signInMethods).values({
      id: `account-${who.userId}`,
      accountId: address,
      providerId: "google-calendar",
      userId: who.userId,
      accessToken: await symmetricEncrypt({ key: SECRET, data: "stale" }),
      refreshToken: await symmetricEncrypt({ key: SECRET, data: "refresh" }),
      accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
      scope: SCOPES.join(","),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return address;
  };
  const look = async (
    who: { id: string },
    over: Record<string, unknown> = {},
  ) =>
    (await loadCalendarView(
      db,
      who.id,
      { ...FEBRUARY, ...over },
      deps,
    )) as View;
  const fitsTitles = (r: View) => (r.lists.fits ?? []).map((e) => e.title);
  /** What the event page asks: the Google event the event clashes with. */
  const clashWith = async (who: { id: string }, eventId: string) => {
    const mod = await load("@root/server/free-time.ts");
    expect(typeof mod.clashWith, "server/free-time.ts exports clashWith").toBe(
      "function",
    );
    return (await mod.clashWith(
      db,
      who.id,
      await getEvent(db, eventId),
      deps,
    )) as { title: string; starts: Date; ends: Date } | null;
  };
  const switchReading = async (state: "everyone" | "off") => {
    await db
      .update(s.featureSwitches)
      .set({ state })
      .where(eq(s.featureSwitches.name, "calendar-reading"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  return {
    ...t,
    s,
    events,
    active,
    alumni,
    member,
    creator,
    requirement,
    credit,
    event,
    connect,
    fake,
    look,
    fitsTitles,
    clashWith,
    switchReading,
    insert,
  };
}

/**
 * Four requirements and one member, on February 10: behind on Service (nothing
 * done) more than on Fellowship (10h of 100h), met on Philanthropy, and owing
 * nothing on Meetings. Events are made in a scrambled order, so only start
 * times and need can explain the order a test sees.
 */
async function scene() {
  const w = await world();
  const service = await w.requirement("Service", 100);
  const fellowship = await w.requirement("Fellowship", 100);
  const philanthropy = await w.requirement("Philanthropy", 5);
  const meetings = await w.requirement("Meetings");
  await w.event("Service B", 16, service);
  await w.event("Meeting late", 18, meetings);
  await w.event("Fellowship dinner", 13, fellowship);
  await w.event("Philanthropy day", 17, philanthropy);
  await w.event("Service A", 14, service);
  await w.event("Meeting early", 12, meetings);
  const behind = await w.member();
  await w.credit(fellowship, behind.id, 10);
  await w.credit(philanthropy, behind.id, 5);
  await w.connect(behind);
  return { w, service, fellowship, philanthropy, meetings, behind };
}

// ---- suggestions ranked toward what the member is behind on ----------------

describe("Fits your free time is ordered toward what the member is behind on", () => {
  it("Confirm events for the requirement the member is most behind on come first, then the next most behind, then the rest, each group by start time", async () => {
    const { w, service, behind } = await scene();
    const r = await w.look(behind);
    expect(w.fitsTitles(r)).toEqual([
      "Service A",
      "Service B",
      "Fellowship dinner",
      "Meeting early",
      "Philanthropy day",
      "Meeting late",
    ]);
    expect(r.counts.fits).toBe(6);
    expect(r.fitsFirst).toEqual({ requirementId: service, name: "Service" });
  });

  it("Confirm another member who is behind on nothing gets plain start-time order and no requirement to lead with", async () => {
    const { w, service, fellowship, philanthropy, behind } = await scene();
    const caughtUp = await w.member();
    await w.credit(service, caughtUp.id, 100);
    await w.credit(fellowship, caughtUp.id, 100);
    await w.credit(philanthropy, caughtUp.id, 5);
    await w.connect(caughtUp);
    const r = await w.look(caughtUp);
    expect(w.fitsTitles(r)).toEqual([
      "Meeting early",
      "Fellowship dinner",
      "Service A",
      "Service B",
      "Philanthropy day",
      "Meeting late",
    ]);
    expect(r.fitsFirst).toBeNull();
    // The first member's order didn't change for it.
    expect(w.fitsTitles(await w.look(behind))[0]).toBe("Service A");
  });

  it("Confirm the order follows the credit an event gives for attending, on any line, and not the credit for running or driving", async () => {
    const w = await world();
    const service = await w.requirement("Service", 100);
    const fellowship = await w.requirement("Fellowship", 100);
    const m = await w.member();
    await w.credit(fellowship, m.id, 10);
    await w.connect(m);
    await w.event("Fellowship only", 13, fellowship);
    // Fellowship is the main credit; Service is a second line of it.
    await w.event("Mixed", 15, fellowship, {
      attendCredit: [
        { requirementId: fellowship, credit: "1h" },
        { requirementId: service, credit: "30m" },
      ],
    });
    // Service is only for driving to it: it doesn't make this a Service event.
    await w.event("Drive for Service", 12, fellowship, {
      driverCredit: [{ requirementId: service, credit: "30m" }],
    });
    const r = await w.look(m);
    expect(w.fitsTitles(r)).toEqual([
      "Mixed",
      "Drive for Service",
      "Fellowship only",
    ]);
    expect(r.fitsFirst).toMatchObject({ requirementId: service });
  });

  it("Confirm fitsFirst is the most behind requirement that an event on the list gives credit for, and events that don't fit never count", async () => {
    const w = await world();
    const service = await w.requirement("Service", 100);
    const fellowship = await w.requirement("Fellowship", 100);
    const meetings = await w.requirement("Meetings");
    const m = await w.member();
    await w.credit(fellowship, m.id, 10);
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Lab",
            start: "2027-02-13T23:00:00Z",
            end: "2027-02-14T00:00:00Z",
          },
        ],
      },
    ]);
    // Every Service event is left out for a reason of its own.
    await w.event("Service clash", 13, service);
    const signedUp = await w.event("Service signed up", 14, service);
    expect(
      (
        await w.events.signUpForEvent(
          w.db,
          { memberId: m.id },
          { id: signedUp },
        )
      ).ok,
    ).toBe(true);
    await w.event("Service for Alumni", 15, service, {
      whoCanSignUp: { accountTypeIds: [w.alumni.id] },
    });
    const called = await w.event("Service cancelled", 16, service);
    expect(
      (
        await w.events.cancelEvent(
          w.db,
          { memberId: w.creator.id },
          { id: called, message: "Rain." },
        )
      ).ok,
    ).toBe(true);
    await w.event("Fellowship dinner", 17, fellowship);
    await w.event("Meeting", 12, meetings);
    const r = await w.look(m);
    expect(w.fitsTitles(r)).toEqual(["Fellowship dinner", "Meeting"]);
    expect(r.counts.fits).toBe(2);
    expect(r.fitsFirst).toEqual({
      requirementId: fellowship,
      name: "Fellowship",
    });
  });

  it("Confirm fitsFirst is empty when the member is behind but no event on the list gives credit for what they're behind on", async () => {
    const w = await world();
    const service = await w.requirement("Service", 100);
    const meetings = await w.requirement("Meetings");
    await w.event("Meeting", 12, meetings);
    const m = await w.member();
    await w.connect(m);
    const r = await w.look(m);
    expect(w.fitsTitles(r)).toEqual(["Meeting"]);
    expect(r.fitsFirst).toBeNull();
    // Once a Service event fits, it leads.
    await w.event("Service", 14, service);
    const after = await w.look(m);
    expect(w.fitsTitles(after)).toEqual(["Service", "Meeting"]);
    expect(after.fitsFirst).toMatchObject({ requirementId: service });
  });
});

// ---- not full -----------------------------------------------------------------

describe("An event that is full isn't a suggestion", () => {
  it("Confirm an event whose attendance limit is reached leaves Fits your free time, its count and its Show, and comes back when a spot opens", async () => {
    // A full event used to stay on the list: only its sign-up button went away
    // (its entry's action is null), so it counted as a suggestion.
    const w = await world();
    const service = await w.requirement("Service");
    const fullHouse = await w.event("Full house", 14, service, {
      attendanceLimit: 1,
    });
    const roomy = await w.event("Room left", 15, service, {
      attendanceLimit: 2,
    });
    const full = await w.event("Another full house", 16, service, {
      attendanceLimit: 1,
    });
    const other = await w.member();
    const signUp = (id: string) =>
      w.events.signUpForEvent(w.db, { memberId: other.id }, { id });
    expect((await signUp(fullHouse)).ok).toBe(true);
    expect((await signUp(roomy)).ok).toBe(true);
    expect((await signUp(full)).ok).toBe(true);

    const m = await w.member();
    await w.connect(m);
    const r = await w.look(m, { show: "fits" });
    expect(w.fitsTitles(r)).toEqual(["Room left"]);
    expect(r.counts.fits).toBe(1);
    expect(
      r.entries.filter((e) => e.kind === "chapter").map((e) => e.title),
    ).toEqual(["Room left"]);
    // It's still an event on the calendar.
    expect((await w.look(m)).entries.map((e) => e.title)).toContain(
      "Full house",
    );

    // A cancelled sign-up gives its spot back.
    expect(
      (
        await w.events.cancelEventSignUp(
          w.db,
          { memberId: other.id },
          { id: full },
        )
      ).ok,
    ).toBe(true);
    const after = await w.look(m);
    expect(w.fitsTitles(after)).toEqual(["Room left", "Another full house"]);
    expect(after.counts.fits).toBe(2);
  });
});

// ---- the Google event a clash is with ----------------------------------------

describe("What a clash is with", () => {
  async function clashing() {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.event("Beach cleanup", 12, service);
    const m = await w.member();
    // 2 to 4 PM Pacific is 22:00 to 00:00 UTC.
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Dentist",
            start: "2027-02-12T21:00:00Z",
            end: "2027-02-12T22:00:00Z",
          },
          {
            title: "Beach cleanup (saved)",
            start: "2027-02-12T22:00:00Z",
            end: "2027-02-13T00:00:00Z",
            iCalUID: `${id.replace(/-/g, "")}@google.com`,
          },
          {
            title: "Lab",
            start: "2027-02-12T22:30:00Z",
            end: "2027-02-12T23:50:00Z",
          },
          {
            title: "Study group",
            start: "2027-02-12T23:00:00Z",
            end: "2027-02-12T23:59:00Z",
          },
        ],
      },
    ]);
    return { w, id, m };
  }

  it("Confirm a clashing event carries the first Google event it overlaps, never its own copy or one that only touches it, and one that doesn't clash carries none", async () => {
    const { w, m } = await clashing();
    const gym = await w.requirement("Gym");
    await w.event("Quiet day", 20, gym);
    const r = await w.look(m);
    const clash = r.entries.find((e) => e.title === "Beach cleanup")!;
    expect(clash.clash).toBe(true);
    expect(clash.clashWith).toMatchObject({
      title: "Lab",
      starts: new Date("2027-02-12T22:30:00Z"),
      ends: new Date("2027-02-12T23:50:00Z"),
    });
    const quiet = r.entries.find((e) => e.title === "Quiet day")!;
    expect(quiet).toMatchObject({ clash: false, clashWith: null });
  });

  it("Confirm the event page's clashWith names that same Google event with its times", async () => {
    const { w, id, m } = await clashing();
    expect(await w.clashWith(m, id)).toMatchObject({
      title: "Lab",
      starts: new Date("2027-02-12T22:30:00Z"),
      ends: new Date("2027-02-12T23:50:00Z"),
    });
  });

  it("Confirm the event's own copy in Google Calendar, found by its UID or by HQ's link in it, is never a clash", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const byUid = await w.event("By UID", 12, service);
    const byLink = await w.event("By link", 13, service);
    const m = await w.member();
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Saved from the calendar",
            start: "2027-02-12T22:00:00Z",
            end: "2027-02-13T00:00:00Z",
            iCalUID: `${byUid.replace(/-/g, "")}@google.com`,
          },
          {
            title: "Added from the page",
            start: "2027-02-13T22:00:00Z",
            end: "2027-02-14T00:00:00Z",
            description: `More: ${ORIGIN}/events/${byLink}`,
          },
        ],
      },
    ]);
    expect(await w.clashWith(m, byUid)).toBeNull();
    expect(await w.clashWith(m, byLink)).toBeNull();
    const rows = (await w.look(m)).entries.filter((e) => e.kind === "chapter");
    for (const row of rows) {
      expect(row.clash, row.title).toBe(false);
      expect(row.clashWith, row.title).toBeNull();
    }
  });

  it("Confirm a Google calendar that doesn't count as busy, an event that only touches the event, and not being connected never make a clash", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.event("Beach cleanup", 12, service);
    const m = await w.member();
    const stranger = await w.member();
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          // Ends the moment the event starts.
          {
            title: "Dentist",
            start: "2027-02-12T21:00:00Z",
            end: "2027-02-12T22:00:00Z",
          },
        ],
      },
      {
        id: "classes@group.calendar.google.com",
        name: "CS classes",
        events: [
          {
            title: "CS 210 lab",
            start: "2027-02-12T22:30:00Z",
            end: "2027-02-12T23:50:00Z",
          },
        ],
      },
    ]);
    await w.insert(w.s.notBusyGoogleCalendars, {
      memberId: m.id,
      calendarId: "classes@group.calendar.google.com",
    });
    expect(await w.clashWith(m, id)).toBeNull();
    const r = await w.look(m);
    expect(r.entries.find((e) => e.title === "Beach cleanup")).toMatchObject({
      clash: false,
      clashWith: null,
    });
    expect(await w.clashWith(stranger, id)).toBeNull();
  });

  it("Confirm a Google calendar hidden in the Events filter still makes a clash and still takes an event off Fits your free time, because only Count as busy decides", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.event("Beach cleanup", 12, service);
    const m = await w.member();
    await w.connect(m, [
      {
        id: "classes@group.calendar.google.com",
        name: "CS classes",
        events: [
          {
            title: "CS 210 lab",
            start: "2027-02-12T22:30:00Z",
            end: "2027-02-12T23:50:00Z",
          },
        ],
      },
    ]);
    await w.insert(w.s.hiddenGoogleCalendars, {
      memberId: m.id,
      calendarId: "classes@group.calendar.google.com",
    });
    expect(await w.clashWith(m, id)).toMatchObject({ title: "CS 210 lab" });
    const r = await w.look(m);
    expect(r.entries.find((e) => e.title === "Beach cleanup")).toMatchObject({
      clash: true,
    });
    expect(w.fitsTitles(r)).not.toContain("Beach cleanup");
    // The hidden calendar's own events are not drawn on Events.
    expect(r.entries.map((e) => e.title)).not.toContain("CS 210 lab");
  });

  it("Confirm an event Google shows as Free, or that the member declined, never makes a clash", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.event("Beach cleanup", 12, service);
    const m = await w.member();
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Birthday",
            start: "2027-02-12T22:30:00Z",
            end: "2027-02-12T23:50:00Z",
            free: true,
          },
          {
            title: "Declined",
            start: "2027-02-12T22:30:00Z",
            end: "2027-02-12T23:50:00Z",
            declined: true,
          },
        ],
      },
    ]);
    expect(await w.clashWith(m, id)).toBeNull();
  });
});

// ---- not connected and the switch off ---------------------------------------

describe("Without Google Calendar there are no marks and no suggestions", () => {
  it("Confirm a member who hasn't connected has no suggestions and nothing to lead with, however far behind they are", async () => {
    const w = await world();
    const service = await w.requirement("Service", 100);
    await w.event("Service", 14, service);
    const m = await w.member();
    const r = await w.look(m);
    expect(r.google).toBe("not-connected");
    expect(r.lists.fits).toBeNull();
    expect(r.counts.fits).toBeNull();
    expect(r.fitsFirst).toBeNull();
  });

  it("Confirm with calendar reading off a connected member gets no clash marks, no suggestions and no clashing event on the event page, and Google isn't read", async () => {
    const w = await world();
    const service = await w.requirement("Service", 100);
    const id = await w.event("Beach cleanup", 12, service);
    const m = await w.member();
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Lab",
            start: "2027-02-12T22:30:00Z",
            end: "2027-02-12T23:50:00Z",
          },
        ],
      },
    ]);
    // On: the member would see all three.
    const on = await w.look(m);
    expect(on.entries.find((e) => e.title === "Beach cleanup")!.clash).toBe(
      true,
    );
    expect(await w.clashWith(m, id)).toMatchObject({ title: "Lab" });

    await w.switchReading("off");
    const before = w.fake.calls.length;
    const off = await w.look(m);
    expect(off.google).toBe("not-connected");
    expect(off.entries.map((e) => [e.kind, e.title])).toEqual([
      ["chapter", "Beach cleanup"],
    ]);
    expect(off.entries[0]).toMatchObject({ clash: false, clashWith: null });
    expect(off.lists.fits).toBeNull();
    expect(off.counts.fits).toBeNull();
    expect(off.fitsFirst).toBeNull();
    expect(await w.clashWith(m, id)).toBeNull();
    expect(w.fake.calls.length, "Google wasn't called").toBe(before);
  });
});
