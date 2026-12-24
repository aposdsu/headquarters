import { randomBytes } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEvent, signUpForEvent } from "@/server/actions/events.ts";
import {
  addEventToGoogleCalendar,
  setAddSignedUpEvents,
} from "@/server/actions/google-calendar.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  featureSwitches,
  memberCalendarAdding,
  memberEventCopies,
  members,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadOwnEvents } from "@/server/google/member-calendar.ts";
import {
  addingSettings,
  catchUpOffer,
  eventInGoogleCalendar,
} from "@/server/google/member-copies.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createFakeCalendarApi } from "../acceptance/fake-google-calendar-api.ts";
import { createTestDb } from "../support/db.ts";

// What the acceptance tests don't reach: a member connected without Google's
// permission to add events, a calendar they don't own, and Google refusing a
// write to one.

const SECRET = "integration-secret-for-copies-0123456789abcdef0123";
const READ = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const ADDING = "https://www.googleapis.com/auth/calendar.events.owned";

let t: Awaited<ReturnType<typeof createTestDb>>;
let api: ReturnType<typeof createFakeCalendarApi>;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  for (const [k, v] of Object.entries({
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://hq.example.test",
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  }))
    vi.stubEnv(k, v);
  api = createFakeCalendarApi();
  vi.stubGlobal("fetch", api.fetch);
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db
    .insert(featureSwitches)
    .values(
      [
        "requirements",
        "events",
        "calendar-reading",
        "google-calendars",
        "calendar-adding",
      ].map((name) => ({ name, state: "everyone" as const })),
    );
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

/**
 * Google's own answer for a write to a calendar the member can only read,
 * or `reason` instead, over the fake's bare 403.
 */
function refusingWrites(reason: string | null): typeof fetch {
  return async (input, init) => {
    const answer = await api.fetch(input, init);
    if (answer.status !== 403 || init?.method === undefined) return answer;
    return new Response(
      JSON.stringify(
        reason ? { error: { code: 403, errors: [{ reason }] } } : {},
      ),
      { status: 403, headers: { "content-type": "application/json" } },
    );
  };
}

let n = 0;
/** A member connected with these permissions; their calendars are Personal and CS classes. */
async function connected(scopes: string[]) {
  const i = ++n;
  const userId = `user-${i}`;
  await t.db.insert(accounts).values({
    id: userId,
    name: `Casey ${i}`,
    email: `casey${i}@example.test`,
  });
  const [m] = await t.db
    .insert(members)
    .values({
      firstName: "Casey",
      lastName: `Member${i}`,
      email: `casey${i}@example.test`,
      accountId: userId,
    })
    .returning();
  await t.db.insert(admins).values({ memberId: m.id });
  const refresh = `refresh-${i}`;
  const personal = `casey${i}@example.com`;
  api.memberCalendars(refresh, [
    { id: personal, name: "Personal" },
    { id: `classes${i}@group.calendar.google.com`, name: "CS classes" },
  ]);
  await t.db.insert(signInMethods).values({
    id: `account-${userId}`,
    accountId: personal,
    providerId: "google-calendar",
    userId,
    accessToken: await symmetricEncrypt({ key: SECRET, data: "stale" }),
    refreshToken: await symmetricEncrypt({ key: SECRET, data: refresh }),
    accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
    scope: scopes.join(","),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { id: m.id, as: { memberId: m.id }, personal };
}

async function signedUpEvent(as: { memberId: string }, day = "2027-03-02") {
  const r = await createRequirement(t.db, as, {
    name: `Service ${++n}`,
    kind: "hours",
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  const e = await createEvent(t.db, as, {
    title: "Beach cleanup",
    starts: `${day}T14:00`,
    ends: `${day}T16:00`,
    attendCredit: [{ requirementId: r.data.id, credit: "2h" }],
  });
  if (!e.ok) throw new Error(JSON.stringify(e));
  await signUpForEvent(t.db, as, { id: e.data.id });
  return e.data.id as string;
}

it("refuses turning adding on, or adding an event, for a member who didn't give Google's permission to add events", async () => {
  const m = await connected(READ);
  expect(await addingSettings(t.db, m.id)).toMatchObject({
    allowed: false,
    on: false,
  });
  const id = await signedUpEvent(m.as);

  const on = await setAddSignedUpEvents(t.db, m.as, { on: true });
  expect(on.ok).toBe(false);
  const one = await addEventToGoogleCalendar(t.db, m.as, { id });
  expect(one.ok).toBe(false);
});

it("refuses a calendar the member doesn't own as the one copies go to", async () => {
  const m = await connected([...READ, ADDING]);
  const theirs = await connected([...READ, ADDING]);

  const refused = await setAddSignedUpEvents(t.db, m.as, {
    on: true,
    calendarId: theirs.personal,
  });
  expect(refused.ok).toBe(false);
  const chosen = await setAddSignedUpEvents(t.db, m.as, {
    on: true,
    calendarId: m.personal,
  });
  expect(chosen.ok).toBe(true);
});

it("finishes a copy Google won't let the member write, without saying their access ended", async () => {
  vi.stubGlobal("fetch", refusingWrites("requiredAccessLevel"));
  const m = await connected([...READ, ADDING]);
  const other = await connected([...READ, ADDING]);
  // A calendar that stopped being theirs to write to after they chose it.
  await t.db
    .insert(memberCalendarAdding)
    .values({ memberId: m.id, googleCalendarId: other.personal });

  const id = await signedUpEvent(m.as);
  await processOutbox(t.db, handlers);

  const copies = await t.db
    .select()
    .from(memberEventCopies)
    .where(
      and(
        eq(memberEventCopies.eventId, id),
        eq(memberEventCopies.memberId, m.id),
      ),
    );
  expect(copies).toEqual([]);
  expect(await addingSettings(t.db, m.id)).toMatchObject({ stopped: false });
});

it("retries a copy Google refuses for a reason HQ doesn't know, such as a daily limit", async () => {
  vi.stubGlobal("fetch", refusingWrites("dailyLimitExceeded"));
  const m = await connected([...READ, ADDING]);
  const other = await connected([...READ, ADDING]);
  await t.db
    .insert(memberCalendarAdding)
    .values({ memberId: m.id, googleCalendarId: other.personal });

  await signedUpEvent(m.as);
  const { failed } = await processOutbox(t.db, handlers);

  expect(failed).toBe(1);
  expect(await addingSettings(t.db, m.id)).toMatchObject({ stopped: false });
});

it("offers the signed-up events in the term today is in, whichever term is marked current, and the marked term's between terms", async () => {
  const m = await connected([...READ, ADDING]);
  await signedUpEvent(m.as, "2027-03-02");
  await signedUpEvent(m.as, "2027-05-14"); // the term's last day
  await signedUpEvent(m.as, "2027-07-06");
  await t.db.update(terms).set({ isCurrent: false });
  await t.db.insert(terms).values({
    name: "Summer 2027",
    startsOn: "2027-06-01",
    endsOn: "2027-08-14",
    isCurrent: true,
  });
  const offered = async () => (await catchUpOffer(t.db, m.id))?.count;

  expect(await offered()).toBe(2);
  pinClock(new Date("2027-05-20T20:00:00Z"));
  expect(await offered()).toBe(1);
});

it.each([
  [404, "notFound", true],
  [410, "deleted", true],
  [403, "forbidden", true],
  [403, "requiredAccessLevel", true],
  // About HQ's pace or Google, so the calendar may hold something.
  [403, "rateLimitExceeded", false],
  [403, null, false],
  [500, "backendError", false],
] as const)(
  "reads the other calendars when one answers %i %s: %s",
  async (status, reason, isLeftOut) => {
    const m = await connected([...READ, ADDING]);
    await setAddSignedUpEvents(t.db, m.as, {
      on: true,
      calendarId: m.personal,
    });
    const id = await signedUpEvent(m.as);
    await processOutbox(t.db, handlers);
    vi.stubGlobal("fetch", (async (input, init) =>
      String(input).includes("/calendars/classes")
        ? Response.json(
            { error: { code: status, errors: reason ? [{ reason }] : [] } },
            { status },
          )
        : api.fetch(input, init)) satisfies typeof fetch);

    const range = {
      from: new Date("2027-03-01T00:00:00Z"),
      to: new Date("2027-03-08T00:00:00Z"),
    };
    const own = await loadOwnEvents(t.db, m.id, range);
    expect(own).toMatchObject(
      isLeftOut
        ? { status: "ok", events: [{ calendarName: "Personal" }] }
        : { status: "failed" },
    );
    expect(await eventInGoogleCalendar(t.db, m.id, id)).toEqual(
      isLeftOut ? { calendarName: "Personal" } : null,
    );
  },
);
