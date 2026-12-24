import { addDays } from "date-fns";
import { afterEach, beforeEach, expect, it } from "vitest";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import { GOOGLE_ACCOUNTS } from "@/server/google/accounts.ts";
import { RETURN_ADDRESS } from "@/server/google/approval.ts";
import { FAILURES, type FailureOf } from "@/server/mocks/failures.ts";
import { createMocks, type Mocks } from "@/server/mocks/index.ts";
import { mockSettings } from "@/server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

// The mock of the chapter's own calendars, beside what its acceptance tests
// cover: each failure that can be set, and answers HQ seldom gets.

const HQ = "http://localhost:3000";
const API = "https://www.googleapis.com/calendar/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ACCOUNT = "hq-calendar@example.test";
const GUEST = "guest@example.test";
const ELSEWHERE = "no-google@example.test";
const env = mockSettings({ BETTER_AUTH_URL: HQ });

let t: Awaited<ReturnType<typeof createTestDb>>;
let mocks: Mocks;

beforeEach(async () => {
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
  mocks = createMocks({
    db: () => t.db,
    env,
    callHQ: async () => new Response(null),
  });
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

const client = {
  client_id: env.GOOGLE_INTERNAL_CLIENT_ID!,
  client_secret: env.GOOGLE_INTERNAL_CLIENT_SECRET!,
};
const trade = async (form: Record<string, string>) => {
  const answer = await mocks.fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ ...form, ...client }),
  });
  return { status: answer.status, ...(await answer.json()) };
};

/** Calls Google as one of HQ's accounts, connected with what HQ asks for. */
async function as(email: string) {
  const redirect_uri = RETURN_ADDRESS;
  const allowed = GOOGLE_ACCOUNTS.calendar.scopes;
  const back = await mocks.googleSignIn.decide(
    new URLSearchParams({
      client_id: client.client_id,
      redirect_uri,
      scope: ["openid", "email", ...allowed].join(" "),
      access_type: "offline",
    }),
    { decision: "allow", email, allowed },
  );
  const { access_token, refresh_token } = await trade({
    grant_type: "authorization_code",
    code: new URL(back).searchParams.get("code")!,
    redirect_uri,
  });
  const call = async (
    how: string,
    body?: object,
    headers: Record<string, string> = {},
  ) => {
    const [method, path] = how.split(" ") as [string, string];
    const answer = await mocks.fetch(`${API}/${path}`, {
      method,
      headers: { authorization: `Bearer ${access_token}`, ...headers },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(500),
    });
    const text = await answer.text();
    const json = text ? JSON.parse(text) : null;
    return {
      status: answer.status,
      reason: json?.error?.errors[0].reason,
      json,
    };
  };
  const make = async (summary = "Socials") =>
    `calendars/${encodeURIComponent((await call("POST calendars", { summary })).json.id)}`;
  return { call, make, refresh_token };
}

const event = (...guests: string[]) => ({
  id: "abc123",
  summary: "Mixer",
  start: { dateTime: "2027-03-02T18:00:00Z" },
  end: { dateTime: "2027-03-02T20:00:00Z" },
  attendees: guests.map((email) => ({ email })),
});
const told = async () =>
  (await mocks.chapterCalendars.emails())
    .map(({ to, why }) => `${to} ${why}`)
    .reverse();

type Failure = FailureOf<"chapter-calendars">;
const ANSWERS: Partial<Record<Failure, [string, number, string]>> = {
  refused: ["GET {c}", 400, "timeRangeEmpty"],
  "permission-missing": ["GET {c}", 403, "insufficientPermissions"],
  "sign-in-refused": ["GET {c}", 401, "authError"],
  "too-many": ["GET {c}", 403, "userRateLimitExceeded"],
  "calendar-too-many": ["PUT {c}/events/abc123", 429, "rateLimitExceeded"],
  "use-limit": ["DELETE {c}/events/abc123", 403, "quotaExceeded"],
  "invitations-limit": [
    "PUT {c}/events/abc123?sendUpdates=all",
    403,
    "quotaExceeded",
  ],
  down: ["GET {c}", 500, "backendError"],
  "calendar-hidden": ["GET {c}/events", 404, "notFound"],
  "calendar-deleted": ["GET {c}/events", 410, "deleted"],
  "changed-since": ["PUT {c}/events/abc123", 412, "conditionNotMet"],
  "not-the-organizer": [
    "PUT {c}/events/abc123",
    403,
    "forbiddenForNonOrganizer",
  ],
  "sync-expired": [
    "GET {c}/events?syncToken=made-up-sync-1",
    410,
    "fullSyncRequired",
  ],
};
/** Those that aren't an error Google answers a call with, each tried below. */
const OTHERWISE: Failure[] = [
  "access-ended",
  "wrong-secret",
  "slow",
  "answer-lost",
  "make-answer-lost",
  "done-then-down",
  "id-clash-missed",
  "answers-reset",
  "moves-work",
  "empty-page",
];

it("has a case here for every failure that can be set", () => {
  expect([...Object.keys(ANSWERS), ...OTHERWISE].sort()).toEqual(
    Object.keys(FAILURES["chapter-calendars"]).sort(),
  );
});

it("plays each failure as Google answers it, and changes nothing", async () => {
  const { call, make } = await as(ACCOUNT);
  const c = await make();
  await call(`POST ${c}/events`, event(GUEST));
  const { etag } = (await call(`GET ${c}/events/abc123`)).json;
  const before = await mocks.chapterCalendars.calendars();
  for (const [failure, [how, status, reason]] of Object.entries(ANSWERS)) {
    await mocks.setFailure("chapter-calendars", failure as Failure, {
      times: 1,
    });
    const isWrite = !how.startsWith("GET");
    const answer = await call(
      how.replace("{c}", c),
      how.startsWith("PUT") ? { ...event(GUEST), summary: "New" } : undefined,
      isWrite ? { "if-match": etag } : {},
    );
    expect(answer, failure).toMatchObject({ status, reason });
  }
  expect(await mocks.chapterCalendars.calendars()).toEqual(before);
});

it("refuses a new access token when access has ended or the secret is wrong", async () => {
  const { refresh_token } = await as(ACCOUNT);
  const refresh = () => trade({ grant_type: "refresh_token", refresh_token });
  await mocks.setFailure("chapter-calendars", "access-ended", { times: 1 });
  expect(await refresh()).toMatchObject({
    status: 400,
    error: "invalid_grant",
  });
  await mocks.setFailure("chapter-calendars", "wrong-secret", { times: 1 });
  expect(await refresh()).toMatchObject({
    status: 401,
    error: "invalid_client",
  });
  expect((await refresh()).status).toBe(200);
});

it("never answers, or loses an answer to a change it has made", async () => {
  const { call, make } = await as(ACCOUNT);
  const c = await make();
  await mocks.setFailure("chapter-calendars", "slow", { times: 1 });
  await expect(call(`GET ${c}`)).rejects.toThrow(/timeout/i);
  await mocks.setFailure("chapter-calendars", "answer-lost", { times: 1 });
  expect((await call(`GET ${c}`)).status).toBe(200);
  await expect(call(`POST ${c}/events`, event())).rejects.toThrow(
    "fetch failed",
  );
  expect((await call(`GET ${c}/events/abc123`)).json.summary).toBe("Mixer");
  await mocks.setFailure("chapter-calendars", "done-then-down", { times: 1 });
  // Nothing was done, so there's nothing to be down after.
  expect((await call(`PUT ${c}/events/zzzzz`, event())).status).toBe(404);
  expect(
    await call(`PUT ${c}/events/abc123`, { ...event(), summary: "Gala" }),
  ).toMatchObject({ status: 500, reason: "backendError" });
  expect((await call(`GET ${c}/events/abc123`)).json.summary).toBe("Gala");
  // Only making a calendar loses this one.
  await mocks.setFailure("chapter-calendars", "make-answer-lost", { times: 1 });
  expect((await call(`PATCH ${c}`, { summary: "Parties" })).status).toBe(200);
  await expect(make("Lost")).rejects.toThrow("fetch failed");
  expect(
    (await mocks.chapterCalendars.calendars()).map(({ name }) => name),
  ).toEqual(["Lost", "Parties"]);
});

it("emails only who each write says to, and tells a guest who's taken off", async () => {
  const { call, make } = await as(ACCOUNT);
  const c = await make();
  const put = (query: string, ...guests: string[]) =>
    call(`PUT ${c}/events/abc123${query}`, event(...guests));
  await call(`POST ${c}/events?sendUpdates=all`, event(GUEST));
  // Left out, the setting tells only people who don't use Google Calendar.
  await put("", GUEST, ELSEWHERE);
  await put("?sendUpdates=none", GUEST);
  await put("?sendUpdates=all");
  expect(await told()).toEqual([
    `${GUEST} invited`,
    `${ELSEWHERE} invited`,
    `${GUEST} cancelled`,
  ]);
});

it("makes a new version for a guest's answer, and resets answers or misses a taken ID when told to", async () => {
  const { call, make } = await as(ACCOUNT);
  const c = await make();
  await call(`POST ${c}/events`, event(GUEST));
  const read = async () => (await call(`GET ${c}/events/abc123`)).json;
  const { etag } = await read();
  const [{ id: calendarId }] = await mocks.chapterCalendars.calendars();
  await mocks.chapterCalendars.answerAs({
    calendarId,
    eventId: "abc123",
    email: GUEST.toUpperCase(),
    answer: "accepted",
  });
  const answered = await read();
  expect(answered.attendees[0].responseStatus).toBe("accepted");
  expect(
    (await call(`PUT ${c}/events/abc123`, event(GUEST), { "if-match": etag }))
      .status,
  ).toBe(412);

  await mocks.setFailure("chapter-calendars", "answers-reset", { times: 1 });
  await call(`PATCH ${c}/events/abc123`, { summary: "Party" });
  expect((await read()).attendees[0].responseStatus).toBe("needsAction");

  await mocks.setFailure("chapter-calendars", "id-clash-missed", { times: 1 });
  expect((await call(`POST ${c}/events`, event())).status).toBe(200);
  expect((await read()).summary).toBe("Party");
});

it("brings back a deleted event that's replaced, and moves one onto where a copy was", async () => {
  const { call, make } = await as(ACCOUNT);
  const [from, to] = [await make("From"), await make("To")];
  const on = async (c: string) =>
    (await call(`GET ${c}/events/abc123`)).json.status;
  for (const c of [from, to]) await call(`POST ${c}/events`, event(GUEST));
  await mocks.setFailure("chapter-calendars", "moves-work");
  const move = () =>
    call(
      `POST ${from}/events/abc123/move?destination=${to.slice("calendars/".length)}&sendUpdates=none`,
    );
  expect(await move()).toMatchObject({ status: 409, reason: "duplicate" });
  await call(`DELETE ${to}/events/abc123?sendUpdates=none`);
  expect((await move()).status).toBe(200);
  expect([await on(from), await on(to)]).toEqual(["cancelled", "confirmed"]);
  expect((await move()).status).toBe(404);
  await call(`PUT ${from}/events/abc123`, { ...event(), status: "cancelled" });
  expect(await on(from)).toBe("cancelled");
  await call(`PUT ${from}/events/abc123`, { ...event(), status: "confirmed" });
  expect(await on(from)).toBe("confirmed");
});

it("shows another account only what's public, and lets nobody write to someone else's", async () => {
  const mine = await as(ACCOUNT);
  const c = await mine.make();
  const other = await as("hq-files@example.test");
  expect((await other.call(`GET ${c}/events`)).status).toBe(404);
  const { id: calendarId } = (await mocks.chapterCalendars.calendars())[0]!;
  const file = async (id: string) =>
    (
      await mocks.fetch(
        `https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/public/basic.ics`,
      )
    ).status;
  expect(await file(calendarId)).toBe(404);

  await mine.call(`POST ${c}/acl`, {
    role: "reader",
    scope: { type: "default" },
  });
  expect(await file(calendarId)).toBe(200);
  expect((await other.call(`GET ${c}/events`)).json.accessRole).toBe("reader");
  expect((await mine.call(`GET ${c}/events`)).json.accessRole).toBe("owner");
  expect(await other.call(`POST ${c}/events`, event())).toMatchObject({
    status: 403,
    reason: "requiredAccessLevel",
  });
  const [open, closed] = await mocks.chapterCalendars.others();
  expect([await file(open!.id), await file(closed!.id)]).toEqual([200, 404]);
});

it("gives its lists page by page, empty first when told to, and refuses a sync token with a time", async () => {
  const { call, make } = await as(ACCOUNT);
  const c = await make();
  for (const id of ["aaaaa", "bbbbb", "ccccc"])
    await call(`POST ${c}/events`, { ...event(), id });
  await mocks.setFailure("chapter-calendars", "empty-page", { times: 1 });
  const seen: number[] = [];
  let page = (await call(`GET ${c}/events?maxResults=2`)).json;
  seen.push(page.items.length);
  while (page.nextPageToken) {
    expect(page.nextSyncToken).toBeUndefined();
    page = (
      await call(`GET ${c}/events?maxResults=2&pageToken=${page.nextPageToken}`)
    ).json;
    seen.push(page.items.length);
  }
  expect(seen).toEqual([0, 2, 1]);
  const later = addDays(now(), 60).toISOString();
  expect((await call(`GET ${c}/events?timeMin=${later}`)).json.items).toEqual(
    [],
  );
  expect(
    (
      await call(
        `GET ${c}/events?timeMin=${later}&syncToken=${page.nextSyncToken}`,
      )
    ).status,
  ).toBe(400);
  // What HQ asks a stopped account.
  expect((await call("GET calendars/primary/events?maxResults=1")).status).toBe(
    200,
  );
  await expect(call("GET users/me/calendarList")).rejects.toThrow(
    "The mock chapter calendar doesn't know",
  );
});
