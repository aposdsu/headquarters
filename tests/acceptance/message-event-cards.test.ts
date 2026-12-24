// Acceptance tests for events shared in a chat, server side (Vitest + PGlite):
// what a card is told, who is told nothing, where the member stands and in which
// order, what an event overlaps, which events can be shared, and whether
// everyone in the chat may see one. The cards themselves are in
// message-event-cards.spec.ts.
//
// The interface these tests build to:
//   GET /api/messages/events?ids=<id>,<id>     up to 10; lines of JSON: first
//       { events: SharedEvent[] }, without the ones the member may not see, then,
//       only when there is one, { overlaps: { <id>: <title> } }
//   GET /api/messages/events?upcoming=1        { events: { id, title, when, place }[] }
//   POST /api/messages/events { event, chat }   { everyone: boolean }, about the
//       people HQ has in that chat now; 404 to a member who isn't one of them,
//       as for a chat that never was
//   lib/messages/shared-event.ts               SharedEvent
//   server/event-standing.ts                   memberStanding, firstStanding
//   app/(app)/(shell)/messages/event-cards/address.ts
//       eventIn(text, origin) -> { id, address } | null
import { symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SharedEvent } from "@/lib/messages/shared-event";
import { createFakeGoogleCalendar } from "./fake-google-calendar";

const held = vi.hoisted(() => ({
  db: null as unknown,
  memberId: null as string | null,
}));
vi.mock("@/server/db", () => ({ getDb: () => held.db }));
// Only a request can ask it, and what it does has tests of its own.
vi.mock("@/server/features/page", () => ({ requireFeature: async () => {} }));
vi.mock("@/server/request", async () => {
  const { loadAccess } = await import("@/server/permissions/check");
  return {
    getRequestAccess: async () =>
      held.memberId &&
      loadAccess(held.db as Parameters<typeof loadAccess>[0], held.memberId),
  };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

const ORIGIN = "https://hq.example.test";
const SECRET = "test-secret-for-calendar-0123456789abcdef0123456789";
// 12:00 PM Pacific on Wednesday, March 10, 2027.
const NOW = new Date("2027-03-10T20:00:00Z");
const MADE_UP = "11111111-2222-4333-8444-555555555555";

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const open: Opened[] = [];
beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", "");
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "client");
  vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "secret");
  // With no messages service, making and changing a chat queues nothing for one.
  vi.stubEnv("MESSAGES_URL", "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  (await load("server/clock.ts")).unpinClock();
  (await load("server/features/check.ts")).clearSwitchCache();
  held.memberId = null;
  while (open.length) await open.pop()!.close();
});

async function world() {
  (await load("server/clock.ts")).pinClock(NOW);
  const s = await load("server/db/schema.ts");
  const t: Opened = await (await load("tests/support/db.ts")).createTestDb();
  open.push(t);
  const { db } = t;
  held.db = db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await db
    .insert(s.featureSwitches)
    .values(
      [
        "messages",
        "events",
        "requirements",
        "waiting-list",
        "calendar-reading",
      ].map((name) => ({ name, state: "everyone" })),
    );
  const turn = async (name: string, state: "off" | "everyone") => {
    await db
      .update(s.featureSwitches)
      .set({ state })
      .where(eq(s.featureSwitches.name, name));
    (await load("server/features/check.ts")).clearSwitchCache();
  };
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = async () => {
    const userId = `user-${++n}`;
    await db.insert(s.accounts).values({
      id: userId,
      name: `Person ${n}`,
      email: `person${n}@example.test`,
    });
    const made = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
      accountId: userId,
    });
    return { ...made, userId };
  };
  const board = await insert(s.groups, { name: "Service committee" });
  const seat = await insert(s.positions, { groupId: board.id, name: "Chair" });
  /** Someone in the Service committee, whom a narrowed event is for. */
  const inCommittee = async () => {
    const m = await member();
    await insert(s.positionHolders, {
      positionId: seat.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const service = await insert(s.requirements, {
    name: "Service",
    kind: "hours",
    color: "purple",
  });
  const meetings = await insert(s.requirements, {
    name: "Chapter meetings",
    kind: "count",
    color: "blue",
  });
  const only = {
    accountTypeIds: [],
    groupIds: [board.id],
    positionIds: [],
    memberIds: [],
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const event = async (over: Record<string, any> = {}) =>
    (
      await insert(s.events, {
        title: "Beach cleanup",
        startsAt: new Date("2027-03-18T21:00:00Z"),
        endsAt: new Date("2027-03-19T00:00:00Z"),
        locations: [{ text: "De Anza Cove", note: null }],
        description: "",
        ...over,
      })
    ).id;
  const signUp = (eventId: string, memberId: string) =>
    insert(s.eventSignUps, { eventId, memberId });
  const wait = (
    eventId: string,
    memberId: string,
    joinedAt: string,
    holdUntil: Date | null = null,
  ) =>
    insert(s.eventWaitlist, {
      eventId,
      memberId,
      joinedAt: new Date(joinedAt),
      ...(holdUntil && { offeredAt: NOW, holdUntil }),
    });

  const { chatPeople, makeChat } = await load("server/messages/chats.ts");
  /** A chat with these people in it, the first having started it. */
  const chat = async (...people: { id: string }[]) => {
    const id = crypto.randomUUID();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.transaction((tx: any) =>
      makeChat(tx, {
        id,
        kind: people.length === 2 ? "direct" : "group",
        name: null,
        startedBy: people[0]!.id,
        memberIds: people.map((one) => one.id),
      }),
    );
    return id;
  };
  /** Takes someone out of a chat: by their own leaving, or by someone else. */
  const takeOut = async (
    chatId: string,
    who: { id: string },
    how: "left" | "removed",
    by: { id: string },
  ) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.transaction((tx: any) =>
      chatPeople(tx, chatId, {
        remove: { memberIds: [who.id], how },
        by: by.id,
      }),
    );
  };

  const route = await load("app/api/messages/events/route.ts");
  const get = async (who: { id: string } | null, query: string) => {
    held.memberId = who?.id ?? null;
    return (await route.GET(
      new Request(`${ORIGIN}/api/messages/events?${query}`),
    )) as Response;
  };
  const answer = async (who: { id: string }, ids: string[]) => {
    const response = await get(who, `ids=${ids.join(",")}`);
    expect(response.status).toBe(200);
    const text = await response.text();
    const lines = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    return {
      text,
      events: lines[0].events as SharedEvent[],
      overlaps: (lines[1]?.overlaps ?? {}) as Record<string, string>,
    };
  };
  const card = async (who: { id: string }, id: string) =>
    (await answer(who, [id])).events[0];
  const post = async (
    who: { id: string },
    body: unknown,
    origin: string | null = ORIGIN,
  ) => {
    held.memberId = who.id;
    return (await route.POST(
      new Request(`${ORIGIN}/api/messages/events`, {
        method: "POST",
        headers: {
          host: new URL(ORIGIN).host,
          ...(origin && { origin }),
        },
        body: JSON.stringify(body),
      }),
    )) as Response;
  };
  return {
    db,
    s,
    insert,
    turn,
    member,
    inCommittee,
    only,
    service,
    meetings,
    event,
    signUp,
    wait,
    chat,
    takeOut,
    get,
    answer,
    card,
    post,
  };
}

describe("what a card is told", () => {
  it("Confirm it has the title, date, time, place, spots and what it counts for", async () => {
    const w = await world();
    const me = await w.member();
    const id = await w.event({ attendanceLimit: 20 });
    await w.insert(w.s.eventCredits, {
      eventId: id,
      requirementId: w.service.id,
      kind: "attending",
      amount: 180,
      position: 0,
    });
    await w.signUp(id, (await w.member()).id);
    await w.insert(w.s.eventGuests, { eventId: id, name: "A guest" });
    expect(await w.card(me, id)).toEqual({
      id,
      title: "Beach cleanup",
      when: "Thu, Mar 18 · 2:00–5:00 PM",
      place: "De Anza Cove",
      spots: { taken: 2, limit: 20 },
      counts: "Service · 3 hours",
      standing: { is: "can-sign-up" },
    });
  });

  it("Confirm each kind of time, place and count is said as designed", async () => {
    const w = await world();
    const me = await w.member();
    const across = await w.event({
      startsAt: new Date("2027-03-20T16:00:00Z"),
      endsAt: new Date("2027-03-20T19:00:00Z"),
      locations: [],
    });
    const days = await w.event({
      startsAt: new Date("2027-03-27T16:00:00Z"),
      endsAt: new Date("2027-03-29T00:00:00Z"),
      locations: [
        { text: "https://sdsu.zoom.us/j/123456", note: null },
        { text: "Student Union", note: null },
      ],
    });
    await w.insert(w.s.eventCredits, {
      eventId: days,
      requirementId: w.meetings.id,
      kind: "attending",
      amount: 1,
      position: 0,
    });
    const allDay = await w.event({
      startsAt: new Date("2027-03-20T07:00:00Z"),
      endsAt: new Date("2027-03-21T07:00:00Z"),
      allDay: true,
    });
    expect(await w.card(me, across)).toMatchObject({
      when: "Sat, Mar 20 · 9:00 AM–12:00 PM",
      place: null,
      counts: null,
      spots: { taken: 0, limit: null },
    });
    expect(await w.card(me, days)).toMatchObject({
      when: "Sat, Mar 27, 9:00 AM to Sun, Mar 28, 5:00 PM",
      place: "Zoom +1 more",
      counts: "Chapter meetings · 1",
    });
    expect(await w.card(me, allDay)).toMatchObject({
      when: "Sat, Mar 20 · All day",
    });
  });

  it("Confirm a changed event is told as it is now", async () => {
    const w = await world();
    const me = await w.member();
    const id = await w.event();
    await w.card(me, id);
    await w.db
      .update(w.s.events)
      .set({ title: "Bay cleanup", cancelledAt: NOW })
      .where(eq(w.s.events.id, id));
    expect(await w.card(me, id)).toMatchObject({
      title: "Bay cleanup",
      standing: { is: "cancelled" },
    });
  });

  it("Confirm 10 are read with no more database reads than 1, and 11 are refused", async () => {
    const w = await world();
    const me = await w.member();
    const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push(await w.event());
    const client = w.db.$client;
    const query = vi.spyOn(client, "query");
    const reads = async (some: string[]) => {
      query.mockClear();
      expect((await w.answer(me, some)).events).toHaveLength(some.length);
      return query.mock.calls.length;
    };
    await reads(ids.slice(0, 1));
    const one = await reads(ids.slice(0, 1));
    expect(one).toBeGreaterThan(0);
    expect(await reads(ids.slice(0, 10))).toBe(one);
    expect((await w.get(me, `ids=${ids.join(",")}`)).status).toBe(400);
  });
});

describe("who is told nothing", () => {
  it("Confirm an event that's hidden from them, deleted, waiting for approval or made up all get the same answer", async () => {
    const w = await world();
    const me = await w.member();
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    const hidden = await w.event({ title: "Secret dinner", whoCanSee: w.only });
    const deleted = await w.event({ title: "Secret dinner" });
    await w.db.delete(w.s.events).where(eq(w.s.events.id, deleted));
    const suggested = await w.event({
      title: "Secret dinner",
      suggestionState: "waiting",
      suggestedByMemberId: me.id,
    });
    const nothing = (await w.answer(me, [MADE_UP])).text;
    expect(nothing).toBe('{"events":[]}\n');
    for (const id of [hidden, deleted, suggested, "not-an-id"])
      expect((await w.answer(me, [id])).text, id).toBe(nothing);
    // One waiting for approval has no card for those who could approve it.
    expect((await w.answer(admin, [suggested])).text).toBe(nothing);

    const seen = await w.event();
    const mixed = await w.answer(me, [hidden, seen, MADE_UP]);
    expect(mixed.events.map((e) => e.id)).toEqual([seen]);
    expect(mixed.text).not.toContain(hidden);
    expect(mixed.text).not.toContain("Secret");
  });

  it("Confirm someone the event is for sees it", async () => {
    const w = await world();
    const them = await w.inCommittee();
    const id = await w.event({ whoCanSee: w.only });
    expect(await w.card(them, id)).toMatchObject({ title: "Beach cleanup" });
  });

  it("Confirm with events off there's no card and nothing to share, and with messages off or signed out there's no answer", async () => {
    const w = await world();
    const me = await w.member();
    const id = await w.event();
    const chat = await w.chat(me, await w.member());
    const sharing = { event: id, chat };
    expect((await w.post(me, sharing)).status).toBe(200);
    await w.turn("events", "off");
    expect((await w.answer(me, [id])).events).toEqual([]);
    expect(await (await w.get(me, "upcoming=1")).json()).toEqual({
      events: [],
    });
    await w.turn("events", "everyone");
    await w.turn("messages", "off");
    expect((await w.get(me, `ids=${id}`)).status).toBe(404);
    expect((await w.get(me, "upcoming=1")).status).toBe(404);
    expect((await w.post(me, sharing)).status).toBe(404);
    expect((await w.get(null, `ids=${id}`)).status).toBe(401);
  });
});

describe("where the member stands", () => {
  it("Confirm each state is told, and the first that applies wins", async () => {
    const w = await world();
    const me = await w.member();
    const others = [await w.member(), await w.member(), await w.member()];
    const past = {
      startsAt: new Date("2027-03-09T21:00:00Z"),
      endsAt: new Date("2027-03-10T00:00:00Z"),
    };
    const later = { signUpsOpenAt: new Date("2027-03-17T00:00:00Z") };
    const locked = { signUpsLockAt: new Date("2027-03-10T19:00:00Z") };
    const some = { whoCanSignUp: w.only };
    const standing = async (
      over: Record<string, unknown>,
      then?: (id: string) => Promise<unknown>,
    ) => {
      const id = await w.event(over);
      await then?.(id);
      return (await w.card(me, id))!.standing;
    };
    const mine = (id: string) => w.signUp(id, me.id);
    const taken = (id: string) => w.signUp(id, others[0]!.id);

    // Each has everything after it in the order as well, wherever both can be.
    expect(
      await standing({ ...past, ...some, ...locked, cancelledAt: NOW }, mine),
    ).toEqual({ is: "cancelled" });
    expect(await standing({ ...past, ...some, ...locked })).toEqual({
      is: "over",
    });
    expect(await standing({ ...some, ...later })).toEqual({
      is: "not-for-you",
    });
    expect(await standing({ ...some }, mine)).toEqual({ is: "signed-up" });
    // Narrowed while they were on the list: a held spot stays theirs, and a
    // place in line is kept but no longer counted out to them.
    expect(
      await standing({ ...some, ...later, attendanceLimit: 2 }, async (id) => {
        await taken(id);
        await w.wait(
          id,
          me.id,
          "2027-03-09T20:00:00Z",
          new Date("2027-03-11T00:00:00Z"),
        );
      }),
    ).toEqual({ is: "held" });
    expect(
      await standing({ ...some, ...later, attendanceLimit: 2 }, (id) =>
        w.wait(id, me.id, "2027-03-09T20:00:00Z"),
      ),
    ).toEqual({ is: "not-for-you", inLine: true });
    // A place comes before when sign-ups open: someone can be added early, or
    // the opening moved later.
    expect(await standing({ ...later }, mine)).toEqual({ is: "signed-up" });
    expect(
      await standing({ ...later, attendanceLimit: 2 }, async (id) => {
        await taken(id);
        await w.wait(
          id,
          me.id,
          "2027-03-09T20:00:00Z",
          new Date("2027-03-11T00:00:00Z"),
        );
      }),
    ).toEqual({ is: "held" });
    // In line before then they're told when it opens, and nothing about room,
    // though a spot is free.
    expect(
      await standing({ ...later, attendanceLimit: 2 }, (id) =>
        w.wait(id, me.id, "2027-03-09T20:00:00Z"),
      ),
    ).toEqual({ is: "waiting", place: 1, opens: "Tue, Mar 16 at 5:00 PM" });
    expect(
      await standing({ ...later, attendanceLimit: 1 }, async (id) => {
        await taken(id);
        await w.wait(id, others[1]!.id, "2027-03-08T20:00:00Z");
        await w.wait(id, me.id, "2027-03-09T20:00:00Z");
      }),
    ).toEqual({ is: "waiting", place: 2, opens: "Tue, Mar 16 at 5:00 PM" });
    expect(await standing({ ...later })).toEqual({
      is: "not-open",
      opens: "Tue, Mar 16 at 5:00 PM",
    });
    expect(await standing({ ...locked }, mine)).toEqual({ is: "signed-up" });
    expect(await standing({ ...locked, attendanceLimit: 1 }, taken)).toEqual({
      is: "locked",
    });
    expect(
      await standing({ attendanceLimit: 2 }, async (id) => {
        await taken(id);
        await w.wait(
          id,
          me.id,
          "2027-03-09T20:00:00Z",
          new Date("2027-03-11T00:00:00Z"),
        );
      }),
    ).toEqual({ is: "held" });
    expect(
      await standing({ attendanceLimit: 1 }, async (id) => {
        await taken(id);
        await w.wait(id, others[1]!.id, "2027-03-08T20:00:00Z");
        await w.wait(id, me.id, "2027-03-09T20:00:00Z");
      }),
    ).toEqual({ is: "waiting", place: 2 });
    expect(await standing({ attendanceLimit: 1 }, taken)).toEqual({
      is: "full",
      hasWaitlist: true,
    });
    expect(await standing({ attendanceLimit: 2 }, taken)).toEqual({
      is: "can-sign-up",
    });
  });

  it("Confirm someone in line is told there's room only when a spot is free and they may sign up", async () => {
    const w = await world();
    const me = await w.member();
    const [first, second] = [await w.member(), await w.member()];
    const inLine = async (
      over: Record<string, unknown>,
      then?: (id: string) => Promise<unknown>,
    ) => {
      const id = await w.event({ attendanceLimit: 2, ...over });
      await w.signUp(id, first.id);
      await then?.(id);
      await w.wait(id, me.id, "2027-03-09T20:00:00Z");
      return (await w.card(me, id))!.standing;
    };

    expect(await inLine({})).toEqual({ is: "waiting", place: 1, room: true });
    // Room is told whatever their place in line.
    expect(
      await inLine({}, (id) => w.wait(id, second.id, "2027-03-08T20:00:00Z")),
    ).toEqual({ is: "waiting", place: 2, room: true });
    // Full, so there's nothing to say about room.
    expect(await inLine({ attendanceLimit: 1 })).toEqual({
      is: "waiting",
      place: 1,
    });
    // The last spot is held for someone else, so it isn't free.
    expect(
      await inLine({}, (id) =>
        w.wait(
          id,
          second.id,
          "2027-03-08T20:00:00Z",
          new Date("2027-03-11T00:00:00Z"),
        ),
      ),
    ).toEqual({ is: "waiting", place: 2 });
    // They see it, but only the committee may sign up.
    expect(await inLine({ whoCanSignUp: w.only })).toEqual({
      is: "not-for-you",
      inLine: true,
    });
  });

  it("Confirm the earlier of two states wins where both are true", async () => {
    const w = await world();
    const me = await w.member();
    const other = await w.member();
    const locked = { signUpsLockAt: new Date("2027-03-10T19:00:00Z") };
    const later = { signUpsOpenAt: new Date("2027-03-17T00:00:00Z") };
    const full = async (over: Record<string, unknown>, who = other) => {
      const id = await w.event({ attendanceLimit: 1, ...over });
      await w.signUp(id, who.id);
      return id;
    };
    const is = async (id: string) => (await w.card(me, id))!.standing.is;

    expect(await is(await full({}, me))).toBe("signed-up");
    expect(await is(await full(later))).toBe("not-open");

    const held = await w.event({ attendanceLimit: 2, ...locked });
    await w.signUp(held, other.id);
    await w.wait(
      held,
      me.id,
      "2027-03-09T20:00:00Z",
      new Date("2027-03-11T00:00:00Z"),
    );
    expect(await is(held)).toBe("locked");

    const waiting = await full(locked);
    await w.wait(waiting, me.id, "2027-03-09T20:00:00Z");
    expect(await is(waiting)).toBe("locked");
  });

  it("Confirm a full event offers no waiting list while waiting lists are off", async () => {
    const w = await world();
    const me = await w.member();
    const id = await w.event({ attendanceLimit: 1 });
    await w.signUp(id, (await w.member()).id);
    await w.turn("waiting-list", "off");
    expect((await w.card(me, id))!.standing).toEqual({
      is: "full",
      hasWaitlist: false,
    });
  });
});

describe("what it overlaps", () => {
  it("Confirm the events it overlaps in their own Google Calendar are told after the cards, which don't wait for Google", async () => {
    const w = await world();
    const me = await w.member();
    const google = createFakeGoogleCalendar();
    const address = "me@example.com";
    google.set([
      {
        id: address,
        name: "Personal",
        events: [
          {
            id: "study",
            title: "Study night",
            start: "2027-03-18T22:00:00Z",
            end: "2027-03-18T23:00:00Z",
          },
        ],
      },
    ]);
    let letGo = () => {};
    const waits = new Promise<void>((done) => (letGo = done));
    let calls = 0;
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      calls++;
      await waits;
      return google.fetch(...args);
    });
    await w.db.insert(w.s.signInMethods).values({
      id: "calendar",
      accountId: address,
      providerId: "google-calendar",
      userId: me.userId,
      accessToken: await symmetricEncrypt({ key: SECRET, data: "stale" }),
      refreshToken: await symmetricEncrypt({ key: SECRET, data: "refresh" }),
      accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
      scope: [
        "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
        "https://www.googleapis.com/auth/calendar.events.readonly",
      ].join(","),
      createdAt: NOW,
      updatedAt: NOW,
    });
    const clashes = await w.event();
    const free = await w.event({
      startsAt: new Date("2027-03-19T21:00:00Z"),
      endsAt: new Date("2027-03-20T00:00:00Z"),
    });
    const theirs = await w.event();
    await w.signUp(theirs, me.id);

    const response = await w.get(me, `ids=${clashes},${free},${theirs}`);
    const reader = response.body!.getReader();
    const read = async () => {
      const { value } = await reader.read();
      return value && JSON.parse(new TextDecoder().decode(value));
    };
    expect((await read()).events).toHaveLength(3);
    letGo();
    expect(await read()).toEqual({ overlaps: { [clashes]: "Study night" } });
    expect(await read()).toBeUndefined();

    calls = 0;
    await w.turn("calendar-reading", "off");
    expect((await w.answer(me, [clashes])).overlaps).toEqual({});
    expect(calls).toBe(0);
  });
});

describe("sharing one", () => {
  it("Confirm the list has the upcoming events they may see, soonest first, without cancelled or suggested ones", async () => {
    const w = await world();
    const me = await w.member();
    const at = (day: number) => ({
      startsAt: new Date(`2027-03-${day}T21:00:00Z`),
      endsAt: new Date(`2027-03-${day}T23:00:00Z`),
    });
    await w.event({ title: "Third", ...at(25) });
    await w.event({ title: "First", ...at(12) });
    await w.event({ title: "Second", ...at(20) });
    await w.event({
      title: "Began",
      startsAt: new Date("2027-03-10T19:00:00Z"),
      endsAt: new Date("2027-03-10T23:00:00Z"),
    });
    await w.event({ title: "Cancelled", ...at(13), cancelledAt: NOW });
    await w.event({
      title: "Suggested",
      ...at(14),
      suggestionState: "waiting",
      suggestedByMemberId: me.id,
    });
    await w.event({ title: "Hidden", ...at(15), whoCanSee: w.only });
    const { events } = await (await w.get(me, "upcoming=1")).json();
    expect(events.map((e: SharedEvent) => e.title)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
    expect(Object.keys(events[0]).sort()).toEqual([
      "id",
      "place",
      "title",
      "when",
    ]);
  });

  it("Confirm the plus menu and /event offer an event only to a member who has Events", async () => {
    const w = await world();
    held.memberId = (await w.member()).id;
    const { default: MessagesLayout } = await load(
      "app/(app)/(shell)/messages/layout.tsx",
    );
    const { EventsOffered, offerEvents } = await load(
      "app/(app)/(shell)/messages/event-cards/offered.tsx",
    );
    const { default: part } = await load(
      "app/(app)/(shell)/messages/_parts/events.tsx",
    );
    const offers = async () => {
      const page = await MessagesLayout({ children: null });
      const says = page.props.children.find(
        (child: { type?: unknown } | null) => child?.type === EventsOffered,
      );
      offerEvents(says.props.on);
      return [...(part.plus ?? []), ...(part.commands ?? [])].map(
        (one: { label?: string; name?: string }) => one.label ?? one.name,
      );
    };
    expect(await offers()).toEqual(["Event", "event"]);
    await w.turn("events", "off");
    expect(await offers()).toEqual([]);
  });

  it("Confirm the sender is told when only some people in the chat can see it", async () => {
    const w = await world();
    const me = await w.inCommittee();
    const inside = await w.inCommittee();
    const outside = await w.member();
    const left = await w.member();
    const two = await w.chat(me, inside);
    const mixed = await w.chat(me, inside, outside);
    const withLeft = await w.chat(me, inside, left);
    const withOutside = await w.chat(me, outside);
    // Still in the chat, but no longer in the chapter.
    await w.db
      .update(w.s.members)
      .set({ removedAt: NOW })
      .where(eq(w.s.members.id, left.id));
    const some = await w.event({ whoCanSee: w.only });
    const all = await w.event();
    const everyone = async (event: string, chat: string, who = me) => {
      const answer = await w.post(who, { event, chat });
      expect(answer.status).toBe(200);
      return (await answer.json()).everyone;
    };
    expect(await everyone(some, two)).toBe(true);
    expect(await everyone(some, mixed)).toBe(false);
    expect(await everyone(some, withLeft)).toBe(true);
    expect(await everyone(all, withOutside)).toBe(true);
    // Someone who can't see it learns nothing about it.
    expect(await everyone(some, withOutside, outside)).toBe(true);
    expect(await everyone(MADE_UP, withOutside, outside)).toBe(true);
  });

  it("Confirm only someone in the chat now is answered, about the people in it now", async () => {
    const w = await world();
    const me = await w.inCommittee();
    const inside = await w.inCommittee();
    const another = await w.inCommittee();
    const outside = await w.member();
    const stranger = await w.member();
    const chat = await w.chat(me, inside, another, outside);
    const some = await w.event({ whoCanSee: w.only });
    const ask = async (who: { id: string }, about = chat) => {
      const answer = await w.post(who, { event: some, chat: about });
      return { status: answer.status, body: await answer.text() };
    };
    const everyone = async () => {
      const answer = await ask(me);
      expect(answer.status).toBe(200);
      return JSON.parse(answer.body).everyone;
    };
    expect(await everyone()).toBe(false);

    const never = await ask(me, MADE_UP);
    expect(never.status).toBe(404);
    // Someone who was never in it can't tell it from a chat that isn't there.
    expect(await ask(stranger)).toEqual(never);

    await w.takeOut(chat, inside, "left", inside);
    expect(await ask(inside)).toEqual(never);

    await w.takeOut(chat, outside, "removed", me);
    expect(await ask(outside)).toEqual(never);
    // Who's been taken out no longer counts.
    expect(await everyone()).toBe(true);
  });

  it("Confirm the question is only answered from HQ's own pages, and only when it's a real one", async () => {
    const w = await world();
    const me = await w.member();
    const other = await w.member();
    const event = await w.event();
    const chat = await w.chat(me, other);
    const body = { event, chat };
    expect((await w.post(me, body)).status).toBe(200);
    expect((await w.post(me, body, "https://else.example")).status).toBe(403);
    expect((await w.post(me, body, null)).status).toBe(403);
    for (const wrong of [
      { event: "x", chat },
      { event, chat: "x" },
      { event },
      { chat },
      // Nobody can name the people to ask about.
      { event, people: [other.id] },
    ]) {
      expect((await w.post(me, wrong)).status, JSON.stringify(wrong)).toBe(400);
    }
  });

  it("Confirm only an event's own address on this site is one, so a look-alike on another site gets no card", async () => {
    const { eventIn } = await load(
      "app/(app)/(shell)/messages/event-cards/address.ts",
    );
    const id = "0b7a5f0e-1c2d-4e3f-8a9b-0c1d2e3f4a5b";
    const found = (text: string) => eventIn(text, ORIGIN);
    for (const address of [
      `${ORIGIN}/events/${id}`,
      `${ORIGIN}/events/${id}/`,
      `${ORIGIN}/events/${id}?from=home#top`,
      `hq.example.test/events/${id}`,
      `${ORIGIN}/events/${id.toUpperCase()}`,
    ]) {
      expect(found(`Come to ${address} please`), address).toEqual({
        id,
        address,
      });
    }
    for (const text of [
      `See ${ORIGIN}/events/${id}.`,
      `It's on (${ORIGIN}/events/${id})`,
      `“${ORIGIN}/events/${id}”`,
      `Tomorrow:\n${ORIGIN}/events/${id}`,
    ]) {
      expect(found(text), text).toEqual({
        id,
        address: `${ORIGIN}/events/${id}`,
      });
    }
    for (const text of [
      `https://else.example/events/${id}`,
      `https://hq.example.test.else.example/events/${id}`,
      `https://else.example/hq.example.test/events/${id}`,
      `https://else.example/?to=hq.example.test/events/${id}`,
      `https://else.example/?${ORIGIN}/events/${id}`,
      `https://else.example/#${ORIGIN}/events/${id}`,
      `https://else.example/?a=1&${ORIGIN}/events/${id}`,
      `https://else.example/?a=1&hq.example.test/events/${id}`,
      `https://else.example/a:${ORIGIN}/events/${id}`,
      `https://not-hq.example.test/events/${id}`,
      `https://me@hq.example.test/events/${id}`,
      `${ORIGIN}/events/${id}/edit`,
      `${ORIGIN}/events/new`,
      `${ORIGIN}/members/${id}`,
      "nothing here",
    ]) {
      expect(found(text), text).toBeNull();
    }
  });
});
