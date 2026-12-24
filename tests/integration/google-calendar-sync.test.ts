import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEvent, updateEvent } from "@/server/actions/events.ts";
import { createCalendar } from "@/server/actions/calendars.ts";
import {
  createRequirement,
  deleteRequirement,
  updateRequirement,
} from "@/server/actions/requirements.ts";
import {
  appName,
  CHAPTER_SETTING_DEFAULTS,
} from "@/server/chapter-settings.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { eventPublicLink } from "@/server/calendar-sharing.ts";
import {
  admins,
  calendars,
  eventCredits,
  events,
  featureSwitches,
  googleEventCopies,
  members,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  checkGoogleCalendars,
  googleCalendarHandlers,
} from "@/server/google/calendar-sync.ts";
import {
  markGoogleConnectionBroken,
  readRefreshToken,
  saveGoogleConnection,
} from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import {
  allowMoving,
  createFakeCalendarApi,
} from "../acceptance/fake-google-calendar-api.ts";
import { createFakeQstash } from "../acceptance/fake-qstash.ts";
import { changeAudience } from "../support/calendar-audience.ts";
import { createTestDb } from "../support/db.ts";

// What the acceptance tests don't reach: an event whose calendar wasn't in
// Google yet when its change was queued, requirement changes made while HQ
// wasn't keeping Google in step, and HQ's own private calendar.

let t: Awaited<ReturnType<typeof createTestDb>>;
let api: ReturnType<typeof createFakeCalendarApi>;
let qstash: ReturnType<typeof createFakeQstash>;
let actor: { memberId: string };
let savedSwitches: string | undefined;

const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
};

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  api = createFakeCalendarApi();
  allowMoving(api);
  qstash = createFakeQstash();
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  actor = { memberId: member.id };
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db.insert(featureSwitches).values([
    { name: "requirements", state: "everyone" },
    { name: "events", state: "everyone" },
    { name: "google-calendars", state: "everyone" },
  ]);
  await saveGoogleConnection(
    t.db,
    {
      account: "calendar",
      email: "calendar@example.test",
      refreshToken: "calendar-refresh-token",
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
  );
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

// The shared fake answers a calendar's PATCH without keeping the new name.
function renamingFetch(): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const id = url.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)$/)?.[1];
    if (init?.method === "PATCH" && id) {
      const calendar = api
        .calendars()
        .find((c) => c.id === decodeURIComponent(id));
      if (calendar) calendar.summary = JSON.parse(String(init.body)).summary;
    }
    return api.fetch(input, init);
  };
}

const deps = () => ({
  fetch: renamingFetch(),
  env: { ...process.env, ...env },
  qstash,
});
const deliver = () => processOutbox(t.db, googleCalendarHandlers(deps()));

async function setSwitch(state: "everyone" | "off") {
  await t.db
    .update(featureSwitches)
    .set({ state })
    .where(eq(featureSwitches.name, "google-calendars"));
  clearSwitchCache();
}

async function requirement(name: string) {
  const r = await createRequirement(t.db, actor, { name, kind: "hours" });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id as string;
}

const eventInput = (requirementId: string, title = "Beach cleanup") => ({
  title,
  starts: "2027-03-02T14:00",
  ends: "2027-03-02T16:00",
  attendCredit: [{ requirementId, credit: "2h" }],
});

it("writes an event into its calendar in the delivery that makes the calendar", async () => {
  await setSwitch("off");
  const service = await requirement("Service");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await setSwitch("everyone");

  // The event's row is queued before the calendar's, which it asks for
  // and waits for. The next delivery makes the calendar and the event in it.
  await updateEvent(t.db, actor, {
    ...eventInput(service, "Beach cleanup, moved"),
    id: made.data.id,
  });
  await deliver();
  expect(api.calendars()).toHaveLength(0);
  expect(qstash.published).toHaveLength(1); // the delivery that makes it
  await deliver();
  expect(qstash.published).toHaveLength(1);

  const copy = api.find(made.data.id.replaceAll("-", ""));
  expect(copy?.calendar).toBe("Service");
  expect(copy?.event.summary).toBe("Beach cleanup, moved");
});

it("keeps the public link of an event whose copy was made before HQ recorded what it sent", async () => {
  const service = await requirement("Service");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  for (let i = 0; i < 4; i++) await deliver();
  // Only these two were kept of it then.
  const [copy] = await t.db.select().from(googleEventCopies);
  await t.db.delete(googleEventCopies);
  await t.db.insert(googleEventCopies).values({
    eventId: copy!.eventId,
    googleCalendarId: copy!.googleCalendarId,
  });
  const [open] = await t.db.select().from(calendars);
  expect(open).toMatchObject({
    googleCalendarId: copy!.googleCalendarId,
    openingSince: null,
  });

  const access = await loadAccess(t.db, actor.memberId);
  const link = () => eventPublicLink(t.db, access, made.data.id);
  const before = await link();
  expect(before).toMatch(
    /^https:\/\/calendar\.google\.com\/calendar\/event\?eid=/,
  );
  const writes = api.changes().length;
  await checkGoogleCalendars(t.db, deps());
  await deliver();
  expect(api.changes()).toHaveLength(writes);
  expect(await link()).toBe(before);
});

it("doesn't keep asking for deliveries while the calendar account is broken", async () => {
  await setSwitch("off");
  const service = await requirement("Service");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await setSwitch("everyone");
  const connection = await readRefreshToken(t.db, "calendar", env);
  await markGoogleConnectionBroken(t.db, "calendar", connection!.stored);

  await updateEvent(t.db, actor, { ...eventInput(service), id: made.data.id });
  await deliver();
  await deliver();

  expect(qstash.published).toHaveLength(0);
  expect(api.calendars()).toHaveLength(0);
});

it("gives a Google calendar the name its requirement took while the switch was off", async () => {
  const id = await requirement("Service");
  await deliver();
  await setSwitch("off");
  await updateRequirement(t.db, actor, {
    id,
    name: "Service hours",
    kind: "hours",
  });
  await setSwitch("everyone");

  await checkGoogleCalendars(t.db, deps());

  expect(api.calendar("Service")).toBeUndefined();
  expect(api.calendar("Service hours")).toBeDefined();
});

it("deletes a requirement's Google calendar even when the requirement goes while the switch is off", async () => {
  const id = await requirement("Service");
  await deliver();
  await setSwitch("off");

  await deleteRequirement(t.db, actor, { id });
  await deliver();

  expect(api.calendars()).toHaveLength(0);
});

async function cancelInHq(id: string) {
  await t.db
    .update(events)
    .set({ cancelledAt: new Date("2027-02-10T20:00:00Z") })
    .where(eq(events.id, id));
}

it("doesn't write an event cancelled while Google was answering", async () => {
  const service = await requirement("Service");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await deliver();
  await deliver();
  await updateEvent(t.db, actor, {
    ...eventInput(service, "Beach cleanup, moved"),
    id: made.data.id,
  });
  const before = api.changes().length;
  await processOutbox(
    t.db,
    googleCalendarHandlers({
      ...deps(),
      fetch: async (input, init) => {
        // The read of guests' answers, just before the write.
        if (String(input).includes("/events/") && !init?.body) {
          await cancelInHq(made.data.id);
        }
        return api.fetch(input, init);
      },
    }),
  );
  expect(api.changes()).toHaveLength(before);
});

it("removes a cancelled event found on a calendar HQ has no record of", async () => {
  const service = await requirement("Service");
  const other = await requirement("Fellowship");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await deliver();
  await deliver();
  await cancelInHq(made.data.id);
  await t.db.delete(googleEventCopies);
  await t.db
    .update(eventCredits)
    .set({ requirementId: other })
    .where(eq(eventCredits.eventId, made.data.id));

  await checkGoogleCalendars(t.db, deps());
  expect(api.find(made.data.id.replaceAll("-", ""))).toBeNull();
});

const isPublic = (name: string) =>
  api.calendar(name)!.acl.some((rule) => rule.scope.type === "default");

/** An event moved from a calendar for the actor alone to `to`, held on HQ's own private calendar. */
async function movedEvent(service: string, to: string | null, title: string) {
  const limited = await calendar(`From ${title}`, [actor.memberId]);
  const made = await createEvent(t.db, actor, {
    ...eventInput(service, title),
    calendarId: limited,
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  await settle();
  const moved = await updateEvent(t.db, actor, {
    ...eventInput(service, title),
    id: made.data.id,
    calendarId: to,
  });
  if (!moved.ok) throw new Error(JSON.stringify(moved));
  await settle();
  return made.data.id;
}

async function calendar(name: string, memberIds: string[] = []) {
  const r = await createCalendar(t.db, actor, {
    name,
    audience: memberIds.length ? some(memberIds) : { kind: "everyone" },
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}

const some = (memberIds: string[]) => ({
  kind: "custom" as const,
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
  memberIds,
});

// What HQ's own private calendar in Google is called.
const HQ = appName(CHAPTER_SETTING_DEFAULTS);

const settle = async () => {
  for (let i = 0; i < 4; i++) await deliver();
};
const holderOf = (id: string) => api.find(id.replaceAll("-", ""))?.calendar;

it("moves an event that can't be on a public calendar off before its calendar opens, however long ago it was", async () => {
  const service = await requirement("Service");
  const board = await calendar("Board", [actor.memberId]);
  const id = await movedEvent(service, board, "Retreat");
  expect(holderOf(id)).toBe("Board");
  await t.db
    .update(events)
    .set({
      startsAt: new Date("2026-10-02T14:00:00Z"),
      endsAt: new Date("2026-10-02T16:00:00Z"),
    })
    .where(eq(events.id, id));

  const opened = await changeAudience(t.db, actor, {
    calendarId: board,
    audience: { kind: "everyone" },
  });
  expect(opened.ok).toBe(true);
  await settle();

  expect(isPublic("Board")).toBe(true);
  expect(holderOf(id)).toBe(HQ);
  expect(isPublic(HQ)).toBe(false);
});

it.each([
  { says: "says it was deleted", status: 410, days: 1 },
  { says: "can't find it on three days", status: 404, days: 3 },
])(
  "makes HQ's own private calendar again, with its events, once Google $says",
  async ({ status, days }) => {
    const service = await requirement("Service");
    const id = await movedEvent(service, null, "Retreat");
    expect(holderOf(id)).toBe(HQ);
    const gone = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(api.calendar(HQ)!.id)}`;
    await api.fetch(gone, { method: "DELETE" });
    const send = deps().fetch;
    const answering = {
      ...deps(),
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).startsWith(gone)
          ? new Response("{}", { status })
          : send(input, init)) as typeof fetch,
    };

    for (let day = 1; day <= days; day++) {
      // Nothing is made on the days before.
      await deliver();
      expect(api.calendar(HQ)).toBeUndefined();
      pinClock(new Date(Date.UTC(2027, 1, 10 + day, 14)));
      await checkGoogleCalendars(t.db, answering);
    }
    await settle();

    expect(holderOf(id)).toBe(HQ);
    expect(isPublic(HQ)).toBe(false);
  },
);

it("makes HQ's own private calendar private again when it was opened in Google", async () => {
  const service = await requirement("Service");
  await movedEvent(service, null, "Retreat");
  api
    .calendar(HQ)!
    .acl.push({ id: "default", role: "reader", scope: { type: "default" } });

  await checkGoogleCalendars(t.db, deps());

  expect(isPublic(HQ)).toBe(false);
});
