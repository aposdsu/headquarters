// Acceptance tests for HQ's Google calendars: a public calendar for each
// requirement and for the other calendars people with "Manage calendars"
// make, with every event change reaching Google through the outbox. No screen,
// so these are Vitest + PGlite tests with a fake Google (fake-google-calendar-api.ts)
// at the fetch edge, stubbed over the global fetch. The calendar settings pages
// and the event form's Calendar choice are other work; these are the server side.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   a "google-calendars" entry (no pages: paths [])
//   server/permissions/list.ts  "manage-calendars", "Manage calendars", given to the
//                             executive board by default
//   server/actions/calendars.ts   (permission "manage-calendars", feature "month-calendar")
//     createCalendar(db, actor, { name, color? }) -> data { id }
//       a calendar that isn't a requirement's; without a color it takes the
//       first of blue, green, purple, orange, pink, yellow, red, gray that no
//       requirement or calendar has
//     describeCalendarDelete(db, actor, { id }) -> data { name, eventCount,
//       events: [{ id, title, startsAt }] }     every event on it, soonest first
//     deleteCalendar(db, actor, { id })         its events go back to their main
//                                               requirement's calendar
//   server/calendars.ts
//     listCalendars(db) -> [{ id, name, color, requirementId: string | null,
//                             googleId: string | null }]
//       one per requirement and per other calendar; id is HQ's; googleId is
//       Google's calendar id once the outbox has made it
//   server/actions/requirements.ts
//     createRequirement / updateRequirement / deleteRequirement make, recolor
//       and remove the requirement's calendar; a requirement's calendar always
//       has the requirement's color
//     describeRequirementDelete(...) gains
//       calendar: { name, whoLosesIt: "everyone" } | null
//   server/actions/events.ts
//     createEvent / updateEvent input gains calendarId?: string (an HQ calendar
//       id); left out, the event is on its main requirement's calendar
//   server/calendars.ts   also exports queueEventSync(tx, eventId): queues, in the caller's
//                      transaction, bringing the event's Google copy in line with HQ's
//                      record. Whatever cancels or deletes an event calls it; with the
//                      event's row gone, the copy is deleted from Google. It queues
//                      nothing while the switch is off. createEvent and updateEvent call it.
//   server/events.ts   getEvent(db, id) gains calendarId: the calendar the event is
//                      on, never null (its main requirement's calendar unless moved)
//   server/jobs/handlers.ts  `handlers` carries out the Google work, and one of
//                      `dailyTasks` is the sweep, both calling Google with the global fetch
//
// Members' own copies of the events they sign up for (the "Members' own copies"
// tests at the end; the screens are in member-calendar-copies.spec.ts):
//   server/features/list.ts   a "calendar-adding" entry (no pages), on top of "google-calendars"
//   server/google/member-copies.ts
//     ADDING_SCOPE = "https://www.googleapis.com/auth/calendar.events.owned"
//     memberEventId(eventId, memberId) -> the Google event id of that member's copy:
//       base32hex (a-v and 0-9, 5 to 1024 characters), the same for the same pair,
//       different for any other pair
//     addingSettings(db, memberId) -> null while "calendar-adding" is off (or the member
//       isn't connected), else { on: boolean, calendarId: string | null, stopped: boolean }
//       on is true from the moment they connect with ADDING_SCOPE granted; calendarId
//       null means their main calendar; stopped is true once HQ found their access ended
//     catchUpOffer(db, memberId) -> { count, calendarName } | null: the events they are
//       signed up for (not cancelled) that start in the term today is in (whichever term
//       is marked current) and aren't in their Google Calendar yet; null with nothing
//       to add, or while adding is off
//     eventInGoogleCalendar(db, memberId, eventId) -> { calendarName } | null: reads the
//       member's Google calendars; the event is there when a copy HQ added is (by its id), or
//       an event's iCalUID is "<chapter Google event id>@google.com", or an event's
//       description holds HQ's link to the event
//   server/actions/google-calendar.ts   (permission any-member; behind "google-calendars"
//     and "calendar-adding", so not found while either is off)
//     setAddSignedUpEvents(db, actor, { on: boolean, calendarId?: string })
//       turning it on for a calendar picks where copies go; changing nothing else
//     addSignedUpEvents(db, actor, {}) -> data { added: number }: queues each event of the
//       catch-up offer once
//   server/calendars.ts   queueEventSync(tx, eventId) also queues bringing every copy in line
//                      (updated, or deleted once the event is gone); signing up and
//                      cancelling a sign-up queue the member's copy, in the action's transaction
//   server/add-to-calendar.ts   for members who haven't connected
//     eventIcs(db, eventId) -> { filename, text }   a one-event iCalendar file
//     googleTemplateUrl(db, eventId) -> string      Google's new-event page, filled in
//
// What Google gets (checked on the fake):
//   - every call is made as the "calendar" account
//   - a calendar: created with its name, then an ACL rule { role: "reader",
//     scope: { type: "default" } }; never a color of any kind
//   - an event: Google event id = HQ's event id without its hyphens (base32hex);
//     summary = title; start and end = { dateTime: RFC 3339 with an offset }
//     (or { date } for an all-day event); guestsCanInviteOthers: false
//   - a cancelled event is deleted, or status "cancelled"
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowMoving,
  createFakeCalendarApi,
  type FakeCalendarApi,
} from "./fake-google-calendar-api.ts";
import { createFakeQstash } from "./fake-qstash.ts";
import {
  closeWorlds,
  googleWorld,
  saveSwitches,
} from "./google-world-helpers.ts";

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
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const CALENDAR_REFRESH = "calendar-refresh-token";
const hyphenless = (id: string) => id.replaceAll("-", "");
const BETTER_AUTH_SECRET = "test-secret-for-copies-0123456789abcdef0123456789";
const READ_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const ADDING = "https://www.googleapis.com/auth/calendar.events.owned";

async function world({ switchOn = true, adding = true } = {}) {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    GOOGLE_MEMBERS_CLIENT_ID: "members-client-id",
    GOOGLE_MEMBERS_CLIENT_SECRET: "members-client-secret",
    BETTER_AUTH_SECRET: BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: "https://hq.example.test",
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api: FakeCalendarApi = createFakeCalendarApi();
  allowMoving(api);
  vi.stubGlobal("fetch", api.fetch);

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
    for (const permission of permissions)
      await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  // The calendar actions sit behind the month calendar switch, which stays on.
  for (const name of ["requirements", "events", "month-calendar"])
    await insert(s.featureSwitches, { name, state: "everyone" });
  await insert(s.featureSwitches, {
    name: "google-calendars",
    state: switchOn ? "everyone" : "off",
  });
  await insert(s.featureSwitches, {
    name: "calendar-adding",
    state: adding ? "everyone" : "off",
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const tokens = await load("@root/server/google/tokens.ts");
  const connect = () =>
    tokens.saveGoogleConnection(
      db,
      {
        account: "calendar",
        email: "calendar@example.test",
        refreshToken: CALENDAR_REFRESH,
        scopes: ["https://www.googleapis.com/auth/calendar"],
      },
      env,
    );
  await connect();

  const reqActions = await load("@root/server/actions/requirements.ts");
  const calActions = await load("@root/server/actions/calendars.ts");
  const evActions = await load("@root/server/actions/events.ts");
  const { getEvent } = await load("@root/server/events.ts");
  const { listCalendars } = await load("@root/server/calendars.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");

  const setter = await grantedOnly("set-requirements");
  const requirement = async (name: string, extra = {}) =>
    (
      await reqActions.createRequirement(
        db,
        { memberId: setter.id },
        { name, kind: "hours", ...extra },
      )
    ).data.id as string;
  const manager = await grantedOnly("manage-calendars");
  const calendar = async (name: string, extra = {}) => {
    const r = await calActions.createCalendar(
      db,
      { memberId: manager.id },
      { name, ...extra },
    );
    return r.data?.id as string;
  };
  const creator = await grantedOnly("edit-all-calendars");
  const actor = { memberId: creator.id };
  const eventInput = (requirementId: string, over = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId, credit: "2h" }],
    ...over,
  });
  const createEvent = async (requirementId: string, over = {}) =>
    (await evActions.createEvent(db, actor, eventInput(requirementId, over)))
      .data.id as string;

  /** What QStash's delivery does: carry out every pending outbox row. */
  const deliver = async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    return outbox.processOutbox(db, handlers);
  };
  const sweep = async () => {
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    for (const task of dailyTasks)
      await task({ db, qstash: createFakeQstash() }).catch(() => {});
  };
  /** What cancelling an event does: remove it, then ask for Google's copy to follow. */
  const cancel = async (id: string) => {
    const { queueEventSync } = await load("@root/server/calendars.ts");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.transaction(async (tx: any) => {
      await tx.delete(s.events).where(eq(s.events.id, id));
      await queueEventSync(tx, id);
    });
  };
  // A member with a Google Calendar connected through Better Auth: tokens encrypted
  // as it does, their own calendars on the fake (their main one is "Personal").
  let people = 0;
  const memberCopies = async () => load("@root/server/google/member-copies.ts");
  const connectedMember = async ({
    scopes = [...READ_SCOPES, ADDING],
    connected = true,
  }: { scopes?: string[]; connected?: boolean } = {}) => {
    const { symmetricEncrypt } = await import("better-auth/crypto");
    const n = ++people;
    const userId = `member-user-${n}`;
    await insert(s.accounts, {
      id: userId,
      name: `Casey ${n}`,
      email: `casey${n}@example.test`,
    });
    const m = await insert(s.members, {
      firstName: "Casey",
      lastName: `Member${n}`,
      email: `casey${n}@example.test`,
      accountId: userId,
    });
    const refresh = `member-refresh-${n}`;
    const address = `casey${n}@example.com`;
    const personal = address;
    const classes = `classes${n}@group.calendar.google.com`;
    api.memberCalendars(refresh, [
      { id: personal, name: "Personal" },
      { id: classes, name: "CS classes" },
    ]);
    const connect = async () =>
      insert(s.signInMethods, {
        id: `account-${userId}`,
        accountId: address,
        providerId: "google-calendar",
        userId,
        accessToken: await symmetricEncrypt({
          key: BETTER_AUTH_SECRET,
          data: "stale",
        }),
        refreshToken: await symmetricEncrypt({
          key: BETTER_AUTH_SECRET,
          data: refresh,
        }),
        accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
        scope: scopes.join(","),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    if (connected) await connect();
    const as = { memberId: m.id };
    return {
      id: m.id,
      connect,
      refresh,
      personal,
      classes,
      /** Their calendar's events in Google, by Google event id. */
      copies: (calendarId = personal) =>
        Object.fromEntries(
          api.calendars().find((c) => c.id === calendarId)?.events ?? [],
        ) as Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
      /** Every call made with their access token. */
      calls: () =>
        api.calls.filter((c) => c.authorization === `Bearer access-${refresh}`),
      signUp: (eventId: string) =>
        evActions.signUpForEvent(db, as, { id: eventId }),
      cancelSignUp: (eventId: string) =>
        evActions.cancelEventSignUp(db, as, { id: eventId }),
      settings: async () => (await memberCopies()).addingSettings(db, m.id),
      offer: async () => (await memberCopies()).catchUpOffer(db, m.id),
      inGoogle: async (eventId: string) =>
        (await memberCopies()).eventInGoogleCalendar(db, m.id, eventId),
      setAdding: async (input: Record<string, unknown>) =>
        (
          await load("@root/server/actions/google-calendar.ts")
        ).setAddSignedUpEvents(db, as, input),
      addAll: async () =>
        (
          await load("@root/server/actions/google-calendar.ts")
        ).addSignedUpEvents(db, as, {}),
    };
  };
  const calendars = async () => listCalendars(db) as Promise<any[]>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const calendarNamed = async (name: string) =>
    (await calendars()).find((c) => c.name === name);
  const outboxRows = async () =>
    (await db.select().from(s.outbox)) as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any

  const markLaterTermCurrent = async () => {
    await db.update(s.terms).set({ isCurrent: false });
    await insert(s.terms, {
      name: "Summer 2027",
      startsOn: "2027-06-01",
      endsOn: "2027-08-14",
      isCurrent: true,
    });
  };

  return {
    markLaterTermCurrent,
    ...t,
    s,
    api,
    env,
    tokens,
    connect,
    reqActions,
    calActions,
    evActions,
    requirement,
    manager,
    grantedOnly,
    calendar,
    creator,
    actor,
    setter,
    createEvent,
    eventInput,
    deliver,
    cancel,
    sweep,
    calendars,
    calendarNamed,
    outboxRows,
    connectedMember,
    memberCopies,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get: async (id: string) => (await getEvent(db, id)) as any,
  };
}

describe("Requirement calendars", () => {
  it("Confirm creating a requirement makes, once the outbox delivers, a public Google calendar named after it that the calendar account owns", async () => {
    const w = await world();
    await w.requirement("Service");
    expect(w.api.calendars()).toHaveLength(0); // it waits for the outbox

    await w.deliver();

    const google = w.api.calendar("Service");
    expect(w.api.calendars()).toHaveLength(1);
    expect(google.acl).toEqual([
      expect.objectContaining({ role: "reader", scope: { type: "default" } }),
    ]);
    const made = await w.calendarNamed("Service");
    expect(made.googleId).toBe(google.id);
    // Every call to Google was made as the calendar account.
    const own = w.api.calls.filter((c) => c.path !== "/token");
    expect(own.length).toBeGreaterThan(0);
    for (const c of own)
      expect(c.authorization).toBe(`Bearer access-${CALENDAR_REFRESH}`);
  });

  it("Confirm deleting a requirement says who will lose its calendar and then deletes the Google calendar through the outbox", async () => {
    const w = await world();
    const id = await w.requirement("Service");
    await w.deliver();
    expect(w.api.calendar("Service")).toBeDefined();

    const said = await w.reqActions.describeRequirementDelete(
      w.db,
      { memberId: w.setter.id },
      { id },
    );
    expect(said.data.calendar).toEqual({
      name: "Service",
      whoLosesIt: "everyone",
    });

    const r = await w.reqActions.deleteRequirement(
      w.db,
      { memberId: w.setter.id },
      { id },
    );
    expect(r.ok).toBe(true);
    expect(w.api.calendar("Service")).toBeDefined(); // not before the outbox delivers
    await w.deliver();
    expect(w.api.calendar("Service")).toBeUndefined();
  });
});

describe("Other calendars", () => {
  it("Confirm someone with Manage calendars makes a calendar that isn't a requirement's and the calendar account then owns a public Google calendar with that name, while someone without it is refused", async () => {
    const w = await world();
    const made = await w.calActions.createCalendar(
      w.db,
      { memberId: w.manager.id },
      { name: "Meetings" },
    );
    expect(made.ok).toBe(true);
    await w.deliver();

    const google = w.api.calendar("Meetings");
    expect(google.acl).toEqual([
      expect.objectContaining({ role: "reader", scope: { type: "default" } }),
    ]);
    const row = await w.calendarNamed("Meetings");
    expect(row).toMatchObject({
      id: made.data.id,
      requirementId: null,
      googleId: google.id,
    });
    for (const c of w.api.calls.filter((c) => c.path !== "/token"))
      expect(c.authorization).toBe(`Bearer access-${CALENDAR_REFRESH}`);

    const outsider = await w.grantedOnly("edit-all-calendars");
    const refused = await w.calActions.createCalendar(
      w.db,
      { memberId: outsider.id },
      { name: "Secret" },
    );
    expect(refused).toEqual({ ok: false, error: "forbidden" });
  });

  it("Confirm the executive board has Manage calendars by default", async () => {
    const { defaultPermissions } = await load(
      "@root/server/permissions/list.ts",
    );
    expect(defaultPermissions("executive-board")).toContain("manage-calendars");
  });

  it("Confirm the Google calendars feature switch is on the list of feature switches", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(FEATURES.map((f: { name: string }) => f.name)).toContain(
      "google-calendars",
    );
  });
});

describe("Calendar colors", () => {
  it("Confirm a new calendar or requirement takes the first of blue, green, purple, orange, pink, yellow, red and gray that nothing else uses", async () => {
    const w = await world();
    await w.requirement("Service"); // blue
    await w.requirement("Meetings"); // green
    await w.calendar("Exec"); // purple
    await w.calendar("Socials"); // orange
    const fundraising = await w.requirement("Fundraising"); // pink
    const [row] = await w.db
      .select()
      .from(w.s.requirements)
      .where(eq(w.s.requirements.id, fundraising));
    expect(row.color).toBe("pink");
    expect((await w.calendarNamed("Exec")).color).toBe("purple");
    expect((await w.calendarNamed("Socials")).color).toBe("orange");
    expect((await w.calendarNamed("Service")).color).toBe("blue");
  });

  it("Confirm a requirement's calendar always has the requirement's color, including after the requirement changes color, and the color is never sent to Google", async () => {
    const w = await world();
    const id = await w.requirement("Philanthropy", { color: "red" });
    expect((await w.calendarNamed("Philanthropy")).color).toBe("red");

    await w.reqActions.updateRequirement(
      w.db,
      { memberId: w.setter.id },
      { id, name: "Philanthropy", kind: "hours", color: "pink" },
    );
    expect((await w.calendarNamed("Philanthropy")).color).toBe("pink");

    await w.calendar("Meetings", { color: "gray" });
    await w.deliver();
    expect(w.api.calendar("Philanthropy")).toBeDefined();
    expect(w.api.calendar("Meetings")).toBeDefined();
    for (const c of w.api.calls)
      expect(c.raw.toLowerCase()).not.toMatch(/color|pink|gray|red/);
  });
});

describe("Events in Google", () => {
  it("Confirm creating, changing and cancelling an event in HQ makes Google's copy match, under a Google id made from HQ's id", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.createEvent(service);
    await w.deliver();

    const googleId = hyphenless(id);
    expect(googleId).toMatch(/^[a-v0-9]{5,1024}$/);
    const found = w.api.find(googleId);
    expect(found?.calendar).toBe("Service");
    expect(found?.event).toMatchObject({ summary: "Beach cleanup" });
    expect(new Date(found!.event.start.dateTime).getTime()).toBe(
      (await w.get(id)).starts.getTime(),
    );
    expect(new Date(found!.event.end.dateTime).getTime()).toBe(
      (await w.get(id)).ends.getTime(),
    );

    await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput(service, { title: "Beach cleanup, moved" }),
      id,
    });
    await w.deliver();
    expect(w.api.find(googleId)?.event.summary).toBe("Beach cleanup, moved");

    await w.cancel(id);
    await w.deliver();
    const after = w.api.find(googleId);
    expect(after === null || after.event.status === "cancelled").toBe(true);
  });

  it("Confirm delivering an event's change again never makes a second copy in Google", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.createEvent(service);
    await w.deliver();

    // The delivery is repeated, as when its reply was lost: every row after
    // the one that made the calendar goes out again.
    const rows = (await w.outboxRows()).sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows.slice(1))
      await w.db
        .update(w.s.outbox)
        .set({ doneAt: null, doneSteps: [], claimedUntil: null })
        .where(eq(w.s.outbox.id, row.id));
    await w.deliver();

    expect(Object.keys(w.api.eventsIn("Service"))).toEqual([hyphenless(id)]);
    expect(w.api.calendars()).toHaveLength(1);
  });

  it("Confirm every Google event HQ creates has guests can invite others turned off", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    await w.createEvent(service);
    await w.createEvent(service, {
      title: "All day",
      allDay: true,
      starts: "2027-03-05T00:00",
      ends: "2027-03-05T00:00",
    });
    await w.deliver();

    const events = Object.values(w.api.eventsIn("Service"));
    expect(events).toHaveLength(2);
    for (const e of events) expect(e.guestsCanInviteOthers).toBe(false);
  });
});

describe("Moving an event to another calendar", () => {
  it("Confirm picking another calendar for an event moves it in HQ and in Google", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const meetings = await w.calendar("Meetings");
    const id = await w.createEvent(service);
    await w.deliver();
    expect(w.api.find(hyphenless(id))?.calendar).toBe("Service");
    const home = (await w.get(id)).calendarId;
    expect(home).toBe((await w.calendarNamed("Service")).id);

    await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput(service),
      id,
      calendarId: meetings,
    });
    expect((await w.get(id)).calendarId).toBe(meetings);
    await w.deliver();

    expect(w.api.find(hyphenless(id))?.calendar).toBe("Meetings");
    expect(Object.keys(w.api.eventsIn("Service"))).toHaveLength(0);
  });
});

describe("Deleting a calendar", () => {
  it("Confirm deleting a calendar says which events are on it, then moves them back to their main requirement's calendar", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const meetings = await w.calendar("Meetings");
    const onIt = await w.createEvent(service, { calendarId: meetings });
    await w.createEvent(service, { title: "Stays on Service" });
    await w.deliver();
    expect(w.api.find(hyphenless(onIt))?.calendar).toBe("Meetings");

    const said = await w.calActions.describeCalendarDelete(
      w.db,
      { memberId: w.manager.id },
      { id: meetings },
    );
    expect(said.data).toMatchObject({ name: "Meetings", eventCount: 1 });
    expect(said.data.events).toEqual([
      expect.objectContaining({ id: onIt, title: "Beach cleanup" }),
    ]);

    const r = await w.calActions.deleteCalendar(
      w.db,
      { memberId: w.manager.id },
      { id: meetings },
    );
    expect(r.ok).toBe(true);
    expect((await w.get(onIt)).calendarId).toBe(
      (await w.calendarNamed("Service")).id,
    );
    expect(await w.calendarNamed("Meetings")).toBeUndefined();

    await w.deliver();
    expect(w.api.find(hyphenless(onIt))?.calendar).toBe("Service");
    expect(w.api.calendar("Meetings")).toBeUndefined();
  });
});

describe("The daily sweep", () => {
  it("Confirm the sweep puts Google back in line when its copy of an event was edited or deleted in Google", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const edited = await w.createEvent(service);
    const deleted = await w.createEvent(service, { title: "Bake sale" });
    await w.deliver();

    w.api.edit(hyphenless(edited), {
      summary: "Changed in Google",
      start: { dateTime: "2030-01-01T10:00:00-05:00" },
      end: { dateTime: "2030-01-01T11:00:00-05:00" },
      guestsCanInviteOthers: true,
    });
    w.api.remove(hyphenless(deleted));

    await w.sweep();

    const fixed = w.api.find(hyphenless(edited))!.event;
    expect(fixed.summary).toBe("Beach cleanup");
    expect(new Date(fixed.start.dateTime).getTime()).toBe(
      (await w.get(edited)).starts.getTime(),
    );
    expect(fixed.guestsCanInviteOthers).toBe(false);
    expect(w.api.find(hyphenless(deleted))?.event.summary).toBe("Bake sale");
  });
});

describe("A broken calendar connection", () => {
  it("Confirm changes wait in the outbox while the calendar account's connection is broken and go out in order after it's reconnected", async () => {
    const w = await world();
    const { stored } = await (
      await load("@root/server/google/tokens.ts")
    ).readRefreshToken(w.db, "calendar", w.env);
    await w.tokens.markGoogleConnectionBroken(w.db, "calendar", stored);

    const service = await w.requirement("Service");
    const id = await w.createEvent(service);
    await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput(service, { title: "Beach cleanup, renamed" }),
      id,
    });
    await w.deliver();

    expect(w.api.changes()).toHaveLength(0);
    const waiting = await w.outboxRows();
    expect(waiting.length).toBeGreaterThanOrEqual(3);
    for (const row of waiting) {
      expect(row.doneAt).toBeNull();
      expect(row.attempts).toBe(0);
    }

    await w.connect();
    await w.deliver();

    // The calendar was made before the event went into it, and the event ends
    // as the last change left it.
    const changes = w.api.changes();
    const madeCalendar = changes.findIndex(
      (c) => c.method === "POST" && c.path === "/calendars",
    );
    const addedEvent = changes.findIndex((c) => c.path.endsWith("/events"));
    expect(madeCalendar).toBeGreaterThanOrEqual(0);
    expect(addedEvent).toBeGreaterThan(madeCalendar);
    expect(w.api.find(hyphenless(id))?.event.summary).toBe(
      "Beach cleanup, renamed",
    );
    for (const row of await w.outboxRows()) expect(row.doneAt).not.toBeNull();
  });
});

describe("The google-calendars feature switch", () => {
  it("Confirm nothing is queued for Google while the switch is off, however requirements and events are created or changed", async () => {
    const w = await world({ switchOn: false });
    const service = await w.requirement("Service");
    const id = await w.createEvent(service);
    await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput(service, { title: "Renamed" }),
      id,
    });
    await w.reqActions.updateRequirement(
      w.db,
      { memberId: w.setter.id },
      { id: service, name: "Service hours", kind: "hours" },
    );
    await w.cancel(id);

    expect(await w.outboxRows()).toHaveLength(0);
    await w.deliver();
    expect(w.api.calls).toHaveLength(0);
  });
});

describe("Members' own copies of the events they sign up for", () => {
  const BASE32HEX = /^[a-v0-9]{5,1024}$/;
  const linkTo = (eventId: string) =>
    `https://hq.example.test/events/${eventId}`;

  async function signedUp(extra = {}) {
    const w = await world();
    const service = await w.requirement("Service");
    const member = await w.connectedMember();
    const id = await w.createEvent(service, {
      locations: [{ text: "Mission Beach" }],
      ...extra,
    });
    return { w, service, member, id };
  }

  it("Confirm a connected member with adding on who signs up gets, once the outbox delivers, one copy in their main Google calendar under an id made from the event's id and theirs", async () => {
    const { w, member, id } = await signedUp();
    const other = await w.connectedMember();
    expect(await member.settings()).toMatchObject({
      on: true,
      calendarId: null,
    });

    expect((await member.signUp(id)).ok).toBe(true);
    expect(member.copies()).toEqual({}); // it waits for the outbox
    await w.deliver();

    const { memberEventId } = await w.memberCopies();
    const key = memberEventId(id, member.id);
    expect(key).toMatch(BASE32HEX);
    expect(memberEventId(id, member.id)).toBe(key);
    expect(memberEventId(id, other.id)).not.toBe(key);
    expect(Object.keys(member.copies())).toEqual([key]);
    expect(member.copies(member.classes)).toEqual({});
    // Made as the member, never as the calendar account.
    for (const c of member.calls().filter((c) => c.method !== "GET"))
      expect(c.authorization).toBe(`Bearer access-${member.refresh}`);
    expect(w.api.find(key)?.calendar).toBe("Personal");
    // The chapter's own copy is still there, and it is a different event.
    expect(w.api.find(hyphenless(id))?.calendar).toBe("Service");
    expect(key).not.toBe(hyphenless(id));
  });

  it("Confirm a retry never adds a second copy, even when Google already has the one a lost delivery added", async () => {
    const { w, member, id } = await signedUp();
    const { memberEventId } = await w.memberCopies();
    const key = memberEventId(id, member.id);
    // An earlier delivery added it, then died before the outbox row was marked done.
    w.api.put(member.personal, {
      id: key,
      summary: "Beach cleanup",
      start: { dateTime: "2027-03-02T14:00:00-08:00" },
      end: { dateTime: "2027-03-02T16:00:00-08:00" },
    });

    await member.signUp(id);
    await member.signUp(id); // signing up again changes nothing
    await w.deliver();
    await w.deliver();

    expect(Object.keys(member.copies())).toEqual([key]);
    for (const row of await w.outboxRows()) expect(row.doneAt).not.toBeNull();
  });

  it("Confirm the member can pick which of their calendars gets the copies, and the next sign-ups go there", async () => {
    const { w, member, id } = await signedUp();
    const set = await member.setAdding({
      on: true,
      calendarId: member.classes,
    });
    expect(set.ok).toBe(true);
    expect(await member.settings()).toMatchObject({
      on: true,
      calendarId: member.classes,
    });

    await member.signUp(id);
    await w.deliver();

    expect(Object.keys(member.copies(member.classes))).toHaveLength(1);
    expect(member.copies()).toEqual({});
  });

  it("Confirm the copy has the event's title, time and place, no guests, and a description that says to cancel in HQ with a link to the event", async () => {
    const { w, member, id } = await signedUp();
    await member.signUp(id);
    await w.deliver();

    const { memberEventId } = await w.memberCopies();
    const copy = member.copies()[memberEventId(id, member.id)];
    const chapter = w.api.find(hyphenless(id))!.event;
    expect(copy.summary).toBe("Beach cleanup");
    expect(copy.start).toEqual(chapter.start);
    expect(copy.end).toEqual(chapter.end);
    expect(copy.location).toContain("Mission Beach");
    expect(copy.attendees ?? []).toEqual([]);
    expect(copy.description).toMatch(/cancel/i);
    expect(copy.description).toContain(linkTo(id));
  });

  it("Confirm changing the event updates every signed-up member's copy, deleting it deletes them, and a member who cancels loses only their own", async () => {
    const { w, member, id, service } = await signedUp();
    const other = await w.connectedMember();
    await member.signUp(id);
    await other.signUp(id);
    await w.deliver();
    const { memberEventId } = await w.memberCopies();
    const mine = memberEventId(id, member.id);
    const theirs = memberEventId(id, other.id);
    expect(Object.keys(member.copies())).toEqual([mine]);
    expect(Object.keys(other.copies())).toEqual([theirs]);

    await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput(service, {
        title: "Beach cleanup, moved",
        starts: "2027-03-03T10:00",
        ends: "2027-03-03T12:00",
      }),
      id,
    });
    await w.deliver();
    for (const [m, key] of [
      [member, mine],
      [other, theirs],
    ] as const) {
      expect(m.copies()[key].summary).toBe("Beach cleanup, moved");
      expect(m.copies()[key].start.dateTime).toContain("2027-03-03T10:00");
    }

    await other.cancelSignUp(id);
    await w.deliver();
    expect(other.copies()).toEqual({});
    expect(Object.keys(member.copies())).toEqual([mine]);

    await w.cancel(id);
    await w.deliver();
    expect(member.copies()).toEqual({});
  });

  it("Confirm signing up again after cancelling puts the copy back", async () => {
    const { w, member, id } = await signedUp();
    await member.signUp(id);
    await w.deliver();
    await member.cancelSignUp(id);
    await w.deliver();
    expect(member.copies()).toEqual({});

    await member.signUp(id);
    await w.deliver();
    expect(Object.keys(member.copies())).toHaveLength(1);
  });

  it("Confirm a member who signed up before connecting is offered this term's events that aren't in their calendar, 'Add 3 events' adds each once, and the offer then goes", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const member = await w.connectedMember({ connected: false });
    const ids: string[] = [];
    for (const day of ["02", "03", "04"])
      ids.push(
        await w.createEvent(service, {
          title: `Cleanup ${day}`,
          starts: `2027-03-${day}T14:00`,
          ends: `2027-03-${day}T16:00`,
        }),
      );
    const outside = await w.createEvent(service, {
      title: "After the term",
      starts: "2027-08-02T14:00",
      ends: "2027-08-02T16:00",
    });
    const cancelled = await w.createEvent(service, {
      title: "Changed my mind",
    });
    for (const id of [...ids, outside, cancelled]) await member.signUp(id);
    await member.cancelSignUp(cancelled);
    await w.deliver();
    expect(member.calls()).toHaveLength(0); // not connected: nothing added

    await member.connect();
    expect(await member.offer()).toEqual({
      count: 3,
      calendarName: "Personal",
    });
    const added = await member.addAll();
    expect(added).toMatchObject({ ok: true, data: { added: 3 } });
    await member.addAll(); // a double press adds nothing more
    await w.deliver();

    const { memberEventId } = await w.memberCopies();
    expect(Object.keys(member.copies()).sort()).toEqual(
      ids.map((id) => memberEventId(id, member.id)).sort(),
    );
    expect(await member.offer()).toBeNull();
  });

  it("Confirm the offer goes by the term today is in while a later term is marked current: that term's signed-up event is offered and the marked term's isn't", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const member = await w.connectedMember({ connected: false });
    const today = await w.createEvent(service, { title: "This term" });
    const later = await w.createEvent(service, {
      title: "Next term",
      starts: "2027-07-02T14:00",
      ends: "2027-07-02T16:00",
    });
    for (const id of [today, later]) await member.signUp(id);
    await w.deliver();
    await w.markLaterTermCurrent();

    await member.connect();
    expect(await member.offer()).toEqual({
      count: 1,
      calendarName: "Personal",
    });
    expect(await member.addAll()).toMatchObject({
      ok: true,
      data: { added: 1 },
    });
    await w.deliver();
    const { memberEventId } = await w.memberCopies();
    expect(Object.keys(member.copies())).toEqual([
      memberEventId(today, member.id),
    ]);
  });

  it("Confirm turning adding off stops copies, signing up while it's off adds nothing, and turning it back on offers those events", async () => {
    const { w, member, id, service } = await signedUp();
    const second = await w.createEvent(service, { title: "Second" });
    await member.signUp(id);
    await w.deliver();
    expect(Object.keys(member.copies())).toHaveLength(1);

    await member.setAdding({ on: false });
    expect(await member.settings()).toMatchObject({ on: false });
    await member.signUp(second);
    await w.deliver();
    expect(Object.keys(member.copies())).toHaveLength(1);

    await member.setAdding({ on: true });
    expect(await member.offer()).toEqual({
      count: 1,
      calendarName: "Personal",
    });
    await member.addAll();
    await w.deliver();
    expect(Object.keys(member.copies())).toHaveLength(2);
  });

  it("Confirm events already in the member's Google Calendar, added by them in any of the three ways, aren't offered or added again", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const member = await w.connectedMember({ connected: false });
    const byLink = await w.createEvent(service, { title: "By link" });
    const byUid = await w.createEvent(service, { title: "By public copy" });
    const byHq = await w.createEvent(service, { title: "Added by HQ" });
    const missing = await w.createEvent(service, { title: "Not there" });
    for (const id of [byLink, byUid, byHq, missing]) await member.signUp(id);
    await w.deliver(); // makes the chapter's own copies
    const { memberEventId } = await w.memberCopies();
    const when = {
      start: { dateTime: "2027-03-02T14:00:00-08:00" },
      end: { dateTime: "2027-03-02T16:00:00-08:00" },
    };
    // Added through Google's link: HQ's link is in the description.
    w.api.put(member.personal, {
      id: "linkcopy1",
      summary: "By link",
      description: `Cancel in HQ: ${linkTo(byLink)}`,
      ...when,
    });
    // Saved from the public calendar or the file: the chapter event's iCalendar UID.
    w.api.put(member.classes, {
      id: "uidcopy1",
      summary: "By public copy",
      iCalUID: `${hyphenless(byUid)}@google.com`,
      ...when,
    });
    // One HQ added earlier, under its own id.
    w.api.put(member.personal, {
      id: memberEventId(byHq, member.id),
      summary: "Added by HQ",
      ...when,
    });
    await member.connect();

    expect(await member.inGoogle(byLink)).toEqual({ calendarName: "Personal" });
    expect(await member.inGoogle(byUid)).toEqual({
      calendarName: "CS classes",
    });
    expect(await member.inGoogle(byHq)).toEqual({ calendarName: "Personal" });
    expect(await member.inGoogle(missing)).toBeNull();
    expect(await member.offer()).toEqual({
      count: 1,
      calendarName: "Personal",
    });
    await member.addAll();
    await w.deliver();
    expect(Object.keys(member.copies(member.personal)).sort()).toEqual(
      [
        "linkcopy1",
        memberEventId(byHq, member.id),
        memberEventId(missing, member.id),
      ].sort(),
    );
    expect(Object.keys(member.copies(member.classes))).toEqual(["uidcopy1"]);
  });

  it("Confirm a copy HQ added is reported as in the member's Google Calendar once it's there", async () => {
    const { w, member, id } = await signedUp();
    await member.signUp(id);
    expect(await member.inGoogle(id)).toBeNull();
    await w.deliver();
    expect(await member.inGoogle(id)).toEqual({ calendarName: "Personal" });
  });

  it("Confirm that once a member's access has ended HQ stops trying their copies, says so in their settings, and their sign-ups and everyone else's copies are unaffected", async () => {
    const { w, member, id, service } = await signedUp();
    const other = await w.connectedMember();
    await member.signUp(id);
    await other.signUp(id);
    await w.deliver();
    expect(await member.settings()).toMatchObject({ stopped: false });

    w.api.revoke(member.refresh);
    const change = (title: string) =>
      w.evActions.updateEvent(w.db, w.actor, {
        ...w.eventInput(service, { title }),
        id,
      });
    await change("Renamed once");
    await w.deliver();
    expect(await member.settings()).toMatchObject({ stopped: true });
    for (const row of await w.outboxRows()) expect(row.doneAt).not.toBeNull();

    const before = w.api.calls.length;
    await change("Renamed twice");
    await w.deliver();
    const after = w.api.calls.slice(before);
    // Nothing more is asked of Google for the member whose access ended.
    for (const c of after) {
      expect(c.authorization).not.toBe(`Bearer access-${member.refresh}`);
      expect(c.raw).not.toContain(member.refresh);
    }
    const { memberEventId } = await w.memberCopies();
    expect(other.copies()[memberEventId(id, other.id)].summary).toBe(
      "Renamed twice",
    );
    expect((await w.get(id)).signedUpIds).toContain(member.id);
  });

  it("Confirm a copy deleted or edited in Google changes nothing in HQ, whatever happens afterwards", async () => {
    const { w, member, id, service } = await signedUp();
    await member.signUp(id);
    await w.deliver();
    const { memberEventId } = await w.memberCopies();
    const key = memberEventId(id, member.id);
    w.api.remove(key);

    await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput(service, { title: "Renamed" }),
      id,
    });
    await w.deliver();
    await w.sweep();

    const event = await w.get(id);
    expect(event.signedUpIds).toContain(member.id);
    expect(event.title).toBe("Renamed");
    for (const row of await w.outboxRows())
      if (/^(google-|member-event)/.test(row.kind))
        expect(row.doneAt, row.kind).not.toBeNull();
  });

  it("Confirm nothing is added for a member while calendar-adding is off, however they sign up, and their settings have no adding box", async () => {
    const w = await world({ adding: false });
    const service = await w.requirement("Service");
    const member = await w.connectedMember();
    const id = await w.createEvent(service);

    expect((await member.signUp(id)).ok).toBe(true);
    await w.deliver();
    expect(member.copies()).toEqual({});
    expect(member.calls()).toHaveLength(0);
    expect(await member.settings()).toBeNull();
    expect(await member.offer()).toBeNull();
    expect(await member.setAdding({ on: true })).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await member.addAll()).toEqual({ ok: false, error: "not-found" });
    expect((await w.get(id)).signedUpIds).toContain(member.id);
  });

  it("Confirm a member who hasn't connected gets no invitation and nothing added, while the chapter's own event has no guests", async () => {
    const { w, id } = await signedUp();
    const stranger = await w.connectedMember({ connected: false });
    await stranger.signUp(id);
    await w.deliver();

    expect(stranger.calls()).toHaveLength(0);
    for (const c of w.api.calls.filter((c) => c.path !== "/token"))
      expect(c.authorization).toBe(`Bearer access-${CALENDAR_REFRESH}`);
    expect(w.api.find(hyphenless(id))?.event.attendees ?? []).toEqual([]);
  });

  it("Confirm a member connected with only the read-only permissions gets nothing added, and the outbox doesn't get stuck", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const member = await w.connectedMember({ scopes: READ_SCOPES });
    const id = await w.createEvent(service);
    await member.signUp(id);
    await w.deliver();
    expect(member.copies()).toEqual({});
    for (const row of await w.outboxRows()) expect(row.doneAt).not.toBeNull();
  });

  it("Confirm the adding permission is Google's owned-calendars events permission, and the switch exists", async () => {
    const { ADDING_SCOPE } = await load("@root/server/google/member-copies.ts");
    expect(ADDING_SCOPE).toBe(ADDING);
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(FEATURES.map((f: { name: string }) => f.name)).toContain(
      "calendar-adding",
    );
  });
});

describe("Add to calendar for members who haven't connected", () => {
  const BASE = "https://hq.example.test";
  async function chapterEvent() {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.createEvent(service, {
      locations: [{ text: "Mission Beach" }],
    });
    return { w, id };
  }
  const unfold = (text: string) => text.replace(/\r?\n[ \t]/g, "");

  it("Confirm the file has one event with the chapter event's iCalendar UID, its title, time and place, HQ's link in the description, and no guests", async () => {
    const { w, id } = await chapterEvent();
    const { eventIcs } = await load("@root/server/add-to-calendar.ts");
    const { filename, text } = await eventIcs(w.db, id);
    const ics = unfold(text);

    expect(filename).toMatch(/\.ics$/);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain(`UID:${hyphenless(id)}@google.com`);
    expect(ics).toContain("SUMMARY:Beach cleanup");
    expect(ics).toContain("DTSTART:20270302T140000Z");
    expect(ics).toContain("DTEND:20270302T160000Z");
    expect(ics).toMatch(/LOCATION:.*Mission Beach/);
    expect(ics).toContain(`${BASE}/events/${id}`);
    expect(ics).toMatch(/DESCRIPTION:.*[Cc]ancel/);
    expect(ics).not.toMatch(/ATTENDEE|ORGANIZER|METHOD:/);
    // The chapter's own Google event has that same id, so the UID matches the public copy.
    await w.deliver();
    expect(w.api.find(hyphenless(id))).not.toBeNull();
  });

  it("Confirm the Google link is Google's new-event page with the event's title, time, place and HQ's link filled in", async () => {
    const { w, id } = await chapterEvent();
    const { googleTemplateUrl } = await load("@root/server/add-to-calendar.ts");
    const url = new URL(await googleTemplateUrl(w.db, id));

    expect(url.origin + url.pathname).toBe(
      "https://calendar.google.com/calendar/render",
    );
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("text")).toBe("Beach cleanup");
    expect(url.searchParams.get("dates")).toBe(
      "20270302T140000Z/20270302T160000Z",
    );
    expect(url.searchParams.get("location")).toContain("Mission Beach");
    expect(url.searchParams.get("details")).toContain(`${BASE}/events/${id}`);
    expect(url.searchParams.get("details")).toMatch(/cancel/i);
  });
});

describe("Guest lists and members' copies of events in Google", () => {
  it("Confirm every event HQ writes to its Google calendars stops guests seeing each other", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const meetings = await w.calendar("Meetings");
    const id = await w.createEvent(service);
    await w.createEvent(service, {
      title: "All day",
      allDay: true,
      starts: "2027-03-05T00:00",
      ends: "2027-03-05T00:00",
    });
    await w.deliver();
    await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput(service, { title: "Renamed" }),
      id,
      calendarId: meetings,
    });
    await w.deliver();

    const writes = w.api
      .changes()
      .filter(
        (c) =>
          /\/events(\/[a-v0-9]+)?$/.test(c.path) &&
          ["POST", "PUT", "PATCH"].includes(c.method) &&
          c.body !== null,
      );
    expect(writes.length).toBeGreaterThanOrEqual(3);
    for (const write of writes)
      expect(write.body!.guestsCanSeeOtherGuests, write.method).toBe(false);
    for (const name of ["Service", "Meetings"])
      for (const event of Object.values(w.api.eventsIn(name)))
        expect(event.guestsCanSeeOtherGuests).toBe(false);
  });

  it("Confirm a signed-up member's own copy stays as it was when the event moves off a calendar only some people can see", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const member = await w.connectedMember();
    const limited = await w.calendar("Committee", {
      audience: {
        kind: "custom",
        accountTypeIds: [],
        groupIds: [],
        positionIds: [],
        memberIds: [member.id],
      },
    });
    const open = await w.calendar("Open");
    const id = await w.createEvent(service, { calendarId: limited });
    const deliverTwice = async () => {
      await w.deliver();
      await w.deliver();
    };
    await deliverTwice();
    expect((await member.signUp(id)).ok).toBe(true);
    await deliverTwice();
    const before = member.copies();
    expect(Object.keys(before)).toHaveLength(1);

    const r = await w.calActions.deleteCalendar(
      w.db,
      { memberId: w.manager.id },
      { id: limited, moveTo: open },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await deliverTwice();

    expect(member.copies()).toEqual(before);
    const chapter = w.api
      .calendars()
      .filter((c) => c.events.has(hyphenless(id)));
    expect(chapter).toHaveLength(1);
    expect(chapter[0]!.acl.map((rule) => rule.scope.type)).not.toContain(
      "default",
    );
  });
});

// ---- moving with only the permissions the app asks for ---------------------------

describe("Moving an event with only the permissions the app asks its calendar account for", () => {
  beforeEach(saveSwitches);
  afterEach(closeWorlds);

  const ADDRESS = "calendar@example.test";

  /**
   * An event with a guest, in Google on the Service calendar, then moved in HQ
   * to the Meetings one. Nothing of the move has been delivered.
   */
  async function movedInHq() {
    const w = await googleWorld();
    const { GOOGLE_ACCOUNTS } = await load("@root/server/google/connect.ts");
    const asked: string[] = GOOGLE_ACCOUNTS.calendar.scopes;
    const { saveGoogleConnection } = await load(
      "@root/server/google/tokens.ts",
    );
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "calendarEmail", value: ADDRESS });
    await saveGoogleConnection(w.db, {
      account: "calendar",
      email: ADDRESS,
      refreshToken: CALENDAR_REFRESH,
      scopes: asked,
    });
    await w.must(
      w.actions.createRequirement(w.db, w.admin.as, {
        name: "Meetings",
        kind: "hours",
      }),
    );
    await w.deliver();
    const meetings = (await w.db.select().from(w.s.calendars)).find(
      (c: { name: string }) => c.name === "Meetings",
    ).id as string;
    const id = await w.event();
    await w.addGuest(id);
    await w.deliver();
    expect(w.onChapter(id)?.calendar).toBe("Service");
    w.api.calls.length = 0;
    await w.must(
      w.actions.updateEvent(w.db, w.admin.as, {
        ...w.eventInput(),
        id,
        calendarId: meetings,
      }),
    );

    const pending = async () =>
      (await w.db.select().from(w.s.outbox)).filter(
        (r: { doneAt: Date | null }) => !r.doneAt,
      ) as { attempts: number }[];
    const calendarStatus = async () => {
      const { loadGoogleStatus } = await load("@root/server/google/status.ts");
      return (await loadGoogleStatus(w.db)).calendar;
    };
    const moves = () => w.api.calls.filter((c) => c.path.endsWith("/move"));
    return { ...w, id, asked, pending, calendarStatus, moves };
  }

  it("Confirm a move Google refuses for want of a permission leaves the event where it was, waiting, with the calendar account needing to be reconnected", async () => {
    const w = await movedInHq();

    await w.deliver();

    expect(w.moves().length).toBeGreaterThan(0);
    expect(w.onChapter(w.id)?.calendar).toBe("Service");
    expect(Object.keys(w.api.eventsIn("Meetings"))).toEqual([]);
    const rows = await w.pending();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.attempts).toBe(0);
    expect(await w.calendarStatus()).toMatchObject({
      missingAccess: true,
      waiting: rows.length,
    });
  });

  it("Confirm connecting the calendar account again with the wider permission lets the waiting move through", async () => {
    const w = await movedInHq();
    await w.deliver();
    expect((await w.calendarStatus()).missingAccess).toBe(true);

    const wider = [...w.asked, ADDING];
    w.api.grant(wider);
    const { connectGoogleAccount } = await load(
      "@root/server/actions/google-connection.ts",
    );
    await w.must(
      connectGoogleAccount(w.db, w.admin.as, {
        account: "calendar",
        email: ADDRESS,
        refreshToken: "calendar-refresh-token-2",
        scopes: wider,
      }),
    );
    await w.deliver();

    expect(w.onChapter(w.id)?.calendar).toBe("Meetings");
    expect(Object.keys(w.api.eventsIn("Service"))).toEqual([]);
    expect(await w.pending()).toEqual([]);
    expect(await w.calendarStatus()).toMatchObject({
      missingAccess: false,
      waiting: 0,
    });
  });

  it("Confirm moving an event asks Google to email no guest about the move", async () => {
    const w = await movedInHq();

    // Whether Google allows the move is the other tests' business.
    await w.deliver().catch(() => undefined);

    expect(w.moves().length).toBeGreaterThan(0);
    for (const move of w.moves()) expect(move.query.sendUpdates).toBe("none");
  });

  it("Confirm the daily check doesn't pile up more waiting work for an event whose move is waiting", async () => {
    const w = await movedInHq();
    await w.deliver();
    const waiting = (await w.pending()).length;
    expect(waiting).toBeGreaterThan(0);

    for (const day of ["2027-02-11", "2027-02-12"]) {
      w.clock.pinClock(new Date(`${day}T20:00:00Z`));
      await w.checkDaily();
      await w.deliver();
      expect((await w.pending()).length, day).toBe(waiting);
    }
    expect((await w.calendarStatus()).waiting).toBe(waiting);
    expect(w.onChapter(w.id)?.calendar).toBe("Service");
    expect(Object.keys(w.api.eventsIn("Meetings"))).toEqual([]);
  });
});
