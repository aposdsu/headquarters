// Acceptance tests for the mock of Google Calendar for the chapter's own
// calendars. These are Vitest integration tests (PGlite). HQ's own code talks to
// the mock the way it does on the dev site, through the one place its calls
// outside go, and any call that gets past it fails.
import { addDays } from "date-fns";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCalendar,
  deleteCalendar,
  readCalendarNow,
  shareCalendar,
  subscribeCalendar,
  unshareCalendar,
  updateCalendar,
} from "../../server/actions/calendars.ts";
import {
  cancelEvent,
  createEvent,
  updateEvent,
} from "../../server/actions/events.ts";
import { addGuest } from "../../server/actions/guests.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { now, pinClock, unpinClock } from "../../server/clock.ts";
import type { Database } from "../../server/db/index.ts";
import {
  admins,
  calendars,
  eventGuests,
  featureSwitches,
  members,
  subscribedCalendarEvents,
  terms,
} from "../../server/db/schema.ts";
import { clearSwitchCache } from "../../server/features/check.ts";
import { checkGoogleCalendars } from "../../server/google/calendar-sync.ts";
import {
  approvalUrl,
  finishApproval,
  RETURN_ADDRESS,
} from "../../server/google/approval.ts";
import { readGuestAnswers } from "../../server/guest-answers.ts";
import { handlers } from "../../server/jobs/handlers.ts";
import { processOutbox } from "../../server/jobs/outbox.ts";
import notAnswered from "../../server/mocks/answers/calendar/event-guest-has-not-answered.json";
import saidYes from "../../server/mocks/answers/calendar/event-guest-said-yes.json";
import whoCanRead from "../../server/mocks/answers/calendar/who-can-read-it.json";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const HQ = "http://localhost:3000";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
const ACCOUNT = "hq-calendar@example.test";
const GUEST = "riley@example.test";
const SAM = "sam@example.test";

const open: { close: () => Promise<void> }[] = [];
let network: ReturnType<typeof vi.fn> | undefined;
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearSwitchCache();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or the mock did may have reached the network.
  if (network) expect(network).not.toHaveBeenCalled();
});

const at = (id: string) => encodeURIComponent(id);
const day = (from: number) => addDays(now(), from).toISOString().slice(0, 10);
const googleIdOf = (eventId: string) => eventId.replaceAll("-", "");

/** HQ with its calendar account set from what the mock's consent page gave. */
async function world() {
  pinClock(new Date());
  const t = await createTestDb();
  open.push(t);
  const db: Database = t.db;
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  vi.stubEnv("BETTER_AUTH_SECRET", "made-up-better-auth-secret-for-tests");
  for (const [name, value] of Object.entries(
    mockSettings({ APP_MOCKS: "1", BETTER_AUTH_URL: HQ }),
  )) {
    vi.stubEnv(name, value);
  }
  // No job queue: the test delivers the outbox itself.
  vi.stubEnv("QSTASH_TOKEN", "");
  const mocks: Mocks = createMocks({
    db: () => db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  onHand.mocks = mocks;
  network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call left HQ.");
  });
  vi.stubGlobal("fetch", network);

  const client = {
    client_id: process.env.GOOGLE_INTERNAL_CLIENT_ID!,
    client_secret: process.env.GOOGLE_INTERNAL_CLIENT_SECRET!,
  };
  const token = async (form: Record<string, string>) => {
    const answer = await mocks.fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...form, ...client }).toString(),
    });
    expect(answer.status).toBe(200);
    return (await answer.json()) as {
      access_token: string;
      refresh_token?: string;
      scope: string;
    };
  };

  const query = new URL(
    approvalUrl({
      state: "made-up-state",
      clientId: client.client_id,
      account: "calendar",
      address: ACCOUNT,
    }),
  ).searchParams;
  const shown = await mocks.googleSignIn.consent(query);
  if ("stopped" in shown) throw new Error(shown.stopped.why);
  const back = new URL(
    await mocks.googleSignIn.decide(query, {
      decision: "allow",
      email: ACCOUNT,
      allowed: shown.permissions.map((p) => p.scope),
    }),
  );
  expect(back.origin + back.pathname).toBe(RETURN_ADDRESS);
  const approved = await finishApproval(
    {
      account: "calendar",
      address: ACCOUNT,
      code: back.searchParams.get("code")!,
      clientId: client.client_id,
      clientSecret: client.client_secret,
    },
    { fetch: mocks.fetch, env: process.env },
  );
  if (approved.kind !== "approved") throw new Error(approved.kind);
  vi.stubEnv(approved.setting, approved.value);
  const refreshToken = approved.value.slice(`${ACCOUNT}:`.length);

  await db.insert(terms).values({
    name: "This term",
    startsOn: day(-30),
    endsOn: day(150),
    isCurrent: true,
  });
  await db
    .insert(featureSwitches)
    .values(
      (
        [
          "requirements",
          "events",
          "guests",
          "month-calendar",
          "google-calendars",
          "subscribed-calendars",
          "calendar-sharing",
        ] as const
      ).map((name) => ({ name, state: "everyone" as const })),
    );
  clearSwitchCache();
  const [admin] = await db
    .insert(members)
    .values({
      firstName: "Ada",
      lastName: "Admin",
      email: "ada@example.test",
    })
    .returning({ id: members.id });
  await db.insert(admins).values({ memberId: admin!.id });
  const actor = { memberId: admin!.id };

  /** A request to the mock as HQ's calendar account, as HQ would send it. */
  const call = async (
    path: string,
    method = "GET",
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const { access_token } = await token({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    const answer = await mocks.fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${access_token}`,
        "content-type": "application/json",
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await answer.text();
    const json = text ? JSON.parse(text) : null;
    return {
      status: answer.status,
      reason: json?.error?.errors?.[0]?.reason as string | undefined,
      json,
    };
  };

  /** What QStash's delivery does: carry out every pending outbox row. */
  const deliver = () => processOutbox(db, handlers);
  /** Long enough that HQ tries again whatever it held back. */
  const nextDay = () => pinClock(addDays(now(), 1));

  const done = <T extends { ok: boolean }>(result: T) => {
    expect(result.ok, JSON.stringify(result)).toBe(true);
    return result as Extract<T, { ok: true }>;
  };

  /** A chapter calendar; with `only`, seen by those members alone. */
  const calendar = async (name: string, only?: string[]) => {
    const made = done(
      await createCalendar(db, actor, {
        name,
        ...(only && {
          audience: {
            kind: "custom" as const,
            accountTypeIds: [],
            groupIds: [],
            positionIds: [],
            memberIds: only,
          },
        }),
      }),
    );
    await deliver();
    return (made as unknown as { data: { id: string } }).data.id;
  };
  const googleCalendarOf = async (id: string) =>
    (await db.select().from(calendars).where(eq(calendars.id, id)))[0]!
      .googleCalendarId!;

  const requirement = async () => {
    const made = done(
      await createRequirement(db, actor, { name: "Service", kind: "hours" }),
    );
    await deliver();
    return (made as unknown as { data: { id: string } }).data.id;
  };
  const eventInput = (requirementId: string, over = {}) => ({
    title: "Beach cleanup",
    starts: `${day(14)}T14:00`,
    ends: `${day(14)}T16:00`,
    attendCredit: [{ requirementId, credit: "2h" }],
    ...over,
  });
  /** An event on a public calendar with one guest invited by email. */
  const eventWithGuest = async (over: { calendarId?: string } = {}) => {
    const requirementId = await requirement();
    const input = eventInput(requirementId, over);
    const made = done(await createEvent(db, actor, input));
    const id = (made as unknown as { data: { id: string } }).data.id;
    await deliver();
    done(
      await addGuest(db, actor, { eventId: id, name: "Riley", email: GUEST }),
    );
    await deliver();
    return { id, googleId: googleIdOf(id), input };
  };

  /** HQ's calendar of that Google ID, as the mock keeps it. */
  const inMock = async (googleCalendarId: string) =>
    (await mocks.chapterCalendars.calendars()).find(
      (c) => c.id === googleCalendarId,
    )!;
  /** The one calendar in the mock that holds the event, live. */
  const holding = async (googleEventId: string) => {
    const found = (await mocks.chapterCalendars.calendars()).filter((c) =>
      c.events.some((e) => e.id === googleEventId && !e.deleted),
    );
    expect(found).toHaveLength(1);
    const [on] = found;
    return { on: on!, event: on!.events.find((e) => e.id === googleEventId)! };
  };

  return {
    db,
    mocks,
    actor,
    call,
    deliver,
    nextDay,
    done,
    calendar,
    googleCalendarOf,
    eventInput,
    eventWithGuest,
    inMock,
    holding,
  };
}

const emailsTo = async (mocks: Mocks, to: string) =>
  (await mocks.chapterCalendars.emails()).filter((e) => e.to === to);

describe("the mock of the chapter's own calendars", () => {
  it("Confirm a calendar HQ makes for everyone can be read by anyone, and one for some members can't", async () => {
    const w = await world();
    const everyone = await w.googleCalendarOf(await w.calendar("Socials"));
    const limited = await w.googleCalendarOf(
      await w.calendar("Officers", [w.actor.memberId]),
    );

    expect(await w.inMock(everyone)).toMatchObject({
      name: "Socials",
      owner: ACCOUNT,
      state: "here",
      isPublic: true,
    });
    expect(await w.inMock(limited)).toMatchObject({
      name: "Officers",
      state: "here",
      isPublic: false,
    });
  });

  it("Confirm renaming and deleting a calendar in HQ reach the mock", async () => {
    const w = await world();
    const id = await w.calendar("Socials");
    const googleId = await w.googleCalendarOf(id);

    w.done(
      await updateCalendar(w.db, w.actor, { calendarId: id, name: "Parties" }),
    );
    await w.deliver();
    expect((await w.inMock(googleId)).name).toBe("Parties");

    w.done(await deleteCalendar(w.db, w.actor, { id }));
    await w.deliver();
    expect((await w.inMock(googleId)).state).toBe("deleted");
  });

  it("Confirm a deleted calendar answers 410 and HQ makes it again, while one HQ can't see or that never was answers 404", async () => {
    const w = await world();
    const gone = await w.calendar("Socials");
    const goneId = await w.googleCalendarOf(gone);
    const hiddenId = await w.googleCalendarOf(await w.calendar("Meetings"));
    await w.mocks.chapterCalendars.deleteCalendar(goneId);
    await w.mocks.chapterCalendars.hideCalendar(hiddenId, true);

    expect(await w.call(`/calendars/${at(goneId)}`)).toMatchObject({
      status: 410,
      reason: "deleted",
    });
    expect(await w.call(`/calendars/${at(hiddenId)}`)).toMatchObject({
      status: 404,
      reason: "notFound",
    });
    expect(
      (await w.call(`/calendars/${at("nobody@group.calendar.google.com")}`))
        .status,
    ).toBe(404);

    await checkGoogleCalendars(w.db);
    await w.deliver();
    const madeAgain = await w.googleCalendarOf(gone);
    expect(madeAgain).not.toBe(goneId);
    expect(await w.inMock(madeAgain)).toMatchObject({
      name: "Socials",
      state: "here",
    });
    // Only not found, the hidden one isn't replaced at once.
    expect(
      (await w.mocks.chapterCalendars.calendars()).filter(
        (c) => c.name === "Meetings",
      ),
    ).toEqual([expect.objectContaining({ id: hiddenId, state: "hidden" })]);
  });

  it("Confirm an old version in If-Match is refused and changes nothing, while a replacement without it drops the guests left out", async () => {
    const w = await world();
    const { googleId, input } = await w.eventWithGuest();
    const { on, event } = await w.holding(googleId);
    expect(event.title).toBe("Beach cleanup");
    expect(event.guests).toEqual([
      expect.objectContaining({ email: GUEST, answer: "needsAction" }),
    ]);
    expect(
      new Date(event.end).getTime() - new Date(event.start).getTime(),
    ).toBe(2 * 60 * 60 * 1000);
    expect(event.start.slice(0, 10)).toBe(input.starts.slice(0, 10));

    const path = `/calendars/${at(on.id)}/events/${googleId}`;
    const read = (await w.call(path)).json;
    const changed = await w.call(`${path}?sendUpdates=none`, "PUT", {
      ...read,
      summary: "Changed by someone else",
    });
    expect(changed.status).toBe(200);

    const replacement = {
      id: googleId,
      summary: "Replaced",
      start: read.start,
      end: read.end,
    };
    const stale = await w.call(`${path}?sendUpdates=none`, "PUT", replacement, {
      "if-match": read.etag,
    });
    expect(stale).toMatchObject({ status: 412, reason: "conditionNotMet" });
    expect((await w.holding(googleId)).event).toMatchObject({
      title: "Changed by someone else",
      guests: [expect.objectContaining({ email: GUEST })],
    });

    expect(
      (await w.call(`${path}?sendUpdates=none`, "PUT", replacement)).status,
    ).toBe(200);
    expect((await w.holding(googleId)).event).toMatchObject({
      title: "Replaced",
      guests: [],
    });
  });

  it("Confirm a taken event ID is refused, and a deleted event still reads as cancelled but is left out of lists and can't be deleted twice", async () => {
    const w = await world();
    const { googleId } = await w.eventWithGuest();
    const { on } = await w.holding(googleId);
    const events = `/calendars/${at(on.id)}/events`;
    const read = (await w.call(`${events}/${googleId}`)).json;

    const again = await w.call(`${events}?sendUpdates=none`, "POST", {
      id: googleId,
      summary: "A second one",
      start: read.start,
      end: read.end,
    });
    expect(again).toMatchObject({ status: 409, reason: "duplicate" });
    expect((await w.holding(googleId)).event.title).toBe("Beach cleanup");

    const remove = () =>
      w.call(`${events}/${googleId}?sendUpdates=none`, "DELETE");
    expect([200, 204]).toContain((await remove()).status);
    expect(await remove()).toMatchObject({ status: 410, reason: "deleted" });
    expect((await w.call(`${events}/${googleId}`)).json).toMatchObject({
      id: googleId,
      status: "cancelled",
    });
    expect((await w.call(events)).json.items).toEqual([]);
  });

  it("Confirm a guest is emailed once when invited, then for a change and a cancellation, and never for a write that tells nobody", async () => {
    const w = await world();
    const { id, googleId, input } = await w.eventWithGuest();
    const why = async () =>
      (await emailsTo(w.mocks, GUEST)).map((e) => e.why).reverse();
    expect(await emailsTo(w.mocks, GUEST)).toEqual([
      expect.objectContaining({
        why: "invited",
        title: "Beach cleanup",
        calendar: "Service",
        at: expect.any(Date),
      }),
    ]);

    // The daily check finds nothing to change.
    await checkGoogleCalendars(w.db);
    await w.deliver();
    expect(await why()).toEqual(["invited"]);

    const { on } = await w.holding(googleId);
    const path = `/calendars/${at(on.id)}/events/${googleId}`;
    const read = (await w.call(path)).json;
    expect(
      (
        await w.call(`${path}?sendUpdates=none`, "PUT", {
          ...read,
          location: "Told to nobody",
        })
      ).status,
    ).toBe(200);
    expect(await why()).toEqual(["invited"]);

    w.done(
      await updateEvent(w.db, w.actor, {
        ...input,
        id,
        title: "Park cleanup",
      }),
    );
    await w.deliver();
    expect(await why()).toEqual(["invited", "changed"]);

    w.nextDay();
    w.done(await cancelEvent(w.db, w.actor, { id, message: "Rain." }));
    await w.deliver();
    expect(await why()).toEqual(["invited", "changed", "cancelled"]);
  });

  it("Confirm HQ reads a guest's No from the mock, and a later change to the event keeps it", async () => {
    const w = await world();
    const { id, googleId, input } = await w.eventWithGuest();
    const { on } = await w.holding(googleId);
    await w.mocks.chapterCalendars.answerAs({
      calendarId: on.id,
      eventId: googleId,
      email: GUEST,
      answer: "declined",
    });

    await readGuestAnswers(w.db, id);
    const [guest] = await w.db
      .select()
      .from(eventGuests)
      .where(eq(eventGuests.eventId, id));
    expect(guest!.answer).toBe("no");

    w.nextDay();
    w.done(
      await updateEvent(w.db, w.actor, {
        ...input,
        id,
        title: "Park cleanup",
      }),
    );
    await w.deliver();
    expect((await w.holding(googleId)).event).toMatchObject({
      title: "Park cleanup",
      guests: [expect.objectContaining({ email: GUEST, answer: "declined" })],
    });
  });

  it("Confirm the mock refuses a move with only the permissions HQ asks for, and once moves work HQ moves an event with its guests and answers", async () => {
    const w = await world();
    const from = await w.googleCalendarOf(await w.calendar("Socials"));
    const fromHq = (
      await w.db
        .select()
        .from(calendars)
        .where(eq(calendars.googleCalendarId, from))
    )[0]!.id;
    const toHq = await w.calendar("Meetings");
    const to = await w.googleCalendarOf(toHq);
    const { id, googleId, input } = await w.eventWithGuest({
      calendarId: fromHq,
    });
    await w.mocks.chapterCalendars.answerAs({
      calendarId: from,
      eventId: googleId,
      email: GUEST,
      answer: "accepted",
    });

    const refused = await w.call(
      `/calendars/${at(from)}/events/${googleId}/move?destination=${at(to)}&sendUpdates=none`,
      "POST",
    );
    expect(refused).toMatchObject({
      status: 403,
      reason: "insufficientPermissions",
    });
    expect((await w.holding(googleId)).on.id).toBe(from);

    await w.mocks.setFailure("chapter-calendars", "moves-work");
    w.done(
      await updateEvent(w.db, w.actor, { ...input, id, calendarId: toHq }),
    );
    await w.deliver();

    const moved = await w.holding(googleId);
    expect(moved.on.id).toBe(to);
    expect(moved.event.guests).toEqual([
      expect.objectContaining({ email: GUEST, answer: "accepted" }),
    ]);
    const left = await w.call(`/calendars/${at(from)}/events/${googleId}`);
    expect(left.json).toMatchObject({ id: googleId, status: "cancelled" });
  });

  it("Confirm a person HQ shares a calendar with is put on its list and emailed, and stopping takes them off", async () => {
    const w = await world();
    const id = await w.calendar("Socials");
    const googleId = await w.googleCalendarOf(id);

    w.done(await shareCalendar(w.db, w.actor, { calendarId: id, email: SAM }));
    await w.deliver();
    expect((await w.inMock(googleId)).sharedWith).toContain(SAM);
    expect(await emailsTo(w.mocks, SAM)).toEqual([
      expect.objectContaining({ why: "shared", calendar: "Socials" }),
    ]);

    w.done(
      await unshareCalendar(w.db, w.actor, { calendarId: id, email: SAM }),
    );
    await w.deliver();
    expect((await w.inMock(googleId)).sharedWith).not.toContain(SAM);
  });

  it("Confirm at the use limit a change is refused while reads go on, and it goes through afterwards", async () => {
    const w = await world();
    const id = await w.calendar("Socials");
    const googleId = await w.googleCalendarOf(id);
    const path = `/calendars/${at(googleId)}`;
    await w.mocks.setFailure("chapter-calendars", "use-limit");

    expect(await w.call(path, "PATCH", { summary: "Refused" })).toMatchObject({
      status: 403,
      reason: "quotaExceeded",
    });
    expect((await w.call(path)).status).toBe(200);
    w.done(
      await updateCalendar(w.db, w.actor, { calendarId: id, name: "Parties" }),
    );
    await w.deliver();
    expect((await w.inMock(googleId)).name).toBe("Socials");

    await w.mocks.setFailure("chapter-calendars", null);
    w.nextDay();
    await w.deliver();
    expect((await w.inMock(googleId)).name).toBe("Parties");
  });

  it("Confirm a calendar is made though HQ never hears of it, so HQ's next try leaves two of that name", async () => {
    const w = await world();
    await w.mocks.setFailure("chapter-calendars", "make-answer-lost", {
      times: 1,
    });
    const named = async () =>
      (await w.mocks.chapterCalendars.calendars()).filter(
        (c) => c.name === "Socials",
      );

    const id = await w.calendar("Socials");
    expect(await named()).toHaveLength(1);
    const [row] = await w.db
      .select()
      .from(calendars)
      .where(eq(calendars.id, id));
    expect(row!.googleCalendarId).toBeNull();

    w.nextDay();
    await w.deliver();
    const both = await named();
    expect(both).toHaveLength(2);
    expect(both.map((c) => c.id)).toContain(await w.googleCalendarOf(id));
  }, 40_000);
});

describe("the mock of calendars other people share", () => {
  /** HQ subscribed to the public one of them, and read once. */
  async function subscribedWorld() {
    const w = await world();
    const others = await w.mocks.chapterCalendars.others();
    expect(others.map((c) => c.isPublic)).toEqual([true, false]);
    const theirs = others[0]!.id;
    await w.mocks.chapterCalendars.addToOthers(theirs, {
      title: "Regional mixer",
      start: addDays(now(), 3),
      end: addDays(now(), 4),
    });
    w.done(
      await subscribeCalendar(w.db, w.actor, {
        googleId: theirs,
        name: "Region",
        color: "blue",
      }),
    );
    await w.deliver();
    const row = async () =>
      (
        await w.db
          .select()
          .from(calendars)
          .where(eq(calendars.subscribedGoogleId, theirs))
      )[0]!;
    const copies = async () =>
      (await w.db.select().from(subscribedCalendarEvents)).map((e) => e.title);
    const readAgain = async () => {
      w.nextDay();
      w.done(
        await readCalendarNow(w.db, w.actor, { calendarId: (await row()).id }),
      );
      await w.deliver();
    };
    const added = async (title: string) =>
      (await w.mocks.chapterCalendars.others())[0]!.added.find(
        (e) => e.title === title,
      )!;
    return { ...w, theirs, row, copies, readAgain, added };
  }

  it("Confirm HQ reads a calendar someone else shares, and the sync token then gives only what changed", async () => {
    const w = await subscribedWorld();
    expect(await w.copies()).toContain("Regional mixer");
    expect((await w.row()).subscribedPublic).toBe(true);
    const token = (await w.row()).syncToken!;
    expect(token).toBeTruthy();

    const gone = await w.added("Regional mixer");
    await w.mocks.chapterCalendars.deleteFromOthers(w.theirs, gone.id);
    await w.mocks.chapterCalendars.addToOthers(w.theirs, {
      title: "Regional retreat",
      start: addDays(now(), 5),
      end: addDays(now(), 6),
    });
    const fresh = await w.added("Regional retreat");

    const changes = await w.call(
      `/calendars/${at(w.theirs)}/events?singleEvents=true&syncToken=${at(token)}`,
    );
    expect(changes.status).toBe(200);
    expect(
      (changes.json.items as { id: string }[]).map((e) => e.id).sort(),
    ).toEqual([gone.id, fresh.id].sort());

    await w.readAgain();
    expect(await w.copies()).toContain("Regional retreat");
    expect(await w.copies()).not.toContain("Regional mixer");
  });

  it("Confirm an expired sync token answers 410 and HQ reads everything again, and a calendar nobody shared is 404", async () => {
    const w = await subscribedWorld();
    const before = await w.copies();
    const token = (await w.row()).syncToken!;
    await w.mocks.setFailure("chapter-calendars", "sync-expired");

    expect(
      await w.call(
        `/calendars/${at(w.theirs)}/events?singleEvents=true&syncToken=${at(token)}`,
      ),
    ).toMatchObject({ status: 410, reason: "fullSyncRequired" });
    expect(before.length).toBeGreaterThan(2);
    // Only a read of everything can bring a lost copy back.
    await w.db.delete(subscribedCalendarEvents);
    await w.readAgain();
    // A day on, a date at either end of what HQ keeps may differ.
    expect((await w.copies()).length).toBeGreaterThanOrEqual(before.length - 2);
    expect(await w.copies()).toContain("Regional mixer");
    expect((await w.row()).readFailedAt).toBeNull();

    expect(
      (
        await w.call(
          `/calendars/${at("nobody@group.calendar.google.com")}/events`,
        )
      ).status,
    ).toBe(404);
  });
});

describe("the mock's answers and the examples the documentation shows", () => {
  /** The same field names, each holding the same kind of value. */
  const shapeOf = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(shapeOf)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, inner]) => [key, shapeOf(inner)]),
          )
        : typeof value;
  const names = (value: object) => Object.keys(value).sort();

  it("Confirm an event with a guest who hasn't answered, and then one who said yes, has the fields of the examples event-guest-has-not-answered.json and event-guest-said-yes.json", async () => {
    const w = await world();
    const { googleId } = await w.eventWithGuest();
    const { on } = await w.holding(googleId);
    const path = `/calendars/${at(on.id)}/events/${googleId}`;

    const before = await w.call(path);
    expect(before.status).toBe(200);
    const guest = before.json.attendees.find(
      (a: { email: string }) => a.email === GUEST,
    );
    expect(guest.responseStatus).toBe(notAnswered.attendees[0].responseStatus);
    expect(names(before.json)).toEqual(
      expect.arrayContaining(names(notAnswered)),
    );
    expect(shapeOf(guest)).toMatchObject(
      shapeOf(notAnswered.attendees[0]) as object,
    );
    expect(shapeOf({ ...before.json, attendees: [guest] })).toMatchObject(
      shapeOf(notAnswered) as object,
    );

    await w.mocks.chapterCalendars.answerAs({
      calendarId: on.id,
      eventId: googleId,
      email: GUEST,
      answer: "accepted",
    });
    const after = await w.call(path);
    const said = after.json.attendees.find(
      (a: { email: string }) => a.email === GUEST,
    );
    expect(said.responseStatus).toBe(saidYes.attendees[0].responseStatus);
    expect(shapeOf({ ...after.json, attendees: [said] })).toMatchObject(
      shapeOf(saidYes) as object,
    );
    // Only the guest's answer, and what that changes, differs between them.
    expect(names(saidYes)).toEqual(names(notAnswered));
  });

  it("Confirm the rules of who can read a calendar, as the mock answers them, have the fields of the example who-can-read-it.json", async () => {
    const w = await world();
    const id = await w.calendar("Socials");
    const googleId = await w.googleCalendarOf(id);
    w.done(
      await shareCalendar(w.db, w.actor, {
        calendarId: id,
        email: whoCanRead.items[1].scope.value,
      }),
    );
    await w.deliver();

    const listed = await w.call(`/calendars/${at(googleId)}/acl`);
    expect(listed.status).toBe(200);
    expect(names(listed.json)).toEqual(
      expect.arrayContaining(names(whoCanRead)),
    );
    for (const example of whoCanRead.items) {
      const found = listed.json.items.find(
        (rule: { id: string }) => rule.id === example.id,
      );
      expect(found, `no rule ${example.id}`).toBeDefined();
      expect(found).toMatchObject(example);
      expect(shapeOf(found)).toEqual(shapeOf(example));
    }
  });
});
