import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCalendar, deleteCalendar } from "@/server/actions/calendars.ts";
import {
  cancelEvent,
  createEvent,
  updateEvent,
} from "@/server/actions/events.ts";
import { connectGoogleAccount } from "@/server/actions/google-connection.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import {
  appName,
  CHAPTER_SETTING_DEFAULTS,
} from "@/server/chapter-settings.ts";
import { queueCalendarCreate } from "@/server/calendars.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  calendars,
  chapterSettings,
  eventGuests,
  events,
  featureSwitches,
  googleConnections,
  googleCopyWrites,
  googleEventCopies,
  members,
  notifications,
  outbox,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  checkGoogleCalendars,
  googleCalendarHandlers,
} from "@/server/google/calendar-sync.ts";
import { GOOGLE_ACCOUNTS } from "@/server/google/connect.ts";
import { readUpcomingGuestAnswers } from "@/server/guest-answers.ts";
import { loadGoogleStatus } from "@/server/google/status.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
import {
  allowMoving,
  createFakeCalendarApi,
} from "../acceptance/fake-google-calendar-api.ts";
import { createFakeQstash } from "../acceptance/fake-qstash.ts";
import { changeAudience } from "../support/calendar-audience.ts";
import { createTestDb } from "../support/db.ts";

// Where an event ends up in Google when a call fails, its answer is lost, or
// something else changes while Google is answering.

let t: Awaited<ReturnType<typeof createTestDb>>;
let api: ReturnType<typeof createFakeCalendarApi>;
let qstash: ReturnType<typeof createFakeQstash>;
let actor: { memberId: string };
let service: string;
let savedSwitches: string | undefined;

type Call = {
  method: string;
  /** After /calendar/v3, decoded. */
  path: string;
  body: Record<string, unknown> | null;
  /** Lets Google carry it out. */
  send: () => Promise<Response>;
};
/** What stands in for Google's answer; nothing lets the call through. */
type Meddle = (call: Call) => Promise<Response | void> | Response | void;
let meddle: Meddle | null;
/** An event on a calendar anyone can read, noted after every call. */
let watched: { ids: string[]; seen: string[] };

const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
};

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  api = createFakeCalendarApi();
  allowMoving(api);
  qstash = createFakeQstash();
  meddle = null;
  watched = { ids: [], seen: [] };
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member!.id });
  actor = { memberId: member!.id };
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db
    .insert(featureSwitches)
    .values(
      ["requirements", "events", "month-calendar", "google-calendars"].map(
        (name) => ({ name, state: "everyone" as const }),
      ),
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
  const r = await createRequirement(t.db, actor, {
    name: "Service",
    kind: "hours",
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  service = r.data.id;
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

const googleFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const send = () => api.fetch(input, init);
  const path = decodeURIComponent(
    new URL(String(input)).pathname.replace("/calendar/v3", ""),
  );
  const answer =
    (await meddle?.({
      method: init?.method ?? "GET",
      path,
      body: init?.body ? parsed(String(init.body)) : null,
      send,
    })) ?? (await send());
  for (const id of watched.ids)
    for (const c of api.calendars())
      if (c.events.has(googleId(id)) && isPublic(c.summary))
        watched.seen.push(`${id} on ${c.summary}`);
  return answer;
}) as typeof fetch;

function parsed(text: string) {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const deps = () => ({
  fetch: googleFetch,
  sleep: async () => {},
  env: { ...process.env, ...env },
  qstash,
});
const deliver = () => processOutbox(t.db, googleCalendarHandlers(deps()));
const left = async () =>
  (await t.db.select().from(outbox)).filter(
    (r) => !r.doneAt && r.kind.startsWith("google"),
  );
async function settle() {
  for (let i = 0; i < 8; i++) {
    await deliver();
    if (!(await left()).length) return;
  }
  expect(await left(), "work left in the outbox").toEqual([]);
}

const googleId = (id: string) => id.replaceAll("-", "");
const isPublic = (name: string) =>
  api.calendar(name)!.acl.some((rule) => rule.scope.type === "default");
const holders = (id: string) =>
  api
    .calendars()
    .filter((c) => c.events.has(googleId(id)))
    .map((c) => c.summary);
const failed = (status = 500) =>
  new Response(JSON.stringify({ error: { code: status } }), { status });

const everyone = { kind: "everyone" as const };
const onlyMe = () => ({
  kind: "custom" as const,
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
  memberIds: [actor.memberId],
});

async function calendar(name: string, audience: object) {
  const r = await createCalendar(t.db, actor, { name, audience });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}
async function share(calendarId: string, audience: object) {
  const r = await changeAudience(t.db, actor, { calendarId, audience });
  if (!r.ok) throw new Error(JSON.stringify(r));
}
const input = (calendarId: string | null, title = "Retreat") => ({
  title,
  starts: "2027-03-02T14:00",
  ends: "2027-03-02T16:00",
  attendCredit: [{ requirementId: service, credit: "2h" }],
  calendarId,
});
async function event(calendarId: string | null) {
  const r = await createEvent(t.db, actor, input(calendarId));
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}
async function edit(id: string, calendarId: string | null, title?: string) {
  const r = await updateEvent(t.db, actor, { ...input(calendarId, title), id });
  if (!r.ok) throw new Error(JSON.stringify(r));
}
// What HQ's own private calendar in Google is called.
const HQ = appName(CHAPTER_SETTING_DEFAULTS);
const titleOf = (id: string) => String(api.find(googleId(id))!.event.summary);

/** An event that came from another limited calendar, now on Board. */
async function onBoard() {
  const from = await calendar("From", onlyMe());
  const board = await calendar("Board", onlyMe());
  const id = await event(from);
  await settle();
  await edit(id, board);
  await settle();
  expect(holders(id)).toEqual(["Board"]);
  watched.ids = [id];
  return { id, board };
}

it("puts an event on a limited calendar only once Google has made it private", async () => {
  const board = await calendar("Board", everyone);
  await settle();
  await share(board, onlyMe());
  const id = await event(board);
  watched.ids = [id];
  meddle = ({ method, path }) =>
    method === "DELETE" && path.endsWith("/acl/default") ? failed() : undefined;
  await deliver();
  await deliver();
  expect(holders(id)).toEqual([]);

  meddle = null;
  await settle();
  expect(isPublic("Board")).toBe(false);
  expect(holders(id)).toEqual(["Board"]);
  expect(watched.seen).toEqual([]);
});

it("doesn't write to a limited calendar when Google won't say who it's shared with", async () => {
  const board = await calendar("Board", onlyMe());
  await settle();
  const id = await event(board);
  meddle = ({ method, path }) =>
    method === "GET" && path.endsWith("/acl") ? failed() : undefined;
  await deliver();
  expect(holders(id)).toEqual([]);

  meddle = null;
  await settle();
  expect(holders(id)).toEqual(["Board"]);
});

it("leaves one copy when the write after a move fails and the event moves again before the retry", async () => {
  const { id } = await onBoard();
  const open = await calendar("Open", everyone);
  const other = await calendar("Other", onlyMe());
  // HQ's own private calendar is there already.
  await edit(await event(other), open);
  await settle();
  await edit(id, other);
  let failing = true;
  meddle = ({ method, path }) =>
    failing && method === "PUT" && path.includes("/events/")
      ? failed()
      : undefined;
  await deliver();
  failing = false;

  await edit(id, open);
  await settle();
  expect(holders(id)).toEqual([HQ]);
  expect(watched.seen).toEqual([]);
});

it("finds a copy whose answer from Google was lost, and leaves one", async () => {
  const board = await calendar("Board", onlyMe());
  const other = await calendar("Other", onlyMe());
  await settle();
  const id = await event(board);
  let lost = false;
  meddle = async ({ method, path, send }) => {
    if (lost || method !== "POST" || !path.endsWith("/events")) return;
    lost = true;
    await send();
    return failed(400);
  };
  await deliver();
  expect(holders(id)).toEqual(["Board"]);

  await edit(id, other);
  await settle();
  expect(holders(id)).toEqual(["Other"]);
});

it("takes a copy HQ has no record of off a calendar before opening it", async () => {
  const { id, board } = await onBoard();
  const other = await calendar("Other", onlyMe());
  await settle();
  const copy = api.find(googleId(id))!.event;
  await edit(id, other);
  await settle();
  api.put(api.calendar("Board")!.id, copy);

  await share(board, everyone);
  await settle();
  expect(isPublic("Board")).toBe(true);
  expect(holders(id)).toEqual(["Other"]);
  expect(watched.seen).toEqual([]);
});

it("doesn't open a calendar while an event can't be taken off it", async () => {
  const { id, board } = await onBoard();
  await share(board, everyone);
  meddle = ({ method, path }) =>
    method === "POST" && path.endsWith("/move") ? failed() : undefined;
  await deliver();
  await deliver();
  expect(isPublic("Board")).toBe(false);

  meddle = null;
  await settle();
  expect(isPublic("Board")).toBe(true);
  expect(holders(id)).toEqual([HQ]);
  expect(watched.seen).toEqual([]);
});

it("doesn't open a calendar while an event is being written to it", async () => {
  const { id, board } = await onBoard();
  await edit(id, board, "Retreat, renamed");
  let during = false;
  meddle = async ({ method, path }) => {
    if (during || method !== "PUT" || !path.includes("/events/")) return;
    during = true;
    await share(board, everyone);
    await deliver();
  };
  await settle();
  expect(during).toBe(true);
  expect(isPublic("Board")).toBe(true);
  expect(holders(id)).toEqual([HQ]);
  expect(watched.seen).toEqual([]);
});

it("follows a change saved while Google was answering", async () => {
  const { id, board } = await onBoard();
  const open = await calendar("Open", everyone);
  await settle();
  await edit(id, board, "Retreat, renamed");
  let during = false;
  meddle = async ({ method, path }) => {
    if (during || method !== "GET" || !path.includes("/events/")) return;
    during = true;
    await edit(id, open);
    await deliver();
  };
  await settle();
  expect(during).toBe(true);
  expect(holders(id)).toEqual([HQ]);
  expect(watched.seen).toEqual([]);
});

it("removes a second copy in the daily check, once", async () => {
  const { id } = await onBoard();
  await calendar("Other", onlyMe());
  await settle();
  api.put(api.calendar("Other")!.id, api.find(googleId(id))!.event);

  await checkGoogleCalendars(t.db, deps());
  await settle();
  expect(holders(id)).toEqual(["Board"]);

  const before = api.changes().length;
  await checkGoogleCalendars(t.db, deps());
  await settle();
  expect(api.changes()).toHaveLength(before);
});

it("keeps an event where it is while HQ's own private calendar is missing from Google", async () => {
  const { id } = await onBoard();
  const open = await calendar("Open", everyone);
  const other = await event(await calendar("Third", onlyMe()));
  await settle();
  await edit(other, open);
  await settle();
  await api.fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(api.calendar(HQ)!.id)}`,
    { method: "DELETE" },
  );

  await edit(id, open);
  await deliver();
  expect(holders(id)).toEqual(["Board"]);

  // Google has to go on not finding it before it counts as deleted.
  for (const day of [10, 11, 12, 13]) {
    pinClock(new Date(Date.UTC(2027, 1, day, 20)));
    expect(holders(id)).toEqual(["Board"]);
    await checkGoogleCalendars(t.db, deps());
  }
  await settle();
  expect(holders(id)).toEqual([HQ]);
  expect(holders(other)).toEqual([HQ]);
  expect(watched.seen).toEqual([]);
});

it("notes a copy on a calendar Google can't find, and takes it off once it's found", async () => {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const board = await calendar("Board", onlyMe());
  const id = await event(open);
  await settle();
  const openId = api.calendar("Open")!.id;
  const cantFind: Meddle = ({ path }) =>
    path.startsWith(`/calendars/${openId}`)
      ? answer(404, "notFound")
      : undefined;
  meddle = cantFind;
  await edit(id, board);
  await settle();
  expect(holders(id).sort()).toEqual(["Board", "Open"]);
  const notes = () =>
    t.db
      .select({ on: googleCopyWrites.googleCalendarId })
      .from(googleCopyWrites)
      .where(eq(googleCopyWrites.eventId, id));
  expect(await notes()).toEqual([{ on: openId }]);
  const told = async () =>
    (await t.db.select().from(notifications)).filter(
      (n) => n.kind === "google-calendars-missing",
    );
  // It doesn't name the event.
  expect((await told()).map((n) => plainText(n.parts as TextPart[]))).toEqual([
    "HQ couldn't take an event off Open in Google, because it can't find that calendar there. People may still see the event on it. HQ takes it off if it finds the calendar again. Until then, compare Open in Google Calendar with HQ, and ask an admin to delete anything that shouldn't be there.",
  ]);

  // Another change while it's still missing keeps the note, and says no more.
  await edit(id, board, "Board dinner");
  await settle();
  expect(await notes()).toEqual([{ on: openId }]);
  expect(await told()).toHaveLength(1);

  meddle = null;
  await checkGoogleCalendars(t.db, deps());
  await settle();
  expect(holders(id)).toEqual(["Board"]);
  expect(await notes()).toEqual([]);
});

it("asks for a delivery once HQ's own private calendar is made, for the work that waited for it", async () => {
  const from = await calendar("From", onlyMe());
  const id = await event(from);
  await settle();
  // Too long ago for the new calendar to be filled with it.
  await t.db
    .update(events)
    .set({
      startsAt: new Date("2026-10-02T14:00:00Z"),
      endsAt: new Date("2026-10-02T16:00:00Z"),
    })
    .where(eq(events.id, id));
  const r = await deleteCalendar(t.db, actor, { id: from, moveTo: null });
  expect(r.ok).toBe(true);

  const asked = qstash.published.length;
  let deliveries = 0;
  do await deliver();
  while (qstash.published.length > asked + deliveries++ && deliveries < 6);
  expect(await left()).toEqual([]);
  expect(holders(id)).toEqual([HQ]);
});

it("hides the guest list with nothing else in the write, so a new time still reaches the guests", async () => {
  const open = await calendar("Open", everyone);
  const id = await event(open);
  await t.db
    .insert(eventGuests)
    .values({ eventId: id, name: "Sam", email: "sam@example.com" });
  await settle();
  delete api.find(googleId(id))!.event.guestsCanSeeOtherGuests;
  await checkGoogleCalendars(t.db, deps());
  const r = await updateEvent(t.db, actor, {
    ...input(open),
    id,
    starts: "2027-03-02T15:00",
    ends: "2027-03-02T17:00",
  });
  expect(r.ok).toBe(true);
  const from = api.changes().length;
  await settle();

  const writes = api.changes().slice(from);
  const quiet = writes.filter((c) => c.query.sendUpdates === "none");
  expect(quiet.map((c) => [c.method, c.body])).toEqual([
    ["PATCH", { guestsCanSeeOtherGuests: false }],
  ]);
  const told = writes.filter((c) => c.query.sendUpdates === "all");
  expect(told.at(-1)!.body!.start).toMatchObject({
    dateTime: "2027-03-02T15:00:00.000Z",
  });
});

/** What anyone could read of the event on a public calendar, after each call. */
function watchText(id: string) {
  const texts: string[] = [];
  const inner = meddle;
  meddle = async (call) => {
    const answer = (await inner?.(call)) ?? (await call.send());
    for (const c of api.calendars()) {
      const copy = c.events.get(googleId(id));
      if (copy && isPublic(c.summary)) texts.push(String(copy.summary));
    }
    return answer;
  };
  return texts;
}

it("puts an event on a public calendar with its new details, also when the write after the move fails", async () => {
  const { id } = await onBoard();
  watched.ids = [];
  const open = await calendar("Open", everyone);
  await settle();
  const r = await updateEvent(t.db, actor, {
    ...input(open, "Open house"),
    id,
    choseEveryone: true,
  });
  expect(r.ok).toBe(true);
  let moved = false;
  let failing = true;
  meddle = ({ method, path }) => {
    if (path.endsWith("/move")) moved = true;
    else if (failing && moved && method === "PUT") return failed();
  };
  const texts = watchText(id);
  await deliver();
  expect(holders(id)).toEqual(["Open"]);

  failing = false;
  await settle();
  expect(holders(id)).toEqual(["Open"]);
  expect(new Set(texts)).toEqual(new Set(["Open house"]));
});

it("keeps an event on its private calendar while its new details can't be written", async () => {
  const { id } = await onBoard();
  const open = await calendar("Open", everyone);
  await settle();
  const r = await updateEvent(t.db, actor, {
    ...input(open, "Open house"),
    id,
    choseEveryone: true,
  });
  expect(r.ok).toBe(true);
  meddle = ({ method, path }) =>
    method === "PUT" && path.includes("/events/") ? failed() : undefined;
  await deliver();
  expect(holders(id)).toEqual(["Board"]);
  expect(watched.seen).toEqual([]);

  meddle = null;
  watched.ids = [];
  await settle();
  expect(holders(id)).toEqual(["Open"]);
});

it("opens a calendar only once its events have their latest details", async () => {
  const board = await calendar("Board", onlyMe());
  const id = await event(board);
  await settle();
  await edit(id, board, "Open house");
  await share(board, everyone);
  let failing = true;
  meddle = ({ method, path }) =>
    failing && method === "PUT" && path.includes("/events/")
      ? failed()
      : undefined;
  const texts = watchText(id);
  await deliver();
  await deliver();
  expect(isPublic("Board")).toBe(false);

  failing = false;
  await settle();
  expect(isPublic("Board")).toBe(true);
  expect(new Set(texts)).toEqual(new Set(["Open house"]));
});

it("doesn't open a calendar while an earlier write to it is still on its way", async () => {
  const board = await calendar("Board", onlyMe());
  await settle();
  // Its first write there names no version for Google to check, so whenever it
  // lands it replaces what's there.
  const made = await createEvent(t.db, actor, input(board, "Draft title"));
  if (!made.ok) throw new Error(JSON.stringify(made));
  const { id } = made.data;
  // Google takes this write and answers only much later.
  let landLater: Call["send"] | null = null;
  meddle = ({ method, path, body, send }) => {
    if (landLater || method !== "PUT" || !path.includes("/events/")) return;
    expect(body!.summary).toBe("Draft title");
    landLater = send;
    throw new DOMException("No answer", "TimeoutError");
  };
  await deliver();
  expect(landLater).not.toBeNull();

  await edit(id, board, "Final title");
  await share(board, everyone);
  await deliver();
  await deliver();
  expect(isPublic("Board")).toBe(false);

  await landLater!();
  expect(titleOf(id)).toBe("Draft title");
  pinClock(new Date("2027-02-10T20:15:00Z"));
  const publicTitles: string[] = [];
  meddle = async ({ send }) => {
    const answer = await send();
    if (isPublic("Board")) publicTitles.push(titleOf(id));
    return answer;
  };
  await settle();
  expect(isPublic("Board")).toBe(true);
  expect(new Set(publicTitles)).toEqual(new Set(["Final title"]));
});

it("has Google refuse an older write that lands after a newer one", async () => {
  const board = await calendar("Board", onlyMe());
  const id = await event(board);
  await settle();
  await edit(id, board, "Draft title");
  let landLater: Call["send"] | null = null;
  meddle = ({ method, path, send }) => {
    if (landLater || method !== "PUT" || !path.includes("/events/")) return;
    landLater = send;
    throw new DOMException("No answer", "TimeoutError");
  };
  await deliver();
  expect(landLater).not.toBeNull();

  await edit(id, board, "Final title");
  await settle();
  expect(titleOf(id)).toBe("Final title");
  // It was for the version before the final one.
  expect((await landLater!()).status).toBe(412);
  expect(titleOf(id)).toBe("Final title");
});

it("holds the opening for a write that went to the calendar an event is leaving", async () => {
  const board = await calendar("Board", onlyMe());
  const open = await calendar("Open", everyone);
  const id = await event(board);
  await settle();
  const r = await updateEvent(t.db, actor, {
    ...input(open, "Draft title"),
    id,
    choseEveryone: true,
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  let lost = false;
  meddle = ({ method, path }) => {
    if (lost || method !== "PUT" || !path.includes("/events/")) return;
    lost = true;
    throw new DOMException("No answer", "TimeoutError");
  };
  await deliver();
  expect(lost).toBe(true);
  await share(board, everyone);
  await deliver();
  expect(isPublic("Board")).toBe(false);

  pinClock(new Date("2027-02-10T20:15:00Z"));
  await settle();
  expect(isPublic("Board")).toBe(true);
  expect(holders(id)).toEqual(["Open"]);
});

it("forgets what stopped a calendar from opening once it's limited, also when that's noted afterwards", async () => {
  const board = await calendar("Board", onlyMe());
  await settle();
  const heldBy = async () =>
    (await t.db.select().from(calendars).where(eq(calendars.id, board)))[0]!
      .openingHeldBy;
  await share(board, everyone);
  let limited = false;
  meddle = async ({ method, path }) => {
    if (method !== "POST" || !path.endsWith("/acl")) return;
    if (!limited) {
      limited = true;
      await share(board, onlyMe());
    }
    return failed(400);
  };
  await deliver();
  expect(limited).toBe(true);
  expect(await heldBy()).toBeNull();

  // One noted before that check was made goes when a new wait starts.
  await t.db
    .update(calendars)
    .set({ openingHeldBy: "google" })
    .where(eq(calendars.id, board));
  await share(board, everyone);
  expect(await heldBy()).toBeNull();
  await deliver();
  expect(await heldBy()).toBe("google");
});

// ---- leaving a public calendar when the move fails -------------------------------

const answer = (status: number, reason: string) =>
  new Response(
    JSON.stringify({ error: { code: status, errors: [{ reason }] } }),
    { status },
  );
const noAnswer = (): Response => {
  throw new DOMException("The operation timed out.", "TimeoutError");
};

/** The account as connected today: with the permissions the app asks for. */
async function connectedAsNow() {
  await saveGoogleConnection(
    t.db,
    {
      account: "calendar",
      email: "calendar@example.test",
      refreshToken: "calendar-refresh-token",
      scopes: GOOGLE_ACCOUNTS.calendar.scopes,
    },
    env,
  );
}

/**
 * Counts the calls that move an event, and answers the first `times` of them
 * with `failure` in place of Google. The rest go through.
 */
function onMoves(failure?: () => Response, times = Infinity) {
  const moves = { calls: 0 };
  meddle = ({ method, path }) => {
    if (method !== "POST" || !path.endsWith("/move")) return;
    moves.calls++;
    if (failure && moves.calls <= times) return failure();
  };
  return moves;
}

/**
 * An event with a guest, in Google on a calendar anyone can read, then moved in
 * HQ to one only some people can see. Nothing of the move has been delivered.
 */
async function goingPrivate() {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const board = await calendar("Board", onlyMe());
  const id = await event(open);
  await t.db
    .insert(eventGuests)
    .values({ eventId: id, name: "Sam", email: "sam@example.com" });
  await settle();
  expect(holders(id)).toEqual(["Open"]);
  expect(isPublic("Open")).toBe(true);
  expect(isPublic("Board")).toBe(false);
  const before = api.changes().length;
  await edit(id, board);
  /** What HQ changed in Google since the move was saved. */
  const since = () => api.changes().slice(before);
  return { id, since };
}

const missingAccess = async () =>
  (await loadGoogleStatus(t.db)).calendar.missingAccess;

/** Off the public calendar with no word to the guests, and invited anew on its own. */
function expectTakenOffAndWritten(
  id: string,
  since: () => ReturnType<typeof api.changes>,
) {
  expect(holders(id)).toEqual(["Board"]);
  const removals = since().filter((c) => c.method === "DELETE");
  expect(removals.length).toBeGreaterThan(0);
  for (const c of removals) expect(c.query.sendUpdates).toBe("none");
  const made = since().filter(
    (c) => c.method === "POST" && c.path.endsWith("/events"),
  );
  expect(made.map((c) => c.query.sendUpdates)).toEqual(["all"]);
}

it("takes an event off a public calendar in the same delivery when the account lacks the permission to move it", async () => {
  const { id, since } = await goingPrivate();
  api.grant(GOOGLE_ACCOUNTS.calendar.scopes);
  const moves = onMoves();

  await deliver();

  expect(moves.calls).toBe(1);
  expectTakenOffAndWritten(id, since);
  expect(await left()).toEqual([]);
});

it.each([
  ["403 forbidden", () => answer(403, "forbidden")],
  ["400", () => answer(400, "invalid")],
])(
  "takes an event off a public calendar in the same delivery when Google refuses the move with %s",
  async (_, refusal) => {
    const { id, since } = await goingPrivate();
    const moves = onMoves(refusal);

    await deliver();

    expect(moves.calls).toBe(1);
    expectTakenOffAndWritten(id, since);
    expect(await left()).toEqual([]);
    expect(await missingAccess()).toBe(false);
  },
);

// The client itself asks five times over a 500, so that many is one try.
it.each([
  ["a 403 quotaExceeded", () => answer(403, "quotaExceeded"), 1],
  ["a 500 to every ask", () => failed(500), 5],
  ["no answer", noAnswer, 1],
])(
  "tries a move once more after %s, and keeps the same event with its guest's answer",
  async (_, failure, asks) => {
    const { id, since } = await goingPrivate();
    api.guestAnswers(googleId(id), "sam@example.com", "accepted");
    const moves = onMoves(failure, asks);

    await settle();

    expect(moves.calls).toBe(asks + 1);
    expect(holders(id)).toEqual(["Board"]);
    expect(api.find(googleId(id))!.event.attendees).toEqual([
      expect.objectContaining({
        email: "sam@example.com",
        responseStatus: "accepted",
      }),
    ]);
    // Moved, not removed and made again.
    expect(since().filter((c) => c.method === "DELETE")).toEqual([]);
    expect(
      since().filter((c) => c.method === "POST" && c.path.endsWith("/events")),
    ).toEqual([]);
    expect(await missingAccess()).toBe(false);
  },
);

it.each([
  ["a 500", () => failed(500), 5],
  ["no answer", noAnswer, 1],
  ["a 429", () => answer(429, "rateLimitExceeded"), 5],
  ["a 403 rateLimitExceeded", () => answer(403, "rateLimitExceeded"), 5],
  [
    "a 403 userRateLimitExceeded",
    () => answer(403, "userRateLimitExceeded"),
    5,
  ],
  ["a 403 quotaExceeded", () => answer(403, "quotaExceeded"), 1],
])(
  "takes an event off a public calendar when the move fails twice with %s, without asking to reconnect",
  async (_, failure, asks) => {
    const { id, since } = await goingPrivate();
    const moves = onMoves(failure);

    await deliver();
    expect(await missingAccess()).toBe(false);
    await settle();

    expect(moves.calls).toBe(2 * asks);
    expectTakenOffAndWritten(id, since);
    expect(await missingAccess()).toBe(false);
  },
);

it("keeps at taking an event off a public calendar until a later delivery manages it", async () => {
  const { id } = await goingPrivate();
  let removable = false;
  meddle = ({ method, path }) => {
    if (method === "POST" && path.endsWith("/move"))
      return answer(403, "forbidden");
    if (!removable && method === "DELETE" && path.includes("/events/"))
      return failed();
  };

  await deliver();
  expect(holders(id)).toEqual(["Open"]);
  expect((await left()).length).toBeGreaterThan(0);

  removable = true;
  await deliver();
  expect(holders(id)).toEqual(["Board"]);
  expect(await left()).toEqual([]);
});

it.each(["lacks the permission", "answers 403 forbidden"])(
  "leaves an event where it was, waiting, when a move between two limited calendars is refused because the account %s",
  async (why) => {
    await connectedAsNow();
    const { id } = await onBoard();
    const other = await calendar("Other", onlyMe());
    await settle();
    const before = api.changes().length;
    await edit(id, other);
    if (why === "lacks the permission")
      api.grant(GOOGLE_ACCOUNTS.calendar.scopes);
    const moves = onMoves(
      why === "answers 403 forbidden"
        ? () => answer(403, "forbidden")
        : undefined,
    );

    await deliver();
    await deliver();

    expect(moves.calls).toBeGreaterThan(0);
    expect(holders(id)).toEqual(["Board"]);
    expect((await left()).length).toBeGreaterThan(0);
    expect(
      api
        .changes()
        .slice(before)
        .filter((c) => c.method === "DELETE"),
    ).toEqual([]);
  },
);

// ---- leaving a public calendar when the new calendar can't be made --------------

/**
 * Counts the calls that make a calendar, and answers the first `times` of them
 * with `failure` in place of Google. The rest go through.
 */
function onMakes(failure?: () => Response, times = Infinity) {
  const makes = { calls: 0 };
  meddle = ({ method, path }) => {
    if (method !== "POST" || path !== "/calendars") return;
    makes.calls++;
    if (failure && makes.calls <= times) return failure();
  };
  return makes;
}

/** Delivers until one delivery has asked Google to make a calendar, and stops there. */
async function deliverUntilAsked(makes: { calls: number }) {
  for (let i = 0; i < 4 && !makes.calls; i++) await deliver();
  expect(makes.calls, "nothing asked for the calendar").toBeGreaterThan(0);
}

/**
 * The two kinds of limited calendar an event can be bound for: one someone made
 * and chose for it, and HQ's own private one, which takes an event that has
 * been on a limited calendar and is now on one for everyone.
 */
const BOUND_FOR = [
  "a calendar someone chose",
  "HQ's own private calendar",
] as const;

/**
 * An event with a guest, in Google on a calendar anyone can read, then changed
 * so that it belongs on a limited calendar that isn't in Google yet. Nothing of
 * the change has been delivered.
 */
async function boundFor(kind: (typeof BOUND_FOR)[number]) {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const chosen = kind === "a calendar someone chose";
  // Passing through this one is what keeps the event off public calendars.
  const passed = chosen ? null : await calendar("Passed", onlyMe());
  const id = await event(open);
  await t.db
    .insert(eventGuests)
    .values({ eventId: id, name: "Sam", email: "sam@example.com" });
  await settle();
  expect(holders(id)).toEqual(["Open"]);
  expect(isPublic("Open")).toBe(true);
  const before = api.changes().length;
  if (passed) {
    await edit(id, passed);
    await edit(id, open);
  } else await edit(id, await calendar("Board", onlyMe()));
  const name = chosen ? "Board" : HQ;
  expect(api.calendar(name), "the calendar isn't made yet").toBeUndefined();
  const since = () => api.changes().slice(before);
  return { id, name, since };
}

const made = (name: string) =>
  api.calendars().filter((c) => c.summary === name);
const removalsIn = (changes: ReturnType<typeof api.changes>) =>
  changes.filter((c) => c.method === "DELETE" && c.path.includes("/events/"));
const eventsMadeIn = (changes: ReturnType<typeof api.changes>) =>
  changes.filter((c) => c.method === "POST" && c.path.endsWith("/events"));

/** Off the public calendar, unannounced, and not in Google anywhere while its calendar isn't. */
async function expectTakenOff(
  id: string,
  since: () => ReturnType<typeof api.changes>,
) {
  expect(holders(id)).toEqual([]);
  const removals = removalsIn(since());
  expect(removals.length).toBeGreaterThan(0);
  for (const c of removals) expect(c.query.sendUpdates).toBe("none");
  expect((await left()).length).toBeGreaterThan(0);
}

/** Google makes the calendar at last: the event goes there, once. */
async function expectWrittenOnceMade(
  id: string,
  name: string,
  since: () => ReturnType<typeof api.changes>,
) {
  meddle = null;
  await settle();
  expect(made(name)).toHaveLength(1);
  expect(holders(id)).toEqual([name]);
  expect(eventsMadeIn(since()).map((c) => c.query.sendUpdates)).toEqual([
    "all",
  ]);
}

describe.each(BOUND_FOR)("an event bound for %s", (kind) => {
  it.each([
    ["403 forbidden", "forbidden"],
    ["a missing permission", "insufficientPermissions"],
  ])(
    "leaves the public calendar in the delivery that Google refuses to make it with %s",
    async (_, reason) => {
      const { id, name, since } = await boundFor(kind);
      const makes = onMakes(() => answer(403, reason));

      await deliverUntilAsked(makes);

      expect(makes.calls).toBe(1);
      await expectTakenOff(id, since);
      await expectWrittenOnceMade(id, name, since);
    },
  );

  // The client itself asks five times over a 429, so that many is one try.
  it.each([
    ["a 429", () => answer(429, "rateLimitExceeded"), 5],
    ["a 403 quotaExceeded", () => answer(403, "quotaExceeded"), 1],
    ["no answer", noAnswer, 1],
  ])(
    "leaves the public calendar in the delivery where making it fails with %s",
    async (_, failure, asks) => {
      const { id, name, since } = await boundFor(kind);
      const makes = onMakes(failure);

      await deliverUntilAsked(makes);

      expect(makes.calls).toBe(asks);
      await expectTakenOff(id, since);
      // Trying again, and failing again, changes nothing more.
      const changes = since().length;
      await deliver();
      expect(makes.calls).toBe(2 * asks);
      expect(since()).toHaveLength(changes);
      await expectWrittenOnceMade(id, name, since);
    },
  );

  it("stays for one delivery when Google answers 500, which is asked once, and leaves in the next", async () => {
    const { id, name, since } = await boundFor(kind);
    const makes = onMakes(() => failed(500));

    await deliverUntilAsked(makes);
    expect(makes.calls).toBe(1);
    expect(holders(id)).toEqual(["Open"]);

    await deliver();
    expect(makes.calls).toBe(2);
    await expectTakenOff(id, since);
    await expectWrittenOnceMade(id, name, since);
  });

  it("goes straight to it when Google is back after one 500", async () => {
    const { id, name } = await boundFor(kind);
    await deliverUntilAsked(onMakes(() => failed(500), 1));
    await settle();
    expect(holders(id)).toEqual([name]);
    expect(made(name)).toHaveLength(1);
  });

  it("leaves the public calendar in its own first delivery when making it had already failed", async () => {
    await connectedAsNow();
    const open = await calendar("Open", everyone);
    const chosen = kind === "a calendar someone chose";
    const passed = chosen ? null : await calendar("Passed", onlyMe());
    const id = await event(open);
    const first = chosen ? null : await event(open);
    await settle();
    const makes = onMakes(() => failed(500));
    const board = passed ? null : await calendar("Board", onlyMe());
    // Another event sends HQ to make its private calendar.
    if (passed) {
      await edit(first!, passed);
      await edit(first!, open);
    }
    await deliverUntilAsked(makes);
    expect(holders(id)).toEqual(["Open"]);

    if (passed) {
      await edit(id, passed);
      await edit(id, open);
    } else await edit(id, board);
    await deliver();

    expect(holders(id)).toEqual([]);
    expect((await left()).length).toBeGreaterThan(0);
  });

  it("is still taken off the public calendar by a later delivery when taking it off fails at first", async () => {
    const { id, name, since } = await boundFor(kind);
    let removable = false;
    let asked = 0;
    meddle = ({ method, path }) => {
      if (method === "POST" && path === "/calendars") {
        asked++;
        return answer(403, "forbidden");
      }
      if (!removable && method === "DELETE" && path.includes("/events/"))
        return failed();
    };

    for (let i = 0; i < 4 && !asked; i++) await deliver();
    expect(holders(id)).toEqual(["Open"]);
    expect((await left()).length).toBeGreaterThan(0);

    removable = true;
    await deliver();
    await expectTakenOff(id, since);
    await expectWrittenOnceMade(id, name, since);
  });

  it("is moved there with its guest's answer when Google makes it at once", async () => {
    const { id, name, since } = await boundFor(kind);
    api.guestAnswers(googleId(id), "sam@example.com", "accepted");
    const makes = onMakes();

    await deliver();
    // Until making it has been tried, the event stays where it is.
    if (!makes.calls) expect(holders(id)).toEqual(["Open"]);
    await settle();

    expect(made(name)).toHaveLength(1);
    expect(holders(id)).toEqual([name]);
    expect(api.find(googleId(id))!.event.attendees).toEqual([
      expect.objectContaining({ responseStatus: "accepted" }),
    ]);
    expect(removalsIn(since())).toEqual([]);
  });

  it("still tells its guests it's off when it was cancelled before the calendar could be made", async () => {
    const { id, since } = await boundFor(kind);
    const r = await cancelEvent(t.db, actor, { id, applyTo: "this" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    onMakes(() => answer(403, "forbidden"));

    for (let i = 0; i < 3; i++) await deliver();

    expect(holders(id)).toEqual([]);
    const removals = removalsIn(since());
    expect(removals.length).toBeGreaterThan(0);
    for (const c of removals) expect(c.query.sendUpdates).toBe("all");
  });
});

it("tries once, and leaves the event where it is, when a calendar for everyone can't be made", async () => {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const id = await event(open);
  await settle();
  await edit(id, await calendar("Also open", everyone));
  const makes = onMakes(() => failed(500));

  await deliverUntilAsked(makes);

  // A 500 can come after it was made, so Google is asked once.
  expect(makes.calls).toBe(1);
  expect(holders(id)).toEqual(["Open"]);
  expect((await left()).length).toBeGreaterThan(0);
});

// ---- nothing of a limited event stays on a public calendar -----------------------

/** The calendars anyone can read, as Google has them, that hold the event. */
const publicHolders = (id: string) =>
  api
    .calendars()
    .filter(
      (c) =>
        c.events.has(googleId(id)) &&
        c.acl.some((rule) => rule.scope.type === "default"),
    )
    .map((c) => c.summary);

/** Something done to a calendar in Google itself, behind HQ's back. */
async function inGoogle(name: string, path: string, init: RequestInit) {
  const id = encodeURIComponent(api.calendar(name)!.id);
  const response = await api.fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${id}${path}`,
    init,
  );
  expect(response.ok).toBe(true);
}
const openInGoogle = (name: string) =>
  inGoogle(name, "/acl", {
    method: "POST",
    body: JSON.stringify({ role: "reader", scope: { type: "default" } }),
  });

const refuseMoves: Meddle = ({ method, path }) =>
  method === "POST" && path.endsWith("/move")
    ? answer(403, "forbidden")
    : undefined;

it("takes every limited event off a deleted public calendar in one delivery, though Google refuses the first move", async () => {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const passed = await calendar("Passed", onlyMe());
  // HQ's own private calendar is in Google already.
  const earlier = await event(open);
  await edit(earlier, passed);
  await edit(earlier, open);
  await settle();
  expect(holders(earlier)).toEqual([HQ]);
  // The one that may stay public comes first, so its move is tried first.
  const stays = await event(open);
  const limited = [await event(open), await event(open)];
  await settle();
  for (const id of [stays, ...limited]) expect(holders(id)).toEqual(["Open"]);
  expect(isPublic("Service")).toBe(true);
  for (const id of limited)
    await t.db
      .update(events)
      .set({ keepOffPublic: true })
      .where(eq(events.id, id));

  const r = await deleteCalendar(t.db, actor, { id: open, moveTo: null });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  meddle = refuseMoves;
  await deliver();

  for (const id of limited) expect(holders(id)).not.toContain("Open");
  expect(holders(stays)).toEqual(["Open"]);
  expect((await left()).length).toBeGreaterThan(0);

  meddle = null;
  await settle();
  expect(holders(stays)).toEqual(["Service"]);
  for (const id of limited) expect(holders(id)).toEqual([HQ]);
});

/** Three events on `from` in Google that belong on Board now, with only making Board left to do. */
async function boundForUnmadeBoard(from: string) {
  const ids = [await event(from), await event(from), await event(from)];
  await settle();
  const board = await calendar("Board", onlyMe());
  await settle();
  await t.db.update(events).set({ calendarId: board });
  await t.db
    .update(calendars)
    .set({ googleCalendarId: null })
    .where(eq(calendars.id, board));
  await queueCalendarCreate(t.db, board, "again");
  return ids;
}
const isMaking = ({ method, path }: Call) =>
  method === "POST" && path === "/calendars";
const isTakingOff = ({ method, path }: Call) =>
  method === "DELETE" && path.includes("/events/");

it("takes every event off the public calendar when their limited calendar can't be made, though the first can't be taken off yet", async () => {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const ids = await boundForUnmadeBoard(open);
  // HQ isn't sure one of them is there: Google's answer was lost.
  const [stuck, , unsure] = ids;
  await t.db
    .delete(googleEventCopies)
    .where(eq(googleEventCopies.eventId, unsure!));
  await t.db
    .insert(googleCopyWrites)
    .values({ eventId: unsure!, googleCalendarId: api.calendar("Open")!.id });
  meddle = (call) =>
    isMaking(call) ||
    (isTakingOff(call) && call.path.endsWith(`/events/${googleId(stuck!)}`))
      ? answer(403, "forbidden")
      : undefined;
  await deliver();
  expect(ids.map(publicHolders)).toEqual([["Open"], [], []]);
  expect((await left()).length).toBeGreaterThan(0);

  meddle = (call) => (isMaking(call) ? answer(403, "forbidden") : undefined);
  await deliver();
  expect(ids.map(publicHolders)).toEqual([[], [], []]);
});

it("asks for another try soon when an event can't be taken off, though making its calendar only waits for a permission", async () => {
  await connectedAsNow();
  const ids = await boundForUnmadeBoard(await calendar("Open", everyone));
  let tried = 0;
  meddle = (call) => {
    if (isMaking(call)) return answer(403, "insufficientPermissions");
    if (!isTakingOff(call)) return;
    tried++;
    return noAnswer();
  };
  expect(await deliver()).toMatchObject({ failed: 1 });
  // Google is down, so the others aren't tried in this delivery.
  expect(tried).toBe(1);

  meddle = (call) =>
    isMaking(call) ? answer(403, "insufficientPermissions") : undefined;
  // Nothing is left on the public calendar, so now it only waits.
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(ids.map(publicHolders)).toEqual([[], [], []]);
  expect((await left()).length).toBeGreaterThan(0);
});

it("asks for another try soon when one event of a deleted calendar can't be taken off, though the one before it only waits for a permission", async () => {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const passed = await calendar("Passed", onlyMe());
  // HQ's own private calendar is in Google already.
  const earlier = await event(open);
  await edit(earlier, passed);
  await edit(earlier, open);
  await settle();
  const stays = await event(open);
  const limited = await event(open);
  await settle();
  await t.db
    .update(events)
    .set({ keepOffPublic: true })
    .where(eq(events.id, limited));
  expect(
    (await deleteCalendar(t.db, actor, { id: open, moveTo: null })).ok,
  ).toBe(true);
  const lacksPermission: Meddle = ({ method, path }) =>
    method === "POST" && path.endsWith("/move")
      ? answer(403, "insufficientPermissions")
      : undefined;
  meddle = (call) => (isTakingOff(call) ? noAnswer() : lacksPermission(call));
  expect(await deliver()).toMatchObject({ failed: 1 });

  meddle = lacksPermission;
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(publicHolders(limited)).toEqual([]);
  expect(holders(stays)).toEqual(["Open"]);
});

it("counts as a failure when one event is refused, though the one before it only met Google's limit", async () => {
  await connectedAsNow();
  const board = await calendar("Board", onlyMe());
  const other = await calendar("Other", onlyMe());
  await event(board);
  await event(board);
  await settle();
  expect(
    (await deleteCalendar(t.db, actor, { id: board, moveTo: other })).ok,
  ).toBe(true);
  let writes = 0;
  meddle = ({ method }) => {
    if (method === "GET") return;
    return ++writes === 1 ? answer(403, "quotaExceeded") : failed(400);
  };
  await deliver();
  expect(writes).toBeGreaterThan(1);
  const row = (await left()).find((r) => r.kind === "google-calendar-delete")!;
  expect(row).toMatchObject({ failures: 1, waiting: false });
  expect(row.lastError).toContain("Google answered 400.");
});

it("carries on in the next delivery with a deleted calendar's events when this one runs out of time", async () => {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const ids = [await event(open), await event(open)];
  await settle();
  expect(
    (await deleteCalendar(t.db, actor, { id: open, moveTo: null })).ok,
  ).toBe(true);
  // The first move takes until the time is up.
  meddle = ({ method, path }) => {
    if (method === "POST" && path.endsWith("/move"))
      pinClock(new Date("2027-02-10T20:05:00Z"));
  };
  expect(await deliverFor(60_000)).toMatchObject({ failed: 0, more: true });
  expect(ids.map(holders).sort()).toEqual([["Open"], ["Service"]]);

  await settle();
  expect(ids.map(holders)).toEqual([["Service"], ["Service"]]);
});

/** Events of a deleted public calendar, each bound for a limited place or a public one, with only that left to do. */
async function onDeletedCalendar(where: ("limited" | "public")[]) {
  await connectedAsNow();
  const open = await calendar("Open", everyone);
  const passed = await calendar("Passed", onlyMe());
  // HQ's own private calendar is in Google already.
  const earlier = await event(open);
  await edit(earlier, passed);
  await edit(earlier, open);
  await settle();
  const ids: string[] = [];
  while (ids.length < where.length) ids.push(await event(open));
  await settle();
  for (const [i, id] of ids.entries())
    if (where[i] === "limited")
      await t.db
        .update(events)
        .set({ keepOffPublic: true })
        .where(eq(events.id, id));
  for (const id of ids) expect(holders(id)).toEqual(["Open"]);
  expect(
    (await deleteCalendar(t.db, actor, { id: open, moveTo: null })).ok,
  ).toBe(true);
  expect(await left()).toHaveLength(1);
  return ids;
}

/** Each move takes until the delivery's time is up. `refused` moves are answered with `reason`. */
function slowMoves(refused: string[], reason: string) {
  let at = new Date("2027-02-10T20:00:00Z").getTime();
  meddle = ({ method, path }) => {
    if (method !== "POST" || !path.endsWith("/move")) return;
    at += 5 * 60_000;
    pinClock(new Date(at));
    if (refused.some((id) => path.includes(googleId(id))))
      return answer(403, reason);
  };
}

const deliverFor = (limitMs: number) =>
  processOutbox(t.db, googleCalendarHandlers(deps()), { limitMs });

/** Delivers for as long as a delivery asks for another, as QStash would. */
async function deliverWhileAsked() {
  for (let n = 1; n <= 12; n++) {
    const { more } = await deliverFor(60_000);
    if (!more) return n;
  }
  throw new Error("It never stops asking for another delivery.");
}

describe.each(["insufficientPermissions", "forbidden"])(
  "when Google refuses moves as %s and time runs out after each",
  (reason) => {
    it("takes a limited event off a deleted public calendar though a refused one comes before it", async () => {
      const ids = await onDeletedCalendar(["public", "limited"]);
      slowMoves(ids, reason);
      // There's time for only one of them, so the limited one goes first.
      await deliverFor(60_000);
      expect(publicHolders(ids[1]!)).toEqual([]);
      await deliverWhileAsked();
      expect(publicHolders(ids[1]!)).toEqual([]);
      expect(holders(ids[0]!)).toEqual(["Open"]);
    });

    it("takes every limited event off, with several refused in a row", async () => {
      const ids = await onDeletedCalendar([
        "public",
        "public",
        "limited",
        "limited",
        "limited",
      ]);
      slowMoves(ids, reason);
      await deliverWhileAsked();
      expect(ids.slice(2).map(publicHolders)).toEqual([[], [], []]);
    });

    it("reaches the last event past several refused ones, then stops asking", async () => {
      const ids = await onDeletedCalendar([
        "public",
        "public",
        "public",
        "public",
      ]);
      const last = ids.at(-1)!;
      slowMoves(ids.slice(0, -1), reason);
      await deliverWhileAsked();
      expect(holders(last)).toEqual(["Service"]);
      expect((await left()).length).toBeGreaterThan(0);
    });
  },
);

it("asks Google once whether a calendar is public, however many events have to leave it, and stops while Google is down", async () => {
  await connectedAsNow();
  // Only Google has it as public.
  const ids = await boundForUnmadeBoard(await calendar("Old", onlyMe()));
  await openInGoogle("Old");
  let asked = 0;
  let tried = 0;
  let down = true;
  meddle = (call) => {
    if (isMaking(call)) return answer(403, "forbidden");
    if (isTakingOff(call)) tried++;
    if (call.method !== "GET" || !call.path.endsWith("/acl")) return;
    asked++;
    return down ? noAnswer() : undefined;
  };
  await deliver();
  expect([asked, tried]).toEqual([1, 0]);
  expect(ids.map(publicHolders)).toEqual([["Old"], ["Old"], ["Old"]]);

  down = false;
  asked = 0;
  await deliver();
  expect([asked, tried]).toEqual([1, 3]);
  expect(ids.map(publicHolders)).toEqual([[], [], []]);
});

it("takes an event off the public calendar when its limited calendar was deleted in Google", async () => {
  const { id } = await goingPrivate();
  await inGoogle("Board", "", { method: "DELETE" });

  await deliver();

  expect(publicHolders(id)).toEqual([]);
});

it("takes an event off the public calendar when Google won't make its limited calendar private", async () => {
  const { id } = await goingPrivate();
  await openInGoogle("Board");
  meddle = ({ method, path }) =>
    method === "DELETE" && path.endsWith("/acl/default")
      ? answer(403, "forbidden")
      : undefined;

  await deliver();

  // Its own calendar is still public in Google, so it isn't written there either.
  expect(publicHolders(id)).toEqual([]);
});

it("takes an event off a calendar only HQ has as public when Google refuses the move", async () => {
  const { id } = await goingPrivate();
  await inGoogle("Open", "/acl/default", { method: "DELETE" });
  meddle = refuseMoves;

  await deliver();

  expect(holders(id)).toEqual(["Board"]);
});

it("takes an event off a calendar only Google has as public when Google refuses the move", async () => {
  await connectedAsNow();
  const stale = await calendar("Stale", onlyMe());
  const board = await calendar("Board", onlyMe());
  const id = await event(stale);
  await settle();
  expect(holders(id)).toEqual(["Stale"]);
  await openInGoogle("Stale");
  await edit(id, board);
  meddle = refuseMoves;

  await deliver();

  expect(holders(id)).toEqual(["Board"]);
});

it.each(["a calendar that's there", ...BOUND_FOR])(
  "takes nothing off, and calls Google for nothing, while the connection is broken and an event is bound for %s",
  async (kind) => {
    const { id } =
      kind === "a calendar that's there"
        ? await goingPrivate()
        : await boundFor(kind as (typeof BOUND_FOR)[number]);
    await t.db.update(googleConnections).set({ brokenAt: new Date() });
    let calls = 0;
    meddle = () => void calls++;

    await deliver();
    await deliver();

    expect(calls).toBe(0);
    expect(holders(id)).toEqual(["Open"]);
    expect((await left()).length).toBeGreaterThan(0);
  },
);

// ---- a missing permission is reported once, and asks for a reconnect -------------

/** Errors reported for want of a permission, among all that reach `errors`. */
function reports() {
  const captured: Error[] = [];
  return {
    errors: {
      captureException: (e: unknown) => void captured.push(e as Error),
    },
    count: () => captured.filter((e) => /permission/i.test(e.message)).length,
  };
}

async function connectAgain() {
  await t.db
    .insert(chapterSettings)
    .values({ name: "calendarEmail", value: "calendar@example.test" })
    .onConflictDoNothing();
  const r = await connectGoogleAccount(t.db, actor, {
    account: "calendar",
    email: "calendar@example.test",
    refreshToken: "calendar-refresh-token-2",
    scopes: GOOGLE_ACCOUNTS.calendar.scopes,
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

/** Events with a guest, in Google on a public calendar, and a limited one to move them to. */
async function onOpen(count: number) {
  await connectedAsNow();
  await t.db
    .insert(featureSwitches)
    .values({ name: "guests", state: "everyone" });
  clearSwitchCache();
  const open = await calendar("Open", everyone);
  const board = await calendar("Board", onlyMe());
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = await event(open);
    await t.db
      .insert(eventGuests)
      .values({ eventId: id, name: "Sam", email: "sam@example.com" });
    ids.push(id);
  }
  await settle();
  return { ids, board };
}

const delivering = (errors: ReturnType<typeof reports>["errors"]) =>
  processOutbox(t.db, googleCalendarHandlers({ ...deps(), errors }));

/** The daily read of guests' answers, a few days before the events. */
async function readAnswers(errors: ReturnType<typeof reports>["errors"]) {
  pinClock(new Date("2027-02-25T20:00:00Z"));
  await readUpcomingGuestAnswers({ ...deps(), errors })({
    db: t.db,
    qstash,
  });
}

const refuseReads: Meddle = ({ method, path }) =>
  method === "GET" && path.includes("/events/")
    ? answer(403, "insufficientPermissions")
    : undefined;

it("reports a move refused for want of a permission once until the account is connected again, though nothing is left waiting", async () => {
  const { ids, board } = await onOpen(3);
  const seen = reports();
  api.grant(GOOGLE_ACCOUNTS.calendar.scopes);
  expect(await missingAccess()).toBe(false);

  await edit(ids[0]!, board);
  await delivering(seen.errors);
  expect(await left()).toEqual([]);
  expect(seen.count()).toBe(1);
  expect(await missingAccess()).toBe(true);

  await edit(ids[1]!, board);
  await delivering(seen.errors);
  expect(seen.count()).toBe(1);

  await connectAgain();
  expect(await missingAccess()).toBe(false);
  await edit(ids[2]!, board);
  await delivering(seen.errors);
  expect(seen.count()).toBe(2);
  expect(await missingAccess()).toBe(true);
});

it("reports a refused daily read of guests' answers once until the account is connected again", async () => {
  await onOpen(2);
  const seen = reports();
  meddle = refuseReads;

  await readAnswers(seen.errors);
  expect(seen.count()).toBe(1);
  expect(await missingAccess()).toBe(true);
  await readAnswers(seen.errors);
  expect(seen.count()).toBe(1);

  await connectAgain();
  expect(await missingAccess()).toBe(false);
  await readAnswers(seen.errors);
  expect(seen.count()).toBe(2);
});

it("reports a missing permission once for the account, whatever kind of work is refused", async () => {
  const { ids, board } = await onOpen(2);
  const seen = reports();
  api.grant(GOOGLE_ACCOUNTS.calendar.scopes);
  await edit(ids[0]!, board);
  await delivering(seen.errors);
  expect(seen.count()).toBe(1);

  meddle = refuseReads;
  await readAnswers(seen.errors);
  expect(seen.count()).toBe(1);
});
