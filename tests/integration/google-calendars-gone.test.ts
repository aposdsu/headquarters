import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequirement } from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  checkGoogleCalendars,
  googleCalendarHandlers,
} from "@/server/google/calendar-sync.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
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
      "../support/service-answers/calendar",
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
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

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

it("makes it again after three days of not finding it, and tells who manages calendars once", async () => {
  await calendarsFor("Service", "Leadership");
  const before = await googleIds();
  instead.set("Service", NOT_FOUND);
  for (const n of [1, 2, 3]) await check(n);
  expect(made).toBe(2);
  day(4);
  await checkGoogleCalendars(t.db, deps());
  // The new one has the same name, and Google finds it.
  instead.clear();
  await deliver();
  expect(made).toBe(3);
  const after = await googleIds();
  expect(after.Leadership).toBe(before.Leadership);
  expect(after.Service).not.toBe(before.Service);
  expect(await told()).toEqual([
    "Service was deleted in Google, so HQ made it again. Anyone who added it to their own calendar has to add the new one.",
  ]);
  await check(5);
  expect(made).toBe(3);
  expect(await told()).toHaveLength(1);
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
  await calendarsFor("Service", "Leadership");
  const before = await googleIds();
  instead.set("Service", NOT_FOUND);
  instead.set("Leadership", NOT_FOUND);
  for (const n of [1, 2, 3, 4, 5, 6]) await check(n);
  expect(made).toBe(2);
  expect(await googleIds()).toEqual(before);
  expect(await told()).toEqual([
    "HQ can't find its calendars in Google, so changes to events don't reach them. Check that the right calendar account is connected.",
  ]);

  // The right account again: everything's where it was.
  instead.clear();
  await check(7);
  expect(made).toBe(2);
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
