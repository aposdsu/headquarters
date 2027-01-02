// Acceptance tests for the Events page's calendar views, server side
// (Vitest + PGlite): what a view and each Show return, the remembered view,
// hidden calendars, copies of chapter events in a member's Google Calendar,
// and the color menu's action. The screens are in events-calendar.spec.ts;
// with the switch off the pages are in events-calendar.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts      a "month-calendar" entry; featureForPath says "month-calendar"
//                                for /calendar, and not for /events (which keeps its List view
//                                while the switch is off)
//   server/calendar-view.ts
//     loadCalendarView(db, memberId, { from, to, show? }, deps?) -> {
//       entries: Entry[]             by start; everything the member can see (event audiences),
//                                    in calendars they haven't hidden, between from (included)
//                                    and to (excluded), plus their own Google events
//       calendars: [{ id, name, color, hidden }]   every chapter calendar the member can see
//       google: "ok" | "not-connected" | "failed" | "access-ended"
//       counts: { signedUp: number, fits: number | null }
//                                    signedUp: their upcoming sign-ups, held spots and
//                                    waiting-list places, but not a place on an event they may
//                                    no longer sign up for;
//                                    fits: how many "fits" returns from now on (all of them, whatever
//                                    from and to are), null while Google Calendar isn't connected
//     }
//     show: "all" (when left out) | "signed-up" | "fits"
//       "signed-up": the chapter events the member is signed up for (cancelled sign-ups don't
//         count), plus their own Google events
//       "fits": open events from now on that the member may sign up for and that don't clash
//         with their Google Calendar, plus their own Google events; none of them while Google
//         isn't connected
//     deps: what loadOwnEvents takes ({ fetch, env, timeoutMs })
//     Entry =
//       { kind: "chapter", eventId, title, starts: Date, ends: Date, allDay,
//         calendarId, color,             color is one of the eight names ("blue", "purple", ...)
//         signedUp,
//         inGoogleCalendar,              a copy of it is in their Google Calendar
//         clash }                        overlaps a Google event that isn't its own copy
//     | { kind: "google", title, starts, ends, allDay, calendarName }
//     A Google event that is a copy of a chapter event (below) isn't in entries at all.
//       A chapter entry also has:
//         cancelledAt: Date | null       when the event was cancelled; a cancelled event has
//                                        action null, signed up or not
//         attendance: "attended" | "excused" | "didnt-attend" | null
//                                        for the member's own sign-up once closeState is "closed":
//                                        approved, excused, or neither. Otherwise null: not closed,
//                                        waiting for the second approval, reopened, the member
//                                        cancelled their sign-up, or never signed up
//     Copies, as server/google/member-copies.ts finds them: the event's iCalendar UID is
//     "<event id without hyphens>@google.com", or its description holds the event's page address
//     (BETTER_AUTH_URL + "/events/" + id). HQ's own record of the copy it added is matched by
//     that file too, and tested where it is made.
//   server/actions/calendar-view.ts   (permission "any-member", feature switch "month-calendar")
//     saveCalendarView(db, actor, { screen: "phone" | "large", view: "list" | "day" | "week" | "month" })
//         "week" on a phone is invalid-input
//     getCalendarView(db, memberId, screen) -> the view: the last saved for that kind of screen;
//         the first time "list" on a phone and "month" on a large screen; a "week" saved on a
//         large screen opens as "day" on that member's phone until they pick one there
//     setCalendarHidden(db, actor, { calendarId, hidden })   per member, nothing sent to Google;
//         a calendar that doesn't exist is not-found
//     setCalendarColor(db, actor, { calendarId, color })     for everyone; a requirement's calendar
//         also changes the requirement's color. Permission "set-requirements" for a requirement's
//         calendar, "manage-calendars" for any other: someone with only the other one is forbidden
import { symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
    endsOn: "2027-05-14",
    isCurrent: true,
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
  const calActions = await load("@root/server/actions/calendars.ts");
  const events = await load("@root/server/actions/events.ts");
  const view = await load("@root/server/actions/calendar-view.ts");
  const { loadCalendarView } = await load("@root/server/calendar-view.ts");

  const setter = await grantedOnly("set-requirements");
  const manager = await grantedOnly("manage-calendars");
  const creator = await grantedOnly("edit-all-calendars");
  const requirement = async (name: string, color?: string) =>
    (
      await reqActions.createRequirement(
        db,
        { memberId: setter.id },
        { name, kind: "hours", ...(color ? { color } : {}) },
      )
    ).data.id as string;
  const service = await requirement("Service", "purple");
  const fellowship = await requirement("Fellowship", "orange");
  const calendarOf = async (requirementId: string) =>
    (
      await db
        .select()
        .from(s.calendars)
        .where(eq(s.calendars.requirementId, requirementId))
    )[0] as { id: string; color: string };

  const create = async (over: Record<string, unknown> = {}) => {
    const r = await events.createEvent(
      db,
      { memberId: creator.id },
      {
        title: "Beach cleanup",
        starts: "2027-02-12T14:00",
        ends: "2027-02-12T16:00",
        attendCredit: [{ requirementId: service, credit: "1h" }],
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
    (await loadCalendarView(db, who.id, { ...FEBRUARY, ...over }, deps)) as {
      entries: any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
      calendars: any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
      lists: { signedUp: { title: string }[] };
      google: string;
      counts: { signedUp: number; fits: number | null };
    };
  const titles = (r: { entries: { title: string }[] }) =>
    r.entries.map((e) => e.title);

  return {
    ...t,
    s,
    events,
    view,
    calActions,
    member,
    grantedOnly,
    setter,
    manager,
    creator,
    service,
    fellowship,
    calendarOf,
    create,
    connect,
    fake,
    look,
    deps,
    loadCalendarView,
    titles,
    insert,
  };
}

// ---- the view a member used last --------------------------------------------

describe("The view HQ remembers", () => {
  it("Confirm the first time a phone opens List and a larger screen opens Month", async () => {
    const w = await world();
    const m = await w.member();
    expect(await w.view.getCalendarView(w.db, m.id, "phone")).toBe("list");
    expect(await w.view.getCalendarView(w.db, m.id, "large")).toBe("month");
  });

  it("Confirm the view a member picks is remembered for that kind of screen, and for them alone", async () => {
    const w = await world();
    const m = await w.member();
    const other = await w.member();
    const actor = { memberId: m.id };
    for (const [screen, view] of [
      ["large", "week"],
      ["phone", "day"],
    ] as const) {
      const r = await w.view.saveCalendarView(w.db, actor, { screen, view });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect(await w.view.getCalendarView(w.db, m.id, "large")).toBe("week");
    expect(await w.view.getCalendarView(w.db, m.id, "phone")).toBe("day");
    await w.view.saveCalendarView(w.db, actor, {
      screen: "large",
      view: "list",
    });
    expect(await w.view.getCalendarView(w.db, m.id, "large")).toBe("list");
    expect(await w.view.getCalendarView(w.db, m.id, "phone")).toBe("day");
    expect(await w.view.getCalendarView(w.db, other.id, "large")).toBe("month");
  });

  it("Confirm Week chosen on a large screen opens as Day on the member's phone, and a phone can't save Week", async () => {
    const w = await world();
    const m = await w.member();
    const actor = { memberId: m.id };
    await w.view.saveCalendarView(w.db, actor, {
      screen: "large",
      view: "week",
    });
    expect(await w.view.getCalendarView(w.db, m.id, "phone")).toBe("day");
    const refused = await w.view.saveCalendarView(w.db, actor, {
      screen: "phone",
      view: "week",
    });
    expect(refused).toMatchObject({ ok: false, error: "invalid-input" });
    const unknown = await w.view.saveCalendarView(w.db, actor, {
      screen: "large",
      view: "year",
    });
    expect(unknown).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.view.getCalendarView(w.db, m.id, "phone")).toBe("day");
  });
});

// ---- what a view shows ------------------------------------------------------

describe("What the calendar shows", () => {
  it("Confirm it lists the events a member can see from every calendar, in the period, with each calendar's color", async () => {
    const w = await world();
    await w.create({ title: "Beach cleanup" });
    await w.create({
      title: "Game night",
      starts: "2027-02-20T18:00",
      ends: "2027-02-20T20:00",
      attendCredit: [{ requirementId: w.fellowship, credit: "1h" }],
    });
    await w.create({
      title: "March mixer",
      starts: "2027-03-05T18:00",
      ends: "2027-03-05T20:00",
    });
    const m = await w.member();
    const r = await w.look(m);
    expect(w.titles(r)).toEqual(["Beach cleanup", "Game night"]);
    expect(r.entries[0]).toMatchObject({
      kind: "chapter",
      starts: new Date("2027-02-12T22:00:00Z"),
      ends: new Date("2027-02-13T00:00:00Z"),
      color: "purple",
      signedUp: false,
      inGoogleCalendar: false,
      clash: false,
    });
    expect(r.entries[1]!.color).toBe("orange");
    expect(r.entries[0]!.calendarId).toBe((await w.calendarOf(w.service)).id);
    expect(r.calendars.map((c: { name: string }) => c.name).sort()).toEqual([
      "Fellowship",
      "Service",
    ]);
  });

  it("Confirm an event a member can't see is not on their calendar, and whoever runs it sees it", async () => {
    const w = await world();
    const active = (
      await w.insert(w.s.accountTypes, {
        name: "Active",
        pluralName: "Actives",
      })
    ).id;
    const plain = await w.member();
    const inside = await w.member();
    await w.insert(w.s.memberAccountTypes, {
      memberId: inside.id,
      termId: (await w.db.select().from(w.s.terms))[0].id,
      accountTypeId: active,
    });
    await w.create({
      title: "Actives only",
      whoCanSee: { accountTypeIds: [active] },
    });
    expect(w.titles(await w.look(plain))).toEqual([]);
    expect(w.titles(await w.look(inside))).toEqual(["Actives only"]);
    expect(w.titles(await w.look(w.creator))).toEqual(["Actives only"]);
  });

  it("Confirm a member's own Google events show beside the chapter's", async () => {
    const w = await world();
    await w.create();
    const m = await w.member();
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Dentist",
            start: "2027-02-11T18:00:00Z",
            end: "2027-02-11T19:00:00Z",
          },
        ],
      },
    ]);
    const r = await w.look(m);
    expect(r.google).toBe("ok");
    expect(r.entries.map((e) => [e.kind, e.title])).toEqual([
      ["google", "Dentist"],
      ["chapter", "Beach cleanup"],
    ]);
    expect(r.entries[0]).toMatchObject({ calendarName: "Personal" });
  });
});

// ---- hiding calendars --------------------------------------------------------

describe("Hiding a calendar", () => {
  it("Confirm hiding a calendar drops its events for that member only, and showing it brings them back", async () => {
    const w = await world();
    await w.create({ title: "Beach cleanup" });
    await w.create({
      title: "Game night",
      starts: "2027-02-20T18:00",
      ends: "2027-02-20T20:00",
      attendCredit: [{ requirementId: w.fellowship, credit: "1h" }],
    });
    const m = await w.member();
    const other = await w.member();
    const service = await w.calendarOf(w.service);
    const hide = await w.view.setCalendarHidden(
      w.db,
      { memberId: m.id },
      { calendarId: service.id, hidden: true },
    );
    expect(hide.ok, JSON.stringify(hide)).toBe(true);
    const after = await w.look(m);
    expect(w.titles(after)).toEqual(["Game night"]);
    expect(
      after.calendars.find((c: { id: string }) => c.id === service.id),
    ).toMatchObject({ hidden: true });
    expect(w.titles(await w.look(other))).toEqual([
      "Beach cleanup",
      "Game night",
    ]);
    await w.view.setCalendarHidden(
      w.db,
      { memberId: m.id },
      { calendarId: service.id, hidden: false },
    );
    expect(w.titles(await w.look(m))).toEqual(["Beach cleanup", "Game night"]);
  });

  it("Confirm an upcoming event the member is signed up for stays in Your sign-ups after they hide its calendar, though it leaves All events and nothing else on it fits", async () => {
    const w = await world();
    const mine = await w.create({ title: "Mine, hidden" });
    await w.create({
      title: "Open, hidden",
      starts: "2027-02-13T14:00",
      ends: "2027-02-13T16:00",
    });
    await w.create({
      title: "Open, shown",
      starts: "2027-02-14T14:00",
      ends: "2027-02-14T16:00",
      attendCredit: [{ requirementId: w.fellowship, credit: "1h" }],
    });
    const m = await w.member();
    const actor = { memberId: m.id };
    const signedUp = await w.events.signUpForEvent(w.db, actor, { id: mine });
    expect(signedUp.ok, JSON.stringify(signedUp)).toBe(true);
    await w.connect(m);
    const service = await w.calendarOf(w.service);
    const hide = await w.view.setCalendarHidden(w.db, actor, {
      calendarId: service.id,
      hidden: true,
    });
    expect(hide.ok, JSON.stringify(hide)).toBe(true);

    const all = await w.look(m);
    expect(w.titles(all)).toEqual(["Open, shown"]);
    expect(all.lists.signedUp.map((e) => e.title)).toEqual(["Mine, hidden"]);
    expect(all.counts.signedUp).toBe(1);
    expect(w.titles(await w.look(m, { show: "signed-up" }))).toEqual([
      "Mine, hidden",
    ]);
    const fits = await w.look(m, { show: "fits" });
    expect(w.titles(fits)).toEqual(["Open, shown"]);
    expect(fits.counts.fits).toBe(1);
  });

  it("Confirm hiding a calendar sends nothing to Google and a calendar that doesn't exist is not found", async () => {
    const w = await world();
    const m = await w.member();
    await w.connect(m);
    const service = await w.calendarOf(w.service);
    await w.look(m);
    const before = w.fake.calls.length;
    await w.view.setCalendarHidden(
      w.db,
      { memberId: m.id },
      { calendarId: service.id, hidden: true },
    );
    expect(w.fake.calls.length).toBe(before);
    await w.look(m);
    expect(
      w.fake.calls.filter(
        (c: { url: string; method: string }) =>
          c.url.includes("/calendar/v3/") && c.method !== "GET",
      ),
    ).toEqual([]);
    const missing = await w.view.setCalendarHidden(
      w.db,
      { memberId: m.id },
      { calendarId: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11", hidden: true },
    );
    expect(missing).toMatchObject({ ok: false, error: "not-found" });
  });
});

// ---- Show -------------------------------------------------------------------

describe("Show: All events, Your sign-ups and Fits your free time", () => {
  it("Confirm Your sign-ups returns only the events the member is signed up for, plus their own Google events, and counts their upcoming ones", async () => {
    const w = await world();
    const mine = await w.create({ title: "Mine" });
    await w.create({
      title: "Not mine",
      starts: "2027-02-13T14:00",
      ends: "2027-02-13T15:00",
    });
    const left = await w.create({
      title: "Left it",
      starts: "2027-02-14T14:00",
      ends: "2027-02-14T15:00",
    });
    const past = await w.create({
      title: "Last week",
      starts: "2027-02-02T14:00",
      ends: "2027-02-02T15:00",
    });
    const m = await w.member();
    const actor = { memberId: m.id };
    for (const id of [mine, left])
      expect((await w.events.signUpForEvent(w.db, actor, { id })).ok).toBe(
        true,
      );
    await w.events.cancelEventSignUp(w.db, actor, { id: left });
    await w.insert(w.s.eventSignUps, { eventId: past, memberId: m.id });
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Dentist",
            start: "2027-02-11T18:00:00Z",
            end: "2027-02-11T19:00:00Z",
          },
        ],
      },
    ]);
    const r = await w.look(m, { show: "signed-up" });
    expect(w.titles(r)).toEqual(["Last week", "Dentist", "Mine"]);
    expect(r.entries.find((e) => e.title === "Mine")!.signedUp).toBe(true);
    expect(r.counts.signedUp).toBe(1);
    expect(w.titles(await w.look(m))).toEqual([
      "Last week",
      "Dentist",
      "Mine",
      "Not mine",
      "Left it",
    ]);
  });

  it("Confirm Fits your free time returns open upcoming events the member may sign up for that don't clash with their Google Calendar, and counts them", async () => {
    const w = await world();
    const active = (
      await w.insert(w.s.accountTypes, {
        name: "Active",
        pluralName: "Actives",
      })
    ).id;
    await w.create({
      title: "Free slot",
      starts: "2027-02-12T14:00",
      ends: "2027-02-12T16:00",
    });
    await w.create({
      title: "Clashes",
      starts: "2027-02-13T14:00",
      ends: "2027-02-13T16:00",
    });
    await w.create({
      title: "Not for me",
      starts: "2027-02-14T14:00",
      ends: "2027-02-14T16:00",
      whoCanSignUp: { accountTypeIds: [active] },
    });
    await w.create({
      title: "Already over",
      starts: "2027-02-02T14:00",
      ends: "2027-02-02T16:00",
    });
    const m = await w.member();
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
    const r = await w.look(m, { show: "fits" });
    expect(
      r.entries.filter((e) => e.kind === "chapter").map((e) => e.title),
    ).toEqual(["Free slot"]);
    expect(
      r.entries.some((e) => e.kind === "google" && e.title === "Lab"),
    ).toBe(true);
    expect(r.counts.fits).toBe(1);
    expect((await w.look(m)).counts.fits).toBe(1);
  });

  it("Confirm Fits your free time has no count and no events while Google Calendar isn't connected", async () => {
    const w = await world();
    await w.create();
    const m = await w.member();
    const r = await w.look(m, { show: "fits" });
    expect(r.google).toBe("not-connected");
    expect(r.counts.fits).toBeNull();
    expect(r.entries).toEqual([]);
    expect(w.titles(await w.look(m))).toEqual(["Beach cleanup"]);
  });
});

describe("When Google can't be read the second time", () => {
  it("Confirm when the busy times for later events can't be read, Google counts as failed and no event is listed as fitting", async () => {
    const w = await world();
    await w.create({ title: "This month" });
    await w.create({
      title: "Clashes next month",
      starts: "2027-03-12T14:00",
      ends: "2027-03-12T16:00",
    });
    const m = await w.member();
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [
          {
            title: "Lab",
            start: "2027-03-12T22:00:00Z",
            end: "2027-03-13T00:00:00Z",
          },
        ],
      },
    ]);
    // The period shown reads fine; a read that starts anywhere else fails.
    let refused = 0;
    const flaky: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (
        url.pathname.endsWith("/events") &&
        url.searchParams.get("timeMin") !== FEBRUARY.from.toISOString()
      ) {
        refused += 1;
        return new Response("{}", { status: 500 });
      }
      return w.deps.fetch(input, init);
    };
    for (const show of ["fits", "all"] as const) {
      const r = await w.loadCalendarView(
        w.db,
        m.id,
        { ...FEBRUARY, show },
        { ...w.deps, fetch: flaky },
      );
      expect(r.google, show).toBe("failed");
      expect(r.lists.fits, show).toBeNull();
      expect(r.counts.fits, show).toBeNull();
      if (show === "fits") {
        expect(
          r.entries.filter((e: { kind: string }) => e.kind === "chapter"),
        ).toEqual([]);
      }
    }
    expect(refused).toBeGreaterThan(0);
  });
});

// ---- waiting-list places and held spots ---------------------------------------

/** The calendar world with the waiting list on, and ways to be on it. */
async function waitingWorld() {
  const w = await world();
  await w.insert(w.s.featureSwitches, {
    name: "waiting-list",
    state: "everyone",
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const { loadUpcomingEvents } = await load("@root/server/calendar-view.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  /** An event on that day of February 2027, 2 to 4 pm unless `over` says. */
  const event = (
    title: string,
    day: number,
    over: Record<string, unknown> = {},
  ) =>
    w.create({
      title,
      starts: `2027-02-${day}T14:00`,
      ends: `2027-02-${day}T16:00`,
      ...over,
    });
  const signUp = (eventId: string, memberId: string) =>
    w.insert(w.s.eventSignUps, { eventId, memberId });
  /** A place in line; with `holdUntil`, a spot held for them until then. */
  const wait = (
    eventId: string,
    memberId: string,
    over: { holdUntil?: Date; joinedAt?: string } = {},
  ) =>
    w.insert(w.s.eventWaitlist, {
      eventId,
      memberId,
      joinedAt: new Date(over.joinedAt ?? "2027-02-10T19:00:00Z"),
      offeredAt: over.holdUntil ? new Date("2027-02-10T19:30:00Z") : null,
      holdUntil: over.holdUntil ?? null,
    });
  const upcoming = async (memberId: string) =>
    (await loadUpcomingEvents(
      w.db,
      memberId,
      await loadAccess(w.db, memberId),
    )) as {
      signedUp: { title: string; standing: string }[];
      open: { title: string }[];
    };
  const standings = async (memberId: string) =>
    (await upcoming(memberId)).signedUp.map((e) => [e.title, e.standing]);
  return { ...w, event, signUp, wait, upcoming, standings };
}

describe("Waiting-list places and held spots", () => {
  it("Confirm a waiting-list place and a held spot are listed with the member's sign-ups, marked apart from them and never as fitting, even with the calendar hidden", async () => {
    const w = await waitingWorld();
    const m = await w.member();
    const ahead = await w.member();
    const holder = await w.member();
    const signedUp = await w.event("Signed up for", 20);
    const waiting = await w.event("Waiting for", 21, { attendanceLimit: 1 });
    const held = await w.event("Held for me", 22, { attendanceLimit: 1 });
    await w.event("Open to all", 23);
    await w.signUp(signedUp, m.id);
    await w.signUp(waiting, holder.id);
    await w.wait(waiting, ahead.id, { joinedAt: "2027-02-10T18:00:00Z" });
    await w.wait(waiting, m.id);
    const until = new Date("2027-02-10T23:00:00Z");
    await w.wait(held, m.id, { holdUntil: until });
    await w.connect(m);

    const mine = ["Signed up for", "Waiting for", "Held for me"];
    const standings = [
      ["Signed up for", "signed-up"],
      ["Waiting for", "waiting"],
      ["Held for me", "held"],
    ];
    const all = await w.look(m);
    expect(all.entries.map((e) => [e.title, e.signedUp, e.waiting])).toEqual([
      ["Signed up for", true, null],
      ["Waiting for", false, { kind: "waiting", place: 2 }],
      ["Held for me", false, { kind: "held", until }],
      ["Open to all", false, null],
    ]);

    const check = async (when: string) => {
      const r = await w.look(m);
      expect(
        r.lists.signedUp.map((e) => e.title),
        when,
      ).toEqual(mine);
      expect(r.counts.signedUp, when).toBe(3);
      const chosen = await w.look(m, { show: "signed-up" });
      expect(w.titles(chosen), when).toEqual(mine);
      expect(await w.standings(m.id), when).toEqual(standings);
      const open = (await w.upcoming(m.id)).open.map((e) => e.title);
      expect(open, when).not.toContain("Waiting for");
      expect(open, when).not.toContain("Held for me");
      const fits = await w.look(m, { show: "fits" });
      expect(fits.counts.fits, when).toBe(when === "shown" ? 1 : 0);
      expect(w.titles(fits), when).toEqual(
        when === "shown" ? ["Open to all"] : [],
      );
    };
    await check("shown");
    const service = await w.calendarOf(w.service);
    const hide = await w.view.setCalendarHidden(
      w.db,
      { memberId: m.id },
      { calendarId: service.id, hidden: true },
    );
    expect(hide.ok, JSON.stringify(hide)).toBe(true);
    await check("hidden");
  });

  it("Confirm the calendar offers accept for a held spot, leave for a waiting-list place on a full event and sign up for one with room, beside sign up and cancel", async () => {
    const w = await waitingWorld();
    const m = await w.member();
    const holder = await w.member();
    const signedUp = await w.event("Signed up for", 20);
    const waiting = await w.event("Waiting for", 21, { attendanceLimit: 1 });
    const held = await w.event("Held for me", 22, { attendanceLimit: 1 });
    await w.event("Open to all", 23);
    const room = await w.event("Waiting with room", 24, { attendanceLimit: 2 });
    await w.signUp(signedUp, m.id);
    await w.signUp(waiting, holder.id);
    await w.wait(waiting, m.id);
    await w.wait(room, m.id);
    await w.wait(held, m.id, {
      holdUntil: new Date("2027-02-10T23:00:00Z"),
    });

    const all = await w.look(m);
    expect(all.entries.map((e) => [e.title, e.action])).toEqual([
      ["Signed up for", "cancel"],
      ["Waiting for", "leave"],
      ["Held for me", "accept"],
      ["Open to all", "sign-up"],
      ["Waiting with room", "sign-up"],
    ]);
  });

  it("Confirm the calendar offers join, with how many are waiting, for a full event the member could sign up for while the waiting list is on", async () => {
    const w = await waitingWorld();
    const m = await w.member();
    const holder = await w.member();
    const officers = await w.insert(w.s.accountTypes, {
      name: "Officer",
      pluralName: "Officers",
      sortOrder: 9,
    });
    const full = async (
      title: string,
      day: number,
      waiting: number,
      over: Record<string, unknown> = {},
    ) => {
      const id = await w.event(title, day, { attendanceLimit: 1, ...over });
      await w.signUp(id, holder.id);
      for (let i = 0; i < waiting; i++) {
        await w.wait(id, (await w.member()).id);
      }
    };
    await full("Two waiting", 20, 2);
    await full("One waiting", 21, 1);
    await full("Nobody waiting", 22, 0);
    await w.event("Has room", 23, { attendanceLimit: 2 });
    await full("Locked", 24, 0, { signUpsLock: "2027-02-09T09:00" });
    await full("Not open yet", 25, 0, { signUpsOpen: "2027-02-12T09:00" });
    await full("Officers only", 26, 0, {
      whoCanSignUp: { accountTypeIds: [officers.id] },
    });

    const all = await w.look(m);
    expect(all.entries.map((e) => [e.title, e.action])).toEqual([
      ["Two waiting", "join"],
      ["One waiting", "join"],
      ["Nobody waiting", "join"],
      ["Has room", "sign-up"],
      ["Locked", null],
      ["Not open yet", null],
      ["Officers only", null],
    ]);
    expect(all.entries.slice(0, 3)).toMatchObject([
      { waitingCount: 2 },
      { waitingCount: 1 },
      { waitingCount: 0 },
    ]);

    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "waiting-list"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const off = await w.look(m);
    expect(off.entries.map((e) => e.action)).not.toContain("join");
  });

  it("Confirm a hold that has run out, a cancelled event and a waiting list that has closed aren't listed with the member's sign-ups", async () => {
    const w = await waitingWorld();
    const m = await w.member();
    const live = await w.event("Still waiting", 20, { attendanceLimit: 1 });
    const ranOut = await w.event("Hold ran out", 21, { attendanceLimit: 1 });
    const cancelled = await w.event("Called off", 22, { attendanceLimit: 1 });
    const locked = await w.event("Sign-ups locked", 23, {
      attendanceLimit: 1,
      signUpsLock: "2027-02-09T09:00",
    });
    const started = await w.event("Already started", 24, {
      starts: "2027-02-09T09:00",
      attendanceLimit: 1,
    });
    await w.wait(live, m.id);
    await w.wait(ranOut, m.id, {
      holdUntil: new Date("2027-02-10T19:45:00Z"),
    });
    for (const id of [cancelled, locked, started]) await w.wait(id, m.id);
    await w.db
      .update(w.s.events)
      .set({ cancelledAt: new Date("2027-02-10T19:00:00Z") })
      .where(eq(w.s.events.id, cancelled));

    const all = await w.look(m);
    expect(all.lists.signedUp.map((e) => e.title)).toEqual(["Still waiting"]);
    expect(all.counts.signedUp).toBe(1);
    expect(w.titles(await w.look(m, { show: "signed-up" }))).toEqual([
      "Still waiting",
    ]);
    expect(await w.standings(m.id)).toEqual([["Still waiting", "waiting"]]);
    expect(
      all.entries.filter((e) => e.waiting !== null).map((e) => e.title),
    ).toEqual(["Still waiting"]);
  });
});

describe("Who can sign up narrowed while the member waits", () => {
  it("Confirm an event they're passed over for isn't among their sign-ups, their count or what Home reads, while a spot already held still is", async () => {
    const w = await waitingWorld();
    const m = await w.member();
    const officers = await w.insert(w.s.accountTypes, {
      name: "Officer",
      pluralName: "Officers",
      sortOrder: 9,
    });
    const narrowed = {
      attendanceLimit: 2,
      whoCanSignUp: { accountTypeIds: [officers.id] },
    };
    const passed = await w.event("Passed over", 20, narrowed);
    const held = await w.event("Held though narrowed", 21, narrowed);
    await w.wait(passed, m.id);
    await w.wait(held, m.id, {
      holdUntil: new Date("2027-02-10T23:00:00Z"),
    });

    const all = await w.look(m);
    expect(all.lists.signedUp.map((e) => e.title)).toEqual([
      "Held though narrowed",
    ]);
    expect(all.counts.signedUp).toBe(1);
    expect(w.titles(await w.look(m, { show: "signed-up" }))).toEqual([
      "Held though narrowed",
    ]);
    expect(await w.standings(m.id)).toEqual([["Held though narrowed", "held"]]);
    const { open } = await w.upcoming(m.id);
    expect(open.map((e) => e.title)).toEqual([]);
  });
});

describe("Held spots on Home", () => {
  it("Confirm held spots come first, the soonest to end at the top, and all of them show even when that is more than 5", async () => {
    const w = await waitingWorld();
    const { homeEvents } = await load("@root/server/home-events.ts");
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const rows = async (memberId: string) =>
      (
        await homeEvents(w.db, await loadAccess(w.db, memberId))
      ).signedUp.rows.map((e: { title: string }) => e.title);
    const limited = { attendanceLimit: 1 };
    const hold = async (memberId: string, day: number, hour: number) =>
      w.wait(await w.event(`Held ${day}`, day, limited), memberId, {
        holdUntil: new Date(`2027-02-11T${hour}:00:00Z`),
      });

    // A few: the held ones first, then the rest by date, 5 in all.
    const few = await w.member();
    for (const day of [11, 12, 13, 14])
      await w.signUp(await w.event(`Signed up ${day}`, day), few.id);
    await hold(few.id, 20, 12);
    await hold(few.id, 21, 10);
    expect(await rows(few.id)).toEqual([
      "Held 21",
      "Held 20",
      "Signed up 11",
      "Signed up 12",
      "Signed up 13",
    ]);

    // Six held: none is left behind "See all", and no other row joins them.
    const many = await w.member();
    await w.signUp(await w.event("Signed up 15", 15), many.id);
    for (const [day, hour] of [
      [22, 15],
      [23, 13],
      [24, 16],
      [25, 11],
      [26, 14],
      [27, 12],
    ] as const)
      await hold(many.id, day, hour);
    expect(await rows(many.id)).toEqual([
      "Held 25",
      "Held 27",
      "Held 23",
      "Held 26",
      "Held 22",
      "Held 24",
    ]);
  });
});

// ---- copies in the member's Google Calendar ---------------------------------

describe("A chapter event that's also in the member's Google Calendar", () => {
  type View = Awaited<ReturnType<Awaited<ReturnType<typeof world>>["look"]>>;

  async function viewWithCopy(how: "uid" | "link" | "unrelated") {
    const w = await world();
    const id = await w.create({ title: "Beach cleanup" });
    const m = await w.member();
    const same = {
      title: "Beach cleanup (copy)",
      start: "2027-02-12T22:00:00Z",
      end: "2027-02-13T00:00:00Z",
    };
    const extra =
      how === "uid"
        ? { iCalUID: `${id.replace(/-/g, "")}@google.com` }
        : how === "link"
          ? { description: `More: ${ORIGIN}/events/${id}` }
          : { iCalUID: "someone-elses-event@google.com" };
    await w.connect(m, [
      {
        id: "me@example.com",
        name: "Personal",
        events: [{ ...same, ...extra }],
      },
    ]);
    return { w, r: (await w.look(m)) as View, id };
  }

  for (const [how, label] of [
    ["uid", "its iCalendar UID"],
    ["link", "HQ's link in its description"],
  ] as const) {
    it(`Confirm a Google copy found by ${label} shows once, as the chapter event marked as in Google Calendar, and isn't a clash`, async () => {
      const { r } = await viewWithCopy(how);
      expect(r.entries.map((e) => [e.kind, e.title])).toEqual([
        ["chapter", "Beach cleanup"],
      ]);
      expect(r.entries[0]).toMatchObject({
        inGoogleCalendar: true,
        clash: false,
      });
    });
  }

  it("Confirm a Google event that only overlaps a chapter event stays its own entry and the chapter event clashes", async () => {
    const { r } = await viewWithCopy("unrelated");
    expect(r.entries.map((e) => [e.kind, e.title]).sort()).toEqual([
      ["chapter", "Beach cleanup"],
      ["google", "Beach cleanup (copy)"],
    ]);
    const chapter = r.entries.find((e) => e.kind === "chapter")!;
    expect(chapter).toMatchObject({ inGoogleCalendar: false, clash: true });
  });
});

// ---- colors ------------------------------------------------------------------

describe("Setting a calendar's color from the Filter panel", () => {
  it("Confirm someone who can set requirements changes a requirement's calendar color for everyone, and the requirement's color with it", async () => {
    const w = await world();
    await w.create();
    const calendar = await w.calendarOf(w.service);
    const done = await w.view.setCalendarColor(
      w.db,
      { memberId: w.setter.id },
      { calendarId: calendar.id, color: "green" },
    );
    expect(done.ok, JSON.stringify(done)).toBe(true);
    const requirement = (
      await w.db
        .select()
        .from(w.s.requirements)
        .where(eq(w.s.requirements.id, w.service))
    )[0];
    expect(requirement.color).toBe("green");
    expect((await w.calendarOf(w.service)).color).toBe("green");
    const anyone = await w.member();
    expect((await w.look(anyone)).entries[0]!.color).toBe("green");
  });

  it("Confirm someone with Manage calendars changes another calendar's color, and only they can", async () => {
    const w = await world();
    const made = await w.calActions.createCalendar(
      w.db,
      { memberId: w.manager.id },
      { name: "Chapter meetings" },
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const id = made.data.id as string;
    const ok = await w.view.setCalendarColor(
      w.db,
      { memberId: w.manager.id },
      { calendarId: id, color: "red" },
    );
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    const row = () =>
      w.db.select().from(w.s.calendars).where(eq(w.s.calendars.id, id));
    expect((await row())[0].color).toBe("red");
    for (const who of [w.setter, await w.member()]) {
      const r = await w.view.setCalendarColor(
        w.db,
        { memberId: who.id },
        { calendarId: id, color: "blue" },
      );
      expect(r).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect((await row())[0].color).toBe("red");
  });

  it("Confirm Manage calendars alone can't recolor a requirement's calendar, and only the eight colors are accepted", async () => {
    const w = await world();
    const calendar = await w.calendarOf(w.service);
    const refused = await w.view.setCalendarColor(
      w.db,
      { memberId: w.manager.id },
      { calendarId: calendar.id, color: "green" },
    );
    expect(refused).toMatchObject({ ok: false, error: "forbidden" });
    const odd = await w.view.setCalendarColor(
      w.db,
      { memberId: w.setter.id },
      { calendarId: calendar.id, color: "teal" },
    );
    expect(odd).toMatchObject({ ok: false, error: "invalid-input" });
    expect((await w.calendarOf(w.service)).color).toBe("purple");
  });
});

// ---- cancelled events ---------------------------------------------------------

describe("A cancelled event on the calendar", () => {
  it("Confirm a cancelled event is marked in every Show that lists it, and offers no sign-up or cancel", async () => {
    const w = await world();
    const mine = await w.create({ title: "Mine" });
    const theirs = await w.create({
      title: "Theirs",
      starts: "2027-02-13T14:00",
      ends: "2027-02-13T15:00",
    });
    await w.create({
      title: "Still on",
      starts: "2027-02-14T14:00",
      ends: "2027-02-14T15:00",
    });
    const m = await w.member();
    const actor = { memberId: m.id };
    expect((await w.events.signUpForEvent(w.db, actor, { id: mine })).ok).toBe(
      true,
    );
    for (const id of [mine, theirs]) {
      const r = await w.events.cancelEvent(
        w.db,
        { memberId: w.creator.id },
        { id, applyTo: "this", message: "Rain." },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    await w.connect(m);

    const all = await w.look(m);
    expect(all.entries.map((e) => [e.title, e.cancelledAt, e.action])).toEqual([
      ["Mine", PINNED, null],
      ["Theirs", PINNED, null],
      ["Still on", null, "sign-up"],
    ]);
    const signedUp = await w.look(m, { show: "signed-up" });
    expect(signedUp.entries.map((e) => [e.title, e.cancelledAt])).toEqual([
      ["Mine", PINNED],
    ]);
    expect(w.titles(await w.look(m, { show: "fits" }))).toEqual(["Still on"]);
  });
});

// ---- what closing said about a past sign-up ------------------------------------

describe("A past event the member signed up for", () => {
  /** Ended events the member signed up for, and the people and steps to close them. */
  async function past() {
    const w = await world();
    const closer = await w.grantedOnly("close-events");
    const officer = await w.grantedOnly("change-chapter-settings");
    const closing = await load("@root/server/actions/closing.ts");
    const settings = await load("@root/server/actions/chapter-settings.ts");
    const m = await w.member();
    const me = { memberId: m.id };
    const by = { memberId: closer.id };
    let day = 0;
    const ended = async (title: string) => {
      day += 1;
      const id = await w.create({
        title,
        starts: `2027-02-0${day}T14:00`,
        ends: `2027-02-0${day}T16:00`,
      });
      await w.insert(w.s.eventSignUps, { eventId: id, memberId: m.id });
      return id;
    };
    const ok = (r: { ok: boolean }) =>
      expect(r.ok, JSON.stringify(r)).toBe(true);
    const decide = async (eventId: string, decision: string) =>
      ok(
        await closing.saveDecisions(w.db, by, {
          eventId,
          decisions: [{ memberId: m.id, decision, drove: false }],
        }),
      );
    const close = async (eventId: string) =>
      ok(await closing.closeEvent(w.db, by, { eventId }));
    const approve = async (eventId: string) =>
      ok(
        await closing.approveClose(
          w.db,
          { memberId: (await w.grantedOnly("close-events")).id },
          { eventId },
        ),
      );
    const reopen = async (eventId: string) =>
      ok(await closing.reopenEvent(w.db, by, { eventId }));
    const needApproval = async () =>
      ok(
        await settings.changeChapterSettings(
          w.db,
          { memberId: officer.id },
          { closeNeedsApproval: true },
        ),
      );
    const marks = async (show?: string) =>
      Object.fromEntries(
        (await w.look(m, show ? { show } : {})).entries.map((e) => [
          e.title,
          e.attendance,
        ]),
      );
    return {
      w,
      m,
      me,
      ended,
      decide,
      close,
      approve,
      reopen,
      needApproval,
      marks,
    };
  }

  it("Confirm a closed event says attended, excused or didn't attend, under All events and Your sign-ups", async () => {
    const p = await past();
    const approved = await p.ended("Approved");
    const excused = await p.ended("Excused");
    const rejected = await p.ended("Rejected");
    const undecided = await p.ended("Undecided");
    await p.ended("Not closed");
    await p.decide(approved, "approved");
    await p.decide(excused, "excused");
    await p.decide(rejected, "rejected");
    for (const id of [approved, excused, rejected, undecided])
      await p.close(id);
    const expected = {
      Approved: "attended",
      Excused: "excused",
      Rejected: "didnt-attend",
      Undecided: "didnt-attend",
      "Not closed": null,
    };
    expect(await p.marks()).toEqual(expected);
    expect(await p.marks("signed-up")).toEqual(expected);
  });

  it("Confirm nothing is said while a close waits for its second approval, and reopening takes it away again", async () => {
    const p = await past();
    const id = await p.ended("Cleanup");
    await p.needApproval();
    await p.decide(id, "approved");
    await p.close(id);
    expect(await p.marks()).toEqual({ Cleanup: null });
    await p.approve(id);
    expect(await p.marks()).toEqual({ Cleanup: "attended" });
    await p.reopen(id);
    expect(await p.marks()).toEqual({ Cleanup: null });
  });

  it("Confirm a cancelled sign-up, and an event the member never signed up for, say nothing once closed", async () => {
    const p = await past();
    const left = await p.ended("Left it");
    await p.w.db
      .update(p.w.s.eventSignUps)
      .set({ cancelledAt: PINNED })
      .where(eq(p.w.s.eventSignUps.eventId, left));
    const never = await p.w.create({
      title: "Never signed up",
      starts: "2027-02-05T14:00",
      ends: "2027-02-05T16:00",
    });
    await p.close(left);
    await p.close(never);
    expect(await p.marks()).toEqual({
      "Left it": null,
      "Never signed up": null,
    });
  });
});

// ---- the switch ---------------------------------------------------------------

describe("The month-calendar switch", () => {
  it("Confirm the switch covers /calendar but not the Events page", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    expect(featureForPath("/calendar")).toBe("month-calendar");
    expect(featureForPath("/events")).not.toBe("month-calendar");
  });

  it("Confirm every action answers not found while the switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const calendar = await w.calendarOf(w.service);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "month-calendar"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    const who = { memberId: admin.id };
    for (const r of [
      await w.view.saveCalendarView(w.db, who, {
        screen: "large",
        view: "week",
      }),
      await w.view.setCalendarHidden(w.db, who, {
        calendarId: calendar.id,
        hidden: true,
      }),
      await w.view.setCalendarColor(w.db, who, {
        calendarId: calendar.id,
        color: "green",
      }),
    ]) {
      expect(r).toMatchObject({ ok: false, error: "not-found" });
    }
    expect(await w.view.getCalendarView(w.db, admin.id, "large")).toBe("month");
    expect((await w.calendarOf(w.service)).color).toBe("purple");
  });
});

// ---- one requirement's events ------------------------------------------------

/** The member owes Service as an Active; Fellowship asks nothing of them. */
async function owingService() {
  const w = await world();
  await w.insert(w.s.featureSwitches, {
    name: "waiting-list",
    state: "everyone",
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const [term] = await w.db.select().from(w.s.terms);
  const type = async (name: string) =>
    (await w.insert(w.s.accountTypes, { name, pluralName: `${name}s` })).id;
  const active = await type("Active");
  const other = await type("Alumni");
  const m = await w.member();
  await w.insert(w.s.memberAccountTypes, {
    memberId: m.id,
    termId: term.id,
    accountTypeId: active,
  });
  await w.insert(w.s.requirementTargets, {
    requirementId: w.service,
    termId: term.id,
    accountTypeId: active,
    amount: 600,
  });
  const { loadCreditEvents } = await load("@root/server/credit-events.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const read = async (requirementId: string) =>
    loadCreditEvents(w.db, await loadAccess(w.db, m.id), requirementId);
  const on = (title: string, day: string, over = {}) =>
    w.create({
      title,
      starts: `${day}T14:00`,
      ends: `${day}T16:00`,
      ...over,
    });
  return { ...w, m, other, read, on };
}

describe("One requirement's events", () => {
  /** A member owing Service, with helpers for parts of one linked activity. */
  async function linking() {
    const w = await owingService();
    await w.insert(w.s.featureSwitches, {
      name: "linked-events",
      state: "everyone",
    });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const link = async (...eventIds: string[]) => {
      const r = await w.events.linkEvents(
        w.db,
        { memberId: w.creator.id },
        { eventIds, name: "Weekend" },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };
    const signUp = (eventId: string) =>
      w.insert(w.s.eventSignUps, { eventId, memberId: w.m.id });
    const close = async (eventId: string, decision?: string) => {
      if (decision) {
        await w.db
          .insert(w.s.eventAttendanceDecisions)
          .values({ eventId, memberId: w.m.id, decision });
      }
      await w.db
        .update(w.s.events)
        .set({ closedAt: PINNED, closeApprovedAt: PINNED })
        .where(eq(w.s.events.id, eventId));
    };
    /** A part already over and one still to come, linked. */
    const pair = async (over: Record<string, unknown> = {}) => {
      const first = await w.on("First part", "2027-02-02", over);
      const later = await w.on("Later part", "2027-02-20");
      await link(first, later);
      return { first, later };
    };
    return { ...w, link, signUp, close, pair };
  }

  it("Confirm an event whose sign-ups haven't opened yet is in the list", async () => {
    const w = await linking();
    const notOpen = await w.on("Not open yet", "2027-03-22", {
      signUpsOpen: "2027-03-01T09:00",
    });
    expect([...(await w.read(w.service)).eventIds]).toEqual([notOpen]);
  });

  it("Confirm a later part of a linked set is left out once the member has missed a part: turned down at a closed part, or never signed up for one that's over", async () => {
    const w = await linking();

    const turnedDown = await w.pair();
    await w.signUp(turnedDown.first);
    await w.close(turnedDown.first, "rejected");

    const neverApproved = await w.pair();
    await w.signUp(neverApproved.first);
    await w.close(neverApproved.first);

    const neverSignedUp = await w.pair();

    const closedWithout = await w.pair();
    await w.close(closedWithout.first);

    // The missed part gives other credit: the set still can't give any.
    const otherCredit = await w.pair({
      attendCredit: [{ requirementId: w.fellowship, credit: "1h" }],
    });

    const r = await w.read(w.service);
    expect([...r.eventIds]).toEqual([]);
    for (const set of [
      turnedDown,
      neverApproved,
      neverSignedUp,
      closedWithout,
      otherCredit,
    ]) {
      expect(r.eventIds.has(set.later)).toBe(false);
    }

    // Signing up for one anyway adds nothing to the member's own figure.
    await w.signUp(turnedDown.later);
    const { memberProgress } = await load("@root/server/progress.ts");
    const [term] = await w.db.select().from(w.s.terms);
    const rows = await memberProgress(w.db, {
      memberId: w.m.id,
      termId: term.id,
    });
    expect(
      rows.find(
        (x: { requirementId: string }) => x.requirementId === w.service,
      ),
    ).toMatchObject({ signedUp: 0 });
  });

  it("Confirm a later part stays in the list while the member can still get the set's credit: attended, excused, signed up for a part not closed yet, or no part over", async () => {
    const w = await linking();

    const attended = await w.pair();
    await w.signUp(attended.first);
    await w.close(attended.first, "approved");

    const excused = await w.pair();
    await w.signUp(excused.first);
    await w.close(excused.first, "excused");

    const notClosed = await w.pair();
    await w.signUp(notClosed.first);

    const first = await w.on("Coming first", "2027-02-18");
    const second = await w.on("Coming second", "2027-02-19");
    await w.link(first, second);

    const r = await w.read(w.service);
    expect([...r.eventIds].sort()).toEqual(
      [attended.later, excused.later, notClosed.later, first, second].sort(),
    );
  });

  it("Confirm a percentage requirement still lists the later part of a set the member missed a part of, since it counts events", async () => {
    const w = await linking();
    const made = await (
      await load("@root/server/actions/requirements.ts")
    ).createRequirement(
      w.db,
      { memberId: w.setter.id },
      { name: "Meetings", kind: "percentage" },
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const meetings = made.data.id as string;
    const [term] = await w.db.select().from(w.s.terms);
    const [held] = await w.db.select().from(w.s.memberAccountTypes);
    await w.insert(w.s.requirementTargets, {
      requirementId: meetings,
      termId: term.id,
      accountTypeId: held.accountTypeId,
      amount: 75,
    });
    const set = await w.pair();
    for (const id of [set.first, set.later]) {
      await w.db
        .update(w.s.eventCredits)
        .set({ requirementId: meetings, amount: 1 })
        .where(eq(w.s.eventCredits.eventId, id));
    }

    expect([...(await w.read(meetings)).eventIds]).toEqual([set.later]);
  });

  it("Confirm they are every event from today to the term's last day that gives its credit and the member can still sign up for, hidden calendars and full waiting lists included", async () => {
    const w = await owingService();
    const actor = { memberId: w.m.id };
    const someone = await w.member();

    const open = await w.on("Open", "2027-02-12");
    const lastDay = await w.on("Last day", "2027-05-14");
    const both = await w.on("Both", "2027-03-02", {
      attendCredit: [
        { requirementId: w.fellowship, credit: "1h" },
        { requirementId: w.service, credit: "1h" },
      ],
    });
    const full = await w.on("Full", "2027-03-03");

    const signedUp = await w.on("Signed up", "2027-02-13");
    const waiting = await w.on("Waiting", "2027-02-14");
    await w.on("Past", "2027-02-02");
    await w.on("After the term", "2027-05-15");
    await w.on("Locked", "2027-02-20", { signUpsLock: "2027-02-09T12:00" });
    const cancelled = await w.on("Cancelled", "2027-02-21");
    await w.on("Other credit", "2027-02-22", {
      attendCredit: [{ requirementId: w.fellowship, credit: "1h" }],
    });
    await w.on("Not theirs to see", "2027-02-23", {
      whoCanSee: { accountTypeIds: [w.other] },
    });
    await w.on("Not theirs to join", "2027-02-24", {
      whoCanSignUp: { accountTypeIds: [w.other] },
    });

    for (const id of [full, waiting]) {
      await w.db
        .update(w.s.events)
        .set({ attendanceLimit: 1 })
        .where(eq(w.s.events.id, id));
      await w.insert(w.s.eventSignUps, { eventId: id, memberId: someone.id });
    }
    await w.insert(w.s.eventWaitlist, { eventId: waiting, memberId: w.m.id });
    expect(
      (await w.events.signUpForEvent(w.db, actor, { id: signedUp })).ok,
    ).toBe(true);
    expect(
      (
        await w.events.cancelEvent(
          w.db,
          { memberId: w.creator.id },
          { id: cancelled, message: "Rain." },
        )
      ).ok,
    ).toBe(true);
    const hidden = await w.view.setCalendarHidden(w.db, actor, {
      calendarId: (await w.calendarOf(w.service)).id,
      hidden: true,
    });
    expect(hidden.ok, JSON.stringify(hidden)).toBe(true);

    const r = await w.read(w.service);
    expect(r.requirement).toMatchObject({ id: w.service, name: "Service" });
    expect(r.from).toBeDefined();
    expect(r.to).toBeDefined();
    expect([...r.eventIds].sort()).toEqual([open, lastDay, both, full].sort());
  });

  it("Confirm a requirement the member doesn't owe, or one that doesn't exist, gives nothing at all", async () => {
    const w = await owingService();
    await w.on("Fellowship night", "2027-02-12", {
      attendCredit: [{ requirementId: w.fellowship, credit: "1h" }],
    });
    expect(await w.read(w.fellowship)).toBeNull();
    expect(await w.read("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});
