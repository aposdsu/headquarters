import { addDays } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCalendar } from "@/server/actions/calendars.ts";
import {
  cancelEvent,
  createEvent,
  updateEvent,
} from "@/server/actions/events.ts";
import { addGuest, setGuestAnswer } from "@/server/actions/guests.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  eventGuests,
  featureSwitches,
  members,
  outbox,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { googleCalendarHandlers } from "@/server/google/calendar-sync.ts";
import { GOOGLE_ACCOUNTS } from "@/server/google/connect.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createMocks, type Mocks } from "@/server/mocks/index.ts";
import { mockSettings } from "@/server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

// Google can make a change and HQ never hear of it: the answer is lost, or it's
// a 500 that comes after the work was done. HQ tries again, and here is what a
// guest gets from it, on the mock of the chapter's own calendars.

const HQ = "http://localhost:3000";
const ACCOUNT = "hq-calendar@example.test";
const GUEST = "guest@example.test";

let t: Awaited<ReturnType<typeof createTestDb>>;
let mocks: Mocks;
let actor: { memberId: string };
let requirementId: string;
let calendarId: string;
let askForToken: (form: Record<string, string>) => Promise<{
  access_token: string;
  refresh_token: string;
}>;
let refreshToken: string;
/** Set by a test to answer HQ's call itself. Undefined lets the mock answer. */
let meddle:
  | ((method: string, url: string, send: Send) => Promise<Response | undefined>)
  | null;
type Send = () => Promise<Response>;

const done = <T>(r: { ok: boolean; data?: T }) => {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data as T;
};

/** One delivery. */
const deliver = () =>
  processOutbox(
    t.db,
    googleCalendarHandlers({
      fetch: async (input, init) => {
        const { method, url } = new Request(input, init);
        const send = () => mocks.fetch(input, init);
        return (await meddle?.(method, url, send)) ?? send();
      },
      sleep: async () => {},
      qstash: null,
    }),
  );

/** Every delivery until nothing is left, as QStash asks for them. */
async function settle() {
  for (let i = 0; i < 6; i++) {
    await deliver();
    const left = (await t.db.select().from(outbox)).filter(
      (row) => !row.doneAt && row.kind.startsWith("google"),
    );
    if (left.length === 0) return;
    pinClock(addDays(now(), 1));
  }
  throw new Error("Work is left in the outbox.");
}

beforeEach(async () => {
  meddle = null;
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const settings = mockSettings({ BETTER_AUTH_URL: HQ });
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  vi.stubEnv("APP_SWITCHES", "on");
  vi.spyOn(console, "error").mockImplementation(() => {});
  clearSwitchCache();
  t = await createTestDb();
  mocks = createMocks({
    db: () => t.db,
    env: settings,
    callHQ: async () => new Response(null),
    pause: async () => {},
  });

  const redirect_uri = `${HQ}/api/google/callback`;
  const client = {
    client_id: settings.GOOGLE_INTERNAL_CLIENT_ID!,
    client_secret: settings.GOOGLE_INTERNAL_CLIENT_SECRET!,
  };
  const allowed = GOOGLE_ACCOUNTS.calendar.scopes;
  const back = await mocks.googleSignIn.decide(
    new URLSearchParams({
      client_id: client.client_id,
      redirect_uri,
      scope: ["openid", "email", ...allowed].join(" "),
      access_type: "offline",
    }),
    { decision: "allow", email: ACCOUNT, allowed },
  );
  askForToken = async (form) => {
    const answer = await mocks.fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ ...form, ...client }),
    });
    return answer.json();
  };
  refreshToken = (
    await askForToken({
      grant_type: "authorization_code",
      code: new URL(back).searchParams.get("code")!,
      redirect_uri,
    })
  ).refresh_token;
  await saveGoogleConnection(t.db, {
    account: "calendar",
    email: ACCOUNT,
    refreshToken,
    scopes: allowed,
  });

  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  actor = { memberId: member!.id };
  await t.db.insert(admins).values(actor);
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db.insert(featureSwitches).values(
    ["requirements", "events", "guests", "google-calendars"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  requirementId = done(
    await createRequirement(t.db, actor, { name: "Service", kind: "hours" }),
  ).id;
  calendarId = done(
    await createCalendar(t.db, actor, {
      name: "Open",
      audience: { kind: "everyone" },
    }),
  ).id;
  await settle();
});
afterEach(async () => {
  await mocks.settled();
  unpinClock();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  clearSwitchCache();
  await t.close();
});

const input = (title = "Mixer") => ({
  title,
  starts: "2027-03-02T14:00",
  ends: "2027-03-02T16:00",
  attendCredit: [{ requirementId, credit: "2h" }],
  calendarId,
});
/** An event with a guest, not sent to Google yet. */
async function event() {
  const { id } = done(await createEvent(t.db, actor, input()));
  const [guest] = await t.db
    .insert(eventGuests)
    .values({ eventId: id, name: "Sam", email: GUEST })
    .returning();
  return { id, guestId: guest!.id };
}
const told = async (email = GUEST) =>
  (await mocks.chapterCalendars.emails())
    .filter(({ to }) => to === email)
    .map(({ why }) => why)
    .reverse();
/** Someone changes the event in Google itself, and nobody is told. */
async function callGoogle(id: string, method: string, body?: object) {
  const { access_token } = await askForToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  const [on] = await mocks.chapterCalendars.calendars();
  const answer = await mocks.fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(on!.id)}/events/${id.replaceAll("-", "")}?sendUpdates=none`,
    {
      method,
      headers: {
        authorization: `Bearer ${access_token}`,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    },
  );
  expect(answer.ok).toBe(true);
}
const deleteInGoogle = (id: string) => callGoogle(id, "DELETE");
const inGoogle = async (id: string) =>
  (await mocks.chapterCalendars.calendars())
    .flatMap((c) => c.events)
    .filter((e) => e.id === id.replaceAll("-", ""));

describe.each(["answer-lost", "done-then-down"] as const)(
  "after %s",
  (failure) => {
    const failOnce = () =>
      mocks.setFailure("chapter-calendars", failure, { times: 1 });
    /** Whether the failure came, so a test never passes without it. */
    const hasFailed = async () =>
      (await mocks.failure("chapter-calendars")) === null;

    it("invites a guest once to a new event", async () => {
      const { id } = await event();
      await failOnce();
      await settle();
      expect(await hasFailed()).toBe(true);
      expect(await told()).toEqual(["invited"]);
      expect(await inGoogle(id)).toHaveLength(1);
    });

    it("invites a guest once when a deleted event is brought back", async () => {
      const { id } = await event();
      await settle();
      await deleteInGoogle(id);
      await failOnce();
      done(await updateEvent(t.db, actor, { ...input("Gala"), id }));
      await settle();
      expect(await hasFailed()).toBe(true);
      expect(await told()).toEqual(["invited", "invited"]);
      expect(await inGoogle(id)).toMatchObject([
        { title: "Gala", deleted: false },
      ]);
    });

    it("tells a guest once of a change, of an answer HQ changed, and that it's off", async () => {
      const { id, guestId } = await event();
      await settle();

      await failOnce();
      done(await updateEvent(t.db, actor, { ...input("Gala"), id }));
      await settle();
      expect(await hasFailed()).toBe(true);
      expect(await told()).toEqual(["invited", "changed"]);
      expect(await inGoogle(id)).toMatchObject([{ title: "Gala" }]);

      await failOnce();
      done(await setGuestAnswer(t.db, actor, { guestId, answer: "yes" }));
      await settle();
      expect(await hasFailed()).toBe(true);
      expect(await told()).toEqual(["invited", "changed", "changed"]);
      expect(await inGoogle(id)).toMatchObject([
        { guests: [{ answer: "accepted" }] },
      ]);

      await failOnce();
      done(await cancelEvent(t.db, actor, { id }));
      await settle();
      expect(await hasFailed()).toBe(true);
      expect(await told()).toEqual([
        "invited",
        "changed",
        "changed",
        "cancelled",
      ]);
    });
  },
);

describe("after the same change is made by hand in Google and then in HQ", () => {
  it("tells a guest of a new time", async () => {
    const { id } = await event();
    await settle();
    const timeZone = "America/Los_Angeles";
    await callGoogle(id, "PATCH", {
      start: { dateTime: "2027-03-02T15:00:00-08:00", timeZone },
      end: { dateTime: "2027-03-02T17:00:00-08:00", timeZone },
    });
    expect(await told()).toEqual(["invited"]);

    const later = { starts: "2027-03-02T15:00", ends: "2027-03-02T17:00" };
    done(await updateEvent(t.db, actor, { ...input(), ...later, id }));
    await settle();
    expect(await told()).toEqual(["invited", "changed"]);
  });

  it("tells a guest they were added", async () => {
    const { id } = await event();
    await settle();
    const email = "pat@example.test";
    await callGoogle(id, "PATCH", {
      attendees: [GUEST, email].map((guest) => ({
        email: guest,
        responseStatus: "needsAction",
      })),
    });
    expect(await told(email)).toEqual([]);

    done(await addGuest(t.db, actor, { eventId: id, name: "Pat", email }));
    await settle();
    // Google had them on the event already, so to it this is a change.
    expect(await told(email)).toEqual(["changed"]);
  });
});

it("tells a guest once when Google also fails while HQ looks for the lost change", async () => {
  const { id } = await event();
  await settle();
  await mocks.setFailure("chapter-calendars", "answer-lost", { times: 1 });
  done(await updateEvent(t.db, actor, { ...input("Gala"), id }));
  await deliver();
  expect(await mocks.failure("chapter-calendars")).toBeNull();
  expect(await told()).toEqual(["invited", "changed"]);

  // The copy is found, and then Google goes down before it's read.
  pinClock(addDays(now(), 1));
  let reads = 0;
  meddle = async (method, url) =>
    method === "GET" && url.includes("/events/") && ++reads > 1
      ? new Response(null, { status: 503 })
      : undefined;
  await deliver();
  expect(reads).toBeGreaterThan(1);

  meddle = null;
  pinClock(addDays(now(), 1));
  await settle();
  expect(await told()).toEqual(["invited", "changed"]);
});

it("invites a guest once when the first write of a new event arrives late", async () => {
  const { id } = await event();
  const writes: string[] = [];
  meddle = async (method, url, send) => {
    if (method === "GET" || !url.includes("/events")) return undefined;
    writes.push(method);
    if (writes.length === 1) throw new TypeError("fetch failed");
    // The first one, the same as this, lands after HQ looked and just before
    // HQ makes the event again.
    if (writes.length === 2) expect((await send()).status).toBe(200);
    return undefined;
  };
  await settle();
  // The last one only writes over the copy that's there, telling nobody.
  expect(writes).toEqual(["POST", "POST", "PUT"]);
  expect(await told()).toEqual(["invited"]);
  expect(await inGoogle(id)).toHaveLength(1);
});
