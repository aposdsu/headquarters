// Acceptance tests for a repeating event and the Google calendars together:
// every date of a series is an event of its own, so each one has to reach
// Google, and a change made for "this and later dates" has to reach exactly
// those dates. No screen, so these are Vitest + PGlite tests with the fake
// Google Calendar (fake-google-calendar-api.ts) stubbed over the global
// fetch, the same as google-calendars.test.ts. Nothing reaches the real Google.
//
// What they use (all of it exists):
//   server/actions/events.ts    createEvent with `repeat` and `calendarId`;
//                               updateEvent with `applyTo: "following"`
//   server/actions/calendars.ts createCalendar
//   server/calendars.ts         queueEventSync queues one "google-event" outbox
//                               row ({ eventId } in its payload) for an event
//   server/jobs/handlers.ts     `handlers`, which carry the rows out to Google
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowMoving,
  createFakeCalendarApi,
  type FakeCalendarApi,
} from "./fake-google-calendar-api.ts";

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
const hyphenless = (id: string) => id.replaceAll("-", "");
const STARTS = "2027-03-02T14:00";
const TUESDAYS = [
  "2027-03-02",
  "2027-03-09",
  "2027-03-16",
  "2027-03-23",
  "2027-03-30",
];
const FIVE_TUESDAYS = {
  every: 1,
  unit: "week",
  days: ["TU"],
  ends: { after: 5 },
};

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    BETTER_AUTH_SECRET: "test-secret-for-series-0123456789abcdef0123456789",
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
  const grantedOnly = async (...permissions: string[]) => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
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
  for (const name of ["requirements", "events", "google-calendars"])
    await insert(s.featureSwitches, { name, state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  await (
    await load("@root/server/google/tokens.ts")
  ).saveGoogleConnection(
    db,
    {
      account: "calendar",
      email: "calendar@example.test",
      refreshToken: "calendar-refresh-token",
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
  );

  const reqActions = await load("@root/server/actions/requirements.ts");
  const calActions = await load("@root/server/actions/calendars.ts");
  const evActions = await load("@root/server/actions/events.ts");
  const { getEvent } = await load("@root/server/events.ts");
  const { handlers } = await load("@root/server/jobs/handlers.ts");
  const { processOutbox } = await load("@root/server/jobs/outbox.ts");

  const setter = await grantedOnly("set-requirements");
  const service = (
    await reqActions.createRequirement(
      db,
      { memberId: setter.id },
      { name: "Service", kind: "hours" },
    )
  ).data.id as string;
  const manager = await grantedOnly("manage-calendars");
  const meetings = (
    await calActions.createCalendar(
      db,
      { memberId: manager.id },
      { name: "Meetings" },
    )
  ).data.id as string;
  const creator = await grantedOnly("edit-all-calendars");
  const actor = { memberId: creator.id };
  const eventInput = (over = {}) => ({
    title: "Beach cleanup",
    starts: STARTS,
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });

  /** What QStash's delivery does: carry out every pending outbox row. */
  const deliver = () => processOutbox(db, handlers);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const get = async (id: string) => (await getEvent(db, id)) as any;

  // The calendars exist in Google before any event goes into them.
  await deliver();
  expect(api.calendar("Service")).toBeDefined();
  expect(api.calendar("Meetings")).toBeDefined();

  /** Saves the series the form would: the first date and a repeat rule. */
  const saveSeries = async (over = {}) => {
    const r = await evActions.createEvent(
      db,
      actor,
      eventInput({ repeat: FIVE_TUESDAYS, ...over }),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { seriesId } = await get(r.data.id);
    const dates = (
      (await db
        .select()
        .from(s.events)
        .where(eq(s.events.seriesId, seriesId))) as {
        id: string;
        startsAt: Date;
      }[]
    )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => e.id);
    expect(dates).toHaveLength(5);
    return dates;
  };
  /** How many Google copy rows have been queued for each event so far. */
  const queuedFor = async (ids: string[]) => {
    const rows = (await db.select().from(s.outbox)) as {
      kind: string;
      payload: { eventId?: string };
    }[];
    return ids.map(
      (id) =>
        rows.filter(
          (r) => r.kind === "google-event" && r.payload.eventId === id,
        ).length,
    );
  };
  /** The events in a Google calendar, as the Google ids of these HQ events. */
  const inGoogle = (calendar: string, ids: string[]) =>
    ids.filter((id) => hyphenless(id) in api.eventsIn(calendar));

  return {
    db,
    api,
    evActions,
    service,
    meetings,
    actor,
    eventInput,
    deliver,
    get,
    saveSeries,
    queuedFor,
    inGoogle,
  };
}

describe("Repeating events and Google Calendar", () => {
  it("Confirm saving a repeating event with a Google calendar picked queues a calendar sync for every date of the series, and Google then has one event for each date on that calendar", async () => {
    const w = await world();
    const dates = await w.saveSeries({ calendarId: w.meetings });

    // Every date is queued, and nothing is in Google until the outbox delivers.
    expect((await w.queuedFor(dates)).every((count) => count >= 1)).toBe(true);
    expect(w.inGoogle("Meetings", dates)).toEqual([]);

    await w.deliver();

    // One event per date, each on the picked calendar and none on the main one.
    expect(w.inGoogle("Meetings", dates)).toEqual(dates);
    expect(Object.keys(w.api.eventsIn("Meetings"))).toHaveLength(dates.length);
    expect(Object.keys(w.api.eventsIn("Service"))).toHaveLength(0);
    for (const id of dates) {
      const copy = w.api.eventsIn("Meetings")[hyphenless(id)]!;
      expect(copy.summary).toBe("Beach cleanup");
      expect(new Date(copy.start.dateTime).getTime()).toBe(
        (await w.get(id)).starts.getTime(),
      );
    }
  });

  it("Confirm changing only the calendar for this and later dates moves exactly those dates to it in HQ and in Google, queues a sync for each of them, and leaves the earlier dates on their calendar with nothing queued", async () => {
    const w = await world();
    const dates = await w.saveSeries(); // all five on Service, the main calendar
    await w.deliver();
    expect(w.inGoogle("Service", dates)).toEqual(dates);
    const serviceId = (await w.get(dates[0]!)).calendarId;
    expect(serviceId).toBeTruthy();
    const queuedBefore = await w.queuedFor(dates);

    // The third date is edited, with nothing changed but its calendar.
    const edited = 2;
    const r = await w.evActions.updateEvent(w.db, w.actor, {
      ...w.eventInput({
        starts: `${TUESDAYS[edited]}T14:00`,
        ends: `${TUESDAYS[edited]}T16:00`,
      }),
      id: dates[edited],
      applyTo: "following",
      calendarId: w.meetings,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const calendarsInHq = await Promise.all(
      dates.map(async (id) => (await w.get(id)).calendarId),
    );
    expect(calendarsInHq).toEqual([
      serviceId,
      serviceId,
      w.meetings,
      w.meetings,
      w.meetings,
    ]);
    // A sync is queued for the edited date and every later one, and for none before.
    const queuedAfter = await w.queuedFor(dates);
    expect(queuedAfter.slice(0, edited)).toEqual(queuedBefore.slice(0, edited));
    for (let i = edited; i < dates.length; i++)
      expect(queuedAfter[i]).toBeGreaterThan(queuedBefore[i]!);

    await w.deliver();

    expect(w.inGoogle("Service", dates)).toEqual(dates.slice(0, edited));
    expect(w.inGoogle("Meetings", dates)).toEqual(dates.slice(edited));
    expect(Object.keys(w.api.eventsIn("Service"))).toHaveLength(edited);
    expect(Object.keys(w.api.eventsIn("Meetings"))).toHaveLength(
      dates.length - edited,
    );
  });
});
