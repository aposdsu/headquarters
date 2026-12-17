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
//   server/actions/calendars.ts   (permission "manage-calendars", feature "google-calendars")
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
  createFakeCalendarApi,
  type FakeCalendarApi,
} from "./fake-google-calendar-api.ts";
import { createFakeQstash } from "./fake-qstash.ts";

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

async function world({ switchOn = true } = {}) {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api: FakeCalendarApi = createFakeCalendarApi();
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
  for (const name of ["requirements", "events"])
    await insert(s.featureSwitches, { name, state: "everyone" });
  await insert(s.featureSwitches, {
    name: "google-calendars",
    state: switchOn ? "everyone" : "off",
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const tokens = await load("@root/server/google/tokens.ts");
  const connect = () =>
    tokens.saveGoogleConnection(
      db,
      {
        account: "calendar",
        email: "calendar@app.aposdsu.org",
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
  const creator = await grantedOnly("create-events");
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
  const calendars = async () => listCalendars(db) as Promise<any[]>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const calendarNamed = async (name: string) =>
    (await calendars()).find((c) => c.name === name);
  const outboxRows = async () =>
    (await db.select().from(s.outbox)) as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any

  return {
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

    const outsider = await w.grantedOnly("create-events");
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
