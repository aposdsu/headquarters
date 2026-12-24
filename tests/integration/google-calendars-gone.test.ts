import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, ne, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCalendar, deleteCalendar } from "@/server/actions/calendars.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  checkGoogleCalendars,
  googleCalendarHandlers,
} from "@/server/google/calendar-sync.ts";
import {
  CALENDAR_DELETE_KIND,
  PRIVATE_CALENDAR_ROW,
} from "@/server/calendars.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
import { shownKinds } from "@/server/notifications/preferences.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import {
  allowMoving,
  createFakeCalendarApi,
} from "../acceptance/fake-google-calendar-api.ts";
import { createFakeQstash } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";

// What HQ does about a calendar Google can't find. A 404 also means that the
// account can't see it, and Google says to ask again, so one answer never makes
// a second calendar. The answers are Google's own published examples.

const example = (name: string) =>
  readFileSync(
    path.join(
      import.meta.dirname,
      "../../server/mocks/answers/calendar",
      `${name}.json`,
    ),
    "utf8",
  );
const NOT_FOUND = { status: 404, body: example("error-404-not-found") };
const DELETED = { status: 410, body: example("error-410-already-deleted") };
const TROUBLE = { status: 500, body: example("error-500") };

const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
};

let t: Awaited<ReturnType<typeof createTestDb>>;
let api: ReturnType<typeof createFakeCalendarApi>;
let savedSwitches: string | undefined;
let admin: { memberId: string };
/** What Google answers for a calendar instead, by the calendar's name. */
let instead: Map<string, typeof NOT_FOUND>;
/** Calendars Google shows HQ's account without its owning them. */
let asReader: Set<string>;
/** What making a calendar answers, once each, after it was made or not. */
let making: ((send: () => Promise<Response>) => Promise<Response>)[];
let made: number;

const answer = ({ status, body }: typeof NOT_FOUND) =>
  new Response(body, {
    status,
    headers: { "content-type": "application/json" },
  });
const googleFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = decodeURIComponent(String(input));
  const send = () => api.fetch(input, init);
  if (init?.method === "POST" && /\/calendars$/.test(url)) {
    made++;
    const next = making.shift();
    return next ? next(send) : send();
  }
  for (const [name, wrong] of instead) {
    const id = api.calendar(name)?.id;
    if (id && url.includes(`/calendars/${id}`)) return answer(wrong);
  }
  for (const name of asReader) {
    const list = `/calendars/${api.calendar(name)?.id}/events?`;
    if ((init?.method ?? "GET") === "GET" && url.includes(list)) {
      const page = await (await send()).json();
      return Response.json({ ...page, accessRole: "reader" });
    }
  }
  return send();
}) as typeof fetch;
const deps = () => ({
  fetch: googleFetch,
  env,
  sleep: async () => {},
  errors: { captureException: () => {} },
  qstash: createFakeQstash(),
});

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  api = createFakeCalendarApi();
  allowMoving(api);
  instead = new Map();
  asReader = new Set();
  making = [];
  made = 0;
  clearSwitchCache();
  t = await createTestDb();
  day(0);
  const [member] = await t.db
    .insert(s.members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(s.admins).values({ memberId: member!.id });
  admin = { memberId: member!.id };
  await t.db.insert(s.terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db.insert(s.featureSwitches).values(
    [
      "requirements",
      "events",
      "month-calendar",
      "google-calendars",
      "notifications",
    ].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  await connect("calendar@example.test");
});
afterEach(async () => {
  unpinClock();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

/** Connects the calendar account at this address in place of any before. */
const connect = (email: string) =>
  saveGoogleConnection(
    t.db,
    {
      account: "calendar",
      email,
      refreshToken: "calendar-refresh-token",
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
  );

/** The daily check's hour, this many days on. */
function day(n: number) {
  pinClock(new Date(Date.UTC(2027, 1, 10 + n, 14)));
}
const deliver = () => processOutbox(t.db, googleCalendarHandlers(deps()));
/** One day's check, and the work it queued. */
async function check(n: number) {
  day(n);
  const result = await checkGoogleCalendars(t.db, deps());
  await deliver();
  return result;
}
/** Makes these requirements' calendars in Google. */
async function calendarsFor(...names: string[]) {
  for (const name of names) {
    const r = await createRequirement(t.db, admin, { name, kind: "hours" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  }
  await deliver();
  expect(made).toBe(names.length);
}
/** Someone who manages calendars and isn't an admin. */
async function calendarOfficer() {
  const [member] = await t.db
    .insert(s.members)
    .values({ firstName: "Sam", lastName: "Lee" })
    .returning();
  const [role] = await t.db
    .insert(s.roles)
    .values({ name: "Calendars" })
    .returning();
  await t.db
    .insert(s.rolePermissions)
    .values({ roleId: role!.id, permission: "manage-calendars" });
  const [term] = await t.db.select().from(s.terms);
  await t.db
    .insert(s.grants)
    .values({ termId: term!.id, roleId: role!.id, memberId: member!.id });
  return member!.id;
}
const googleIds = async () =>
  Object.fromEntries(
    (await t.db.select().from(s.calendars)).map((c) => [
      c.name,
      c.googleCalendarId,
    ]),
  );
const told = async () =>
  (await t.db.select().from(s.notifications))
    .filter((n) => n.kind === "google-calendars-missing")
    .map((n) => plainText(n.parts as TextPart[]));

it("makes no second calendar while Google can't find one, and carries on when it's back", async () => {
  await calendarsFor("Service", "Leadership");
  const before = await googleIds();
  instead.set("Service", NOT_FOUND);
  for (const n of [1, 2]) await check(n);
  expect(made).toBe(2);
  expect(await googleIds()).toEqual(before);
  expect(await told()).toEqual([]);

  // Seen again, so the days start over.
  instead.clear();
  await check(3);
  instead.set("Service", NOT_FOUND);
  for (const n of [4, 5]) await check(n);
  expect(made).toBe(2);
  expect(await googleIds()).toEqual(before);
});

it("makes it again once Google has said so on three days, and tells who manages calendars once", async () => {
  await calendarsFor("Service", "Leadership");
  const before = await googleIds();
  instead.set("Service", NOT_FOUND);
  for (const n of [1, 2]) await check(n);
  // Asked twice in one day is still one day.
  await check(2);
  expect(made).toBe(2);
  day(3);
  await checkGoogleCalendars(t.db, deps());
  // The new one has the same name, and Google finds it.
  instead.clear();
  await deliver();
  expect(made).toBe(3);
  const after = await googleIds();
  expect(after.Leadership).toBe(before.Leadership);
  expect(after.Service).not.toBe(before.Service);
  expect(await told()).toEqual([
    "Service was gone from Google, so HQ made it again. Anyone who had added it to their own calendar has the old one, which won't change anymore. Ask them to add it again.",
  ]);
  await check(5);
  expect(made).toBe(3);
  expect(await told()).toHaveLength(1);
});

it("has a row in notification settings for who manages calendars, while HQ's Google calendars are on", async () => {
  const shows = async (memberId: string) =>
    (await shownKinds(t.db, await loadAccess(t.db, memberId))).includes(
      "google-calendars-missing",
    );
  const officer = await calendarOfficer();
  const [other] = await t.db
    .insert(s.members)
    .values({ firstName: "Noah", lastName: "Kim" })
    .returning();
  expect(await shows(officer)).toBe(true);
  expect(await shows(other!.id)).toBe(false);
  await t.db
    .update(s.featureSwitches)
    .set({ state: "off" })
    .where(eq(s.featureSwitches.name, "google-calendars"));
  clearSwitchCache();
  expect(await shows(officer)).toBe(false);
});

it("makes it again at once when Google says it was deleted", async () => {
  await calendarsFor("Service", "Leadership");
  instead.set("Service", DELETED);
  day(1);
  await checkGoogleCalendars(t.db, deps());
  instead.clear();
  await deliver();
  expect(made).toBe(3);
  expect(await told()).toHaveLength(1);
});

it("makes none when the account can't see any of them, however long, and says once to check the account", async () => {
  const officer = await calendarOfficer();
  await calendarsFor("Service", "Leadership");
  const before = await googleIds();
  instead.set("Service", NOT_FOUND);
  instead.set("Leadership", NOT_FOUND);
  for (const n of [1, 2, 3, 4, 5, 6]) await check(n);
  expect(made).toBe(2);
  expect(await googleIds()).toEqual(before);
  expect([...new Set(await told())]).toEqual([
    "HQ can't find any of its calendars in Google, so changes to events don't show there. An admin can check that the right calendar account is connected, in Settings, under Google connection.",
  ]);

  // It leads to the Google connection page only for someone who can open it.
  const hrefs = Object.fromEntries(
    (await t.db.select().from(s.notifications)).map((n) => [
      n.memberId,
      n.href,
    ]),
  );
  expect(hrefs).toEqual({
    [admin.memberId]: "/settings/chapter/google",
    [officer]: "/settings/chapter/calendars",
  });

  // The right account again: everything's where it was.
  instead.clear();
  await check(7);
  expect(made).toBe(2);
});

it("isn't talked into it by a calendar another account made, even before the first check", async () => {
  await calendarsFor("Service", "Leadership");
  const before = await googleIds();
  await connect("other@example.test");
  instead.set("Service", NOT_FOUND);
  instead.set("Leadership", NOT_FOUND);
  // One that was waiting is made there at once.
  const r = await createRequirement(t.db, admin, {
    name: "Fellowship",
    kind: "hours",
  });
  expect(r.ok).toBe(true);
  await deliver();
  expect(made).toBe(3);
  for (const n of [1, 2, 3, 4, 5]) await check(n);
  expect(made).toBe(3);
  expect(await googleIds()).toMatchObject(before);
  expect(await told()).toEqual([
    "HQ can't find some of its calendars in Google, so changes to their events don't show there. An admin can check that the right calendar account is connected, in Settings, under Google connection.",
  ]);

  // The first account again: Google finds those two, and not the third.
  await connect("Calendar@example.test");
  instead.clear();
  instead.set("Fellowship", NOT_FOUND);
  for (const n of [6, 7, 8, 9]) await check(n);
  expect(made).toBe(3);
  expect(await googleIds()).toMatchObject(before);
});

it("isn't talked into it by a calendar HQ's account sees without owning it", async () => {
  await calendarsFor("Service", "Leadership");
  instead.set("Service", NOT_FOUND);
  asReader.add("Leadership");
  for (const n of [1, 2, 3, 4]) await check(n);
  expect(made).toBe(2);
  asReader.clear();
  day(5);
  await checkGoogleCalendars(t.db, deps());
  instead.clear();
  await deliver();
  expect(made).toBe(3);
});

it("takes calendars from before HQ kept who made them as made by one account", async () => {
  await calendarsFor("Service", "Leadership", "Fellowship");
  await t.db
    .update(s.calendars)
    .set({ googleMadeBy: null })
    .where(ne(s.calendars.name, "Fellowship"));
  instead.set("Service", NOT_FOUND);
  // One whose maker is known says nothing of them.
  instead.set("Leadership", NOT_FOUND);
  for (const n of [1, 2, 3]) await check(n);
  expect(made).toBe(3);
  instead.delete("Leadership");
  day(4);
  await checkGoogleCalendars(t.db, deps());
  instead.clear();
  await deliver();
  expect(made).toBe(4);
});

const makers = async () =>
  Object.fromEntries(
    (await t.db.select().from(s.calendars)).map((c) => [
      c.name,
      c.googleMadeBy,
    ]),
  );
const forgetMakers = () => t.db.update(s.calendars).set({ googleMadeBy: null });

it("keeps the connected account as the maker of the calendars it owns", async () => {
  await calendarsFor("Service", "Leadership");
  await forgetMakers();
  asReader.add("Leadership");
  await check(1);
  expect(await makers()).toEqual({
    Service: "calendar@example.test",
    Leadership: null,
  });
  asReader.clear();
  await check(2);
  expect(await makers()).toEqual({
    Service: "calendar@example.test",
    Leadership: "calendar@example.test",
  });
});

it("leaves calendars without a maker so while another without one is missing, since only they say it's gone", async () => {
  await calendarsFor("Service", "Leadership");
  await forgetMakers();
  instead.set("Service", NOT_FOUND);
  for (const n of [1, 2]) await check(n);
  expect(await makers()).toEqual({ Service: null, Leadership: null });
  day(3);
  await checkGoogleCalendars(t.db, deps());
  instead.clear();
  await deliver();
  expect(made).toBe(3);
  await check(4);
  expect(await makers()).toEqual({
    Service: "calendar@example.test",
    Leadership: "calendar@example.test",
  });
});

it("leaves them so while one deleted in HQ without a maker can't be found either", async () => {
  await deletedWhileMissing();
  await forgetMakers();
  await t.db
    .update(s.outbox)
    .set({ payload: sql`${s.outbox.payload} - 'googleMadeBy'` })
    .where(eq(s.outbox.kind, CALENDAR_DELETE_KIND));
  for (const n of [1, 2]) await check(n);
  expect(await makers()).toEqual({ Service: null });
  await sweep(3);
  expect(await deletesLeft()).toBe(0);
  await check(4);
  expect(await makers()).toEqual({ Service: "calendar@example.test" });
});

it("goes by the new account once calendars are handed over to it", async () => {
  await calendarsFor("Service", "Leadership");
  await connect("new@example.test");
  await check(1);
  expect(await makers()).toEqual({
    Service: "new@example.test",
    Leadership: "new@example.test",
  });
  instead.set("Service", NOT_FOUND);
  for (const n of [2, 3]) await check(n);
  day(4);
  await checkGoogleCalendars(t.db, deps());
  instead.clear();
  await deliver();
  expect(made).toBe(3);
});

/** A calendar for everyone, deleted in HQ while Google can't find it. */
async function deletedWhileMissing() {
  await calendarsFor("Service");
  const r = await createCalendar(t.db, admin, {
    name: "Rush",
    audience: { kind: "everyone" },
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  await deliver();
  expect(api.calendar("Rush")).toBeDefined();
  instead.set("Rush", NOT_FOUND);
  const gone = await deleteCalendar(t.db, admin, {
    id: r.data.id,
    moveTo: null,
  });
  expect(gone.ok, JSON.stringify(gone)).toBe(true);
}
const deletesLeft = async () =>
  (await t.db.select().from(s.outbox)).filter(
    (row) => row.kind === CALENDAR_DELETE_KIND && !row.doneAt,
  ).length;
/** The daily sweep, which takes every row that's waiting. */
async function sweep(n: number) {
  day(n);
  await deliver();
}

it("keeps trying to delete a calendar Google can't find, tells who manages calendars, and deletes it once it's found", async () => {
  await deletedWhileMissing();
  for (const n of [1, 2]) await sweep(n);
  expect(await deletesLeft()).toBe(1);
  expect(await told()).toEqual([
    "HQ couldn't delete Rush from Google, because it can't find that calendar there. People may still see it and its events. HQ deletes it if it turns up again. Until then, ask an admin to look for Rush in Google Calendar, and to delete it there if they find it.",
  ]);
  instead.clear();
  await sweep(3);
  expect(api.calendar("Rush")).toBeUndefined();
  expect(await deletesLeft()).toBe(0);
  expect(await t.db.select().from(s.googleCalendarsMissing)).toEqual([]);
});

it("tells of one deleted before HQ kept its name with the work", async () => {
  await deletedWhileMissing();
  await t.db
    .update(s.outbox)
    .set({ payload: sql`${s.outbox.payload} - 'name' - 'googleMadeBy'` })
    .where(eq(s.outbox.kind, CALENDAR_DELETE_KIND));
  await sweep(1);
  expect(await told()).toEqual([
    "HQ couldn't delete a calendar from Google, because it can't find that calendar there. People may still see it and its events. HQ deletes it if it turns up again. Until then, ask an admin to look for it in Google Calendar, and to delete it there if they find it.",
  ]);
});

it("stops trying to delete it once Google has said on three days that it isn't there", async () => {
  await deletedWhileMissing();
  for (const n of [1, 2]) await sweep(n);
  expect(await deletesLeft()).toBe(1);
  await sweep(3);
  expect(await deletesLeft()).toBe(0);
  expect(await told()).toHaveLength(1);
  expect(await t.db.select().from(s.googleCalendarsMissing)).toEqual([]);
});

it("goes on trying to delete it while another account is connected", async () => {
  await deletedWhileMissing();
  await connect("other@example.test");
  for (const n of [1, 2, 3, 4, 5]) await sweep(n);
  expect(await deletesLeft()).toBe(1);
});

it("takes one Google says was deleted as done", async () => {
  await deletedWhileMissing();
  instead.set("Rush", DELETED);
  await sweep(1);
  expect(await deletesLeft()).toBe(0);
  expect(await told()).toEqual([]);
});

it("isn't talked into it by HQ's own private calendar", async () => {
  await calendarsFor("Service");
  await api.fetch("https://www.googleapis.com/calendar/v3/calendars", {
    method: "POST",
    body: JSON.stringify({ summary: "Private" }),
  });
  await t.db.insert(s.chapterSettings).values({
    name: PRIVATE_CALENDAR_ROW,
    value: api.calendar("Private")!.id,
  });
  instead.set("Service", NOT_FOUND);
  for (const n of [1, 2, 3, 4]) await check(n);
  expect(made).toBe(1);
  expect(await told()).toHaveLength(1);
});

it("counts only the days Google was asked", async () => {
  await calendarsFor("Service", "Leadership");
  instead.set("Service", NOT_FOUND);
  await check(1);
  // The checks stop before they get to it.
  instead.set("Service", TROUBLE);
  instead.set("Leadership", TROUBLE);
  for (const n of [2, 3]) await check(n).catch(() => {});
  instead.delete("Leadership");
  instead.set("Service", NOT_FOUND);
  await check(4);
  expect(made).toBe(2);
  day(5);
  await checkGoogleCalendars(t.db, deps());
  instead.clear();
  await deliver();
  expect(made).toBe(3);
});

it("doesn't write an event over and over to a calendar Google can't find", async () => {
  await calendarsFor("Service", "Leadership");
  const [calendar] = await t.db
    .select()
    .from(s.calendars)
    .where(eq(s.calendars.name, "Service"));
  const [event] = await t.db
    .insert(s.events)
    .values({
      title: "Beach cleanup",
      startsAt: new Date("2027-03-02T22:00:00Z"),
      endsAt: new Date("2027-03-03T00:00:00Z"),
      calendarId: calendar!.id,
    })
    .returning();
  await check(1);
  expect(api.calendar("Service")!.events.size).toBe(1);
  instead.set("Service", NOT_FOUND);
  expect(await check(2)).toEqual({ repaired: 0, queued: 0 });
  instead.clear();
  await check(3);
  expect([...api.calendar("Service")!.events.values()]).toMatchObject([
    { summary: event!.title },
  ]);
});

it("asks Google once for each try to make a calendar, since a lost answer may have made it", async () => {
  // It was made, and the answer never came.
  making = [
    async (send) => {
      await send();
      return answer(TROUBLE);
    },
  ];
  const r = await createRequirement(t.db, admin, {
    name: "Service",
    kind: "hours",
  });
  expect(r.ok).toBe(true);
  await deliver();
  expect(made).toBe(1);
  expect((await googleIds()).Service).toBeNull();
  await deliver();
  expect(made).toBe(2);
  expect((await googleIds()).Service).not.toBeNull();
});
