// Acceptance tests for an event's chat on HQ's side: who's in it, who runs it,
// the gray lines when the event changes, and the move to Archived.
//
// The service is the stand-in: HQ's signed calls go to it in place of `fetch`.
// Each test looks at HQ's own rows, at what the service `held`, and at what a
// member's own tab is answered.
//
// The interface these assume:
//   server/actions/event-chats.ts  joinEventChat(db, actor, { eventId })
//                                  -> { chatId }
//   createEvent and updateEvent    chat?: "one" | "each"
//   the daily sweep                POST /v1/chats/archive { chatIds }
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Command,
  Connection,
  MessagesEvent,
} from "@/lib/messages/contract.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { joinEventChat } from "@/server/actions/event-chats.ts";
import {
  cancelEvent,
  cancelEventSignUp,
  createEvent,
  deleteEvent,
  signUpForEvent,
  updateEvent,
} from "@/server/actions/events.ts";
import { block } from "@/server/actions/message-blocks.ts";
import { leave } from "@/server/actions/message-groups.ts";
import { savePreference } from "@/server/actions/preferences.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import {
  acceptSpot,
  addToEventList,
  joinWaitlist,
  removeFromEventList,
} from "@/server/actions/waitlist.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  auditLog,
  chapterSettings,
  chatMembers,
  chats,
  events,
  featureSwitches,
  groups,
  members,
  outbox,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { dailyTasks, handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { sharedEvents } from "@/server/messages/event-cards.ts";
import { sendMembers } from "@/server/messages/jobs.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// What HQ does after it has answered, such as trying a call to the service at
// once. A test waits for all of it to finish.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

vi.setConfig({ testTimeout: 90_000 });

const SERVICE = "https://messages.test";
// Noon Pacific on Wednesday, February 10, 2027.
const START = new Date("2027-02-10T20:00:00Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
});

let close: (() => Promise<void>) | undefined;
const open: Connection[] = [];
afterEach(async () => {
  await settled();
  for (const connection of open.splice(0)) connection.close();
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

type Person = { id: string; actor: { memberId: string } };
type Unasked<C> = C extends unknown ? Omit<C, "requestId"> : never;

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  let at = START.getTime();
  pinClock(new Date(at));
  const later = () => pinClock(new Date((at += MINUTE)));

  const service = createStandIn({ start: null, now: () => now().getTime() });
  /** The chats HQ asked the service to archive, one list for each call. */
  const archived: string[][] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    // Anything else, such as an email that's queued too, goes nowhere.
    if (new URL(request.url).origin !== new URL(SERVICE).origin) {
      throw new TypeError("offline");
    }
    if (new URL(request.url).pathname === "/v1/chats/archive") {
      expect(request.method).toBe("POST");
      archived.push((await request.clone().json()).chatIds);
    }
    return service.fetch(request);
  });

  for (const name of ["messages", "events", "requirements", "waiting-list"]) {
    await db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  clearSwitchCache();
  const turnMessagesOff = async () => {
    await db
      .update(featureSwitches)
      .set({ state: "off" })
      .where(eq(featureSwitches.name, "messages"));
    clearSwitchCache();
  };
  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  let n = 0;
  async function person(firstName = "Pat"): Promise<Person> {
    const email = `member${++n}@example.test`;
    const accountId = randomUUID();
    await db
      .insert(accounts)
      .values({ id: accountId, name: `${firstName} Stone`, email });
    await db.insert(signInMethods).values({
      id: randomUUID(),
      accountId,
      providerId: "credential",
      userId: accountId,
      password: "never-signs-in",
      createdAt: START,
      updatedAt: START,
    });
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return { id, actor: { memberId: id } };
  }

  /** Makes the events, and may edit every one. */
  const boss = await person("Olive");
  await db.insert(admins).values({ memberId: boss.id });
  const made = await createRequirement(db, boss.actor, {
    name: "Service",
    kind: "hours",
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const requirementId = made.data.id as string;

  async function deliver() {
    for (let i = 0; i < 3; i++) {
      await settled();
      await processOutbox(db, handlers);
    }
    await settled();
    expect(
      await db
        .select({ kind: outbox.kind, lastError: outbox.lastError })
        .from(outbox)
        .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt))),
    ).toEqual([]);
  }

  /** Does an action and expects it to work, then delivers. */
  async function done<T extends { ok: boolean }>(result: Promise<T>) {
    const answer = await result;
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    await deliver();
    later();
    return answer as Extract<T, { ok: true }>;
  }

  const fields = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    locations: [{ text: "Mission Bay" }],
    attendCredit: [{ requirementId, credit: "1h" }],
    ...over,
  });
  async function event(over: Record<string, unknown> = {}) {
    const answer = await done(createEvent(db, boss.actor, fields(over)));
    return answer.data.id as string;
  }
  const change = (id: string, over: Record<string, unknown> = {}) =>
    done(updateEvent(db, boss.actor, { id, ...fields(over) }));

  /** Three weekly dates, the last on March 16. */
  async function series(chat: "one" | "each", over = {}) {
    const first = await event({
      repeat: { every: 1, unit: "week", ends: { after: 3 } },
      chat,
      ...over,
    });
    const [row] = await db.select().from(events).where(eq(events.id, first));
    const dates = await db
      .select()
      .from(events)
      .where(eq(events.seriesId, row!.seriesId!))
      .orderBy(asc(events.startsAt));
    expect(dates).toHaveLength(3);
    return { seriesId: row!.seriesId!, ids: dates.map((d) => d.id) };
  }

  const allChats = () => db.select().from(chats);
  const chatFor = async (eventId: string) => {
    const [chat] = await db
      .select()
      .from(chats)
      .where(eq(chats.eventId, eventId));
    expect(chat, "the event has a chat").toBeDefined();
    return chat!;
  };
  const rowsOf = (chatId: string) =>
    db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id));
  const inIt = async (chatId: string) =>
    (await rowsOf(chatId))
      .filter((r) => !r.leftAt)
      .map((r) => r.memberId)
      .sort();
  const adminsOf = async (chatId: string) =>
    (await rowsOf(chatId))
      .filter((r) => !r.leftAt && r.isAdmin)
      .map((r) => r.memberId)
      .sort();

  const signUp = (who: Person, id: string) =>
    done(signUpForEvent(db, who.actor, { id }));
  const cancelSignUp = (who: Person, id: string) =>
    done(cancelEventSignUp(db, who.actor, { id }));
  const join = (who: Person, eventId: string) =>
    done(joinEventChat(db, who.actor, { eventId }));
  const joinBySigningUp = (who: Person) =>
    done(
      savePreference(db, who.actor, {
        name: "messages",
        value: {
          showSeen: true,
          showOnline: true,
          showBar: true,
          joinEventChats: true,
        },
      }),
    );

  /** A tab of this member's, once HQ has told the service about them. */
  async function tab(who: Person) {
    await sendMembers(db, [who.id]);
    const connection = service.connect(who.id);
    open.push(connection);
    const seen: MessagesEvent[] = [];
    connection.onEvent((e) => seen.push(e));
    await vi.waitFor(() => expect(connection.state).toEqual({ is: "open" }));
    async function ask(command: Unasked<Command>) {
      const requestId = randomUUID();
      connection.send({ ...command, requestId } as Command);
      return vi.waitFor(() => {
        const answer = seen.find(
          (e) => "requestId" in e && e.requestId === requestId,
        );
        expect(answer).toBeDefined();
        return answer!;
      });
    }
    async function texts(chatId: string) {
      const answer = await ask({ type: "open", chatId });
      if (answer.type !== "chat") throw new Error(JSON.stringify(answer));
      return answer.items.flatMap((i) =>
        i.kind === "message" ? [i.text] : [],
      );
    }
    async function say(chatId: string, text: string) {
      const answer = await ask({
        type: "send",
        chatId,
        messageId: randomUUID(),
        text,
      });
      expect(answer.type, JSON.stringify(answer)).toBe("sent");
      later();
    }
    return { texts, say };
  }

  /** The daily work of the 6:00 am sweep, and what it queued. */
  async function sweep() {
    const publish = async () => {};
    for (const task of dailyTasks) {
      // Another feature's daily work failing here isn't this test's business.
      await task({
        db,
        qstash: { publish, verify: async () => true },
      }).catch(() => {});
    }
    await deliver();
  }

  /** What a card in a message tells this member about the event's chat. */
  const cardChat = async (who: Person, eventId: string) => {
    const access = await loadAccess(db, who.id);
    const { events: cards } = await sharedEvents(db, access, [eventId]);
    expect(cards).toHaveLength(1);
    return cards[0]!.chat;
  };

  return {
    db,
    cardChat,
    service,
    archived,
    boss,
    person,
    turnMessagesOff,
    fields,
    event,
    change,
    series,
    done,
    deliver,
    allChats,
    chatFor,
    rowsOf,
    inIt,
    adminsOf,
    signUp,
    cancelSignUp,
    join,
    joinBySigningUp,
    tab,
    sweep,
  };
}

const ids = (...people: Person[]) => people.map((p) => p.id).sort();

describe("Making an event's chat", () => {
  it("Confirm saving with a chat makes one with the event's name, its organiser and chairs, and saving again makes no other", async () => {
    const w = await world();
    const [olga, cal] = [await w.person("Olga"), await w.person("Cal")];
    const title = "Beach cleanup ".repeat(6).trim();
    const id = await w.event({
      title,
      organiserId: olga.id,
      chairIds: [cal.id],
      chat: "one",
    });
    const chat = await w.chatFor(id);
    expect(chat).toMatchObject({
      kind: "event",
      name: title.slice(0, 60),
      seriesId: null,
    });
    expect(await w.inIt(chat.id)).toEqual(ids(olga, cal));
    expect(await w.adminsOf(chat.id)).toEqual(ids(olga, cal));
    expect(w.service.held.chat(chat.id)).toMatchObject({
      kind: "event",
      event: { kind: "event", id },
    });

    await w.change(id, {
      title,
      organiserId: olga.id,
      chairIds: [cal.id],
      chat: "one",
    });
    expect(await w.allChats()).toHaveLength(1);
  });

  it("Confirm no chat is made unless it's asked for, and saving an existing event can ask for one", async () => {
    const w = await world();
    const id = await w.event();
    expect(await w.allChats()).toEqual([]);
    await w.change(id, { chat: "one" });
    expect(await w.inIt((await w.chatFor(id)).id)).toEqual(ids(w.boss));
  });

  it("Confirm a repeating event has one chat for all its dates, or one for each date", async () => {
    const w = await world();
    const one = await w.series("one");
    const [shared, ...others] = await w.allChats();
    expect(others).toEqual([]);
    expect(shared).toMatchObject({
      kind: "event",
      seriesId: one.seriesId,
      eventId: null,
    });
    expect(w.service.held.chat(shared!.id)!.event).toEqual({
      kind: "series",
      id: one.seriesId,
    });

    const each = await w.series("each", { title: "Study night" });
    const own = (await w.allChats()).filter((c) => c.id !== shared!.id);
    expect(own.map((c) => c.eventId).sort()).toEqual([...each.ids].sort());
    expect(own.every((c) => c.seriesId === null)).toBe(true);
  });

  it("Confirm a change of organiser or chairs changes the chat's group admins", async () => {
    const w = await world();
    const [olga, cal, dee] = [
      await w.person("Olga"),
      await w.person("Cal"),
      await w.person("Dee"),
    ];
    const id = await w.event({
      organiserId: olga.id,
      chairIds: [cal.id],
      chat: "one",
    });
    const chat = await w.chatFor(id);
    await w.change(id, { organiserId: dee.id, chairIds: [olga.id] });
    expect(await w.adminsOf(chat.id)).toEqual(ids(olga, dee));
    expect(
      w.service.held
        .chat(chat.id)!
        .people.filter((p) => p.inChat && p.isAdmin)
        .map((p) => p.memberId)
        .sort(),
    ).toEqual(ids(olga, dee));
  });
});

describe("Joining and leaving", () => {
  it("Confirm signing up adds nobody, joining does, and only someone signed up may join", async () => {
    const w = await world();
    const [pat, sam] = [await w.person("Pat"), await w.person("Sam")];
    const id = await w.event({ chat: "one" });
    const chat = await w.chatFor(id);
    await w.signUp(pat, id);
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss));

    expect(await joinEventChat(w.db, sam.actor, { eventId: id })).toMatchObject(
      { ok: false, error: "forbidden" },
    );
    expect(await w.cardChat(pat, id)).toEqual({ id: chat.id, isIn: false });
    expect(await w.cardChat(sam, id)).toBeUndefined();
    const audit = await w.db.select().from(auditLog);
    const joined = await w.join(pat, id);
    expect(joined.data).toEqual({ chatId: chat.id });
    expect(await w.cardChat(pat, id)).toEqual({ id: chat.id, isIn: true });
    const rows = await w.rowsOf(chat.id);
    await w.join(pat, id);
    expect(await w.rowsOf(chat.id)).toEqual(rows);
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss, pat));
    expect(await w.db.select().from(auditLog)).toEqual(audit);
  });

  it("Confirm an event with no chat, or one the member can't see, answers as not found", async () => {
    const w = await world();
    const pat = await w.person("Pat");
    const bare = await w.event();
    await w.signUp(pat, bare);
    const [group] = await w.db
      .insert(groups)
      .values({ name: "Service committee" })
      .returning({ id: groups.id });
    const hidden = await w.event({
      chat: "one",
      whoCanSee: { accountTypeIds: [], groupIds: [group!.id], positionIds: [] },
    });
    for (const eventId of [bare, hidden, randomUUID()]) {
      expect(await joinEventChat(w.db, pat.actor, { eventId })).toMatchObject({
        ok: false,
        error: "not-found",
      });
    }
  });

  it("Confirm leaving keeps the sign-up, and someone who joins late or again reads from the start", async () => {
    const w = await world();
    const pat = await w.person("Pat");
    const id = await w.event({ chat: "one" });
    const chat = await w.chatFor(id);
    await (await w.tab(w.boss)).say(chat.id, "Meet at the pier");

    await w.signUp(pat, id);
    await w.join(pat, id);
    const theirs = await w.tab(pat);
    expect(await theirs.texts(chat.id)).toContain("Meet at the pier");

    await w.done(leave(w.db, pat.actor, { chatId: chat.id }));
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss));
    // Joining again works only for someone still signed up.
    await w.join(pat, id);
    expect(await (await w.tab(pat)).texts(chat.id)).toContain(
      "Meet at the pier",
    );
    for (const row of await w.rowsOf(chat.id)) {
      expect(row.seesFrom).toEqual(chat.createdAt);
    }
  });

  it("Confirm the organiser who left can join again without signing up", async () => {
    const w = await world();
    const id = await w.event({ chat: "one" });
    const chat = await w.chatFor(id);
    await w.done(leave(w.db, w.boss.actor, { chatId: chat.id }));
    await w.join(w.boss, id);
    expect(await w.adminsOf(chat.id)).toEqual(ids(w.boss));
  });

  it("Confirm someone blocked by a person in the chat can still join it", async () => {
    const w = await world();
    const pat = await w.person("Pat");
    const id = await w.event({ chat: "one" });
    await w.done(block(w.db, w.boss.actor, { memberId: pat.id }));
    await w.signUp(pat, id);
    await w.join(pat, id);
    expect(await w.inIt((await w.chatFor(id)).id)).toEqual(ids(w.boss, pat));
  });
});

describe("Following sign-ups", () => {
  it("Confirm cancelling a sign-up or being taken off the list takes them out of the chat", async () => {
    const w = await world();
    const [pat, sam] = [await w.person("Pat"), await w.person("Sam")];
    const id = await w.event({ chat: "one" });
    const chat = await w.chatFor(id);
    for (const who of [pat, sam]) {
      await w.signUp(who, id);
      await w.join(who, id);
    }
    await w.cancelSignUp(pat, id);
    await w.done(
      removeFromEventList(w.db, w.boss.actor, {
        eventId: id,
        memberId: sam.id,
      }),
    );
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss));
    for (const who of [pat, sam]) {
      const rows = await w.rowsOf(chat.id);
      expect(rows.find((r) => r.memberId === who.id)!.leftHow).toBe(
        "cancelled",
      );
      expect(
        w.service.held.chat(chat.id)!.people.find((p) => p.memberId === who.id),
      ).toMatchObject({ inChat: false, leftHow: "cancelled" });
    }
  });

  it("Confirm with their setting on, signing up or getting a spot from the waiting list puts them in the chat", async () => {
    const w = await world();
    const [pat, ana, ben, cal] = [
      await w.person("Pat"),
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    for (const who of [pat, ana, ben]) await w.joinBySigningUp(who);
    const id = await w.event({ chat: "one", attendanceLimit: 1 });
    const chat = await w.chatFor(id);
    const signedUp = await w.signUp(pat, id);
    expect(signedUp.data).toMatchObject({
      chat: { id: chat.id, isIn: true },
    });
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss, pat));

    await w.done(
      joinWaitlist(w.db, ana.actor, { eventId: id, askFirst: false }),
    );
    await w.done(
      joinWaitlist(w.db, ben.actor, { eventId: id, askFirst: true }),
    );
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss, pat));
    // Ana is moved in by HQ.
    await w.cancelSignUp(pat, id);
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss, ana));
    // Ben is asked, and accepts.
    await w.cancelSignUp(ana, id);
    await w.done(acceptSpot(w.db, ben.actor, { eventId: id }));
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss, ben));
    // Someone without the setting is only offered it.
    await w.done(
      addToEventList(w.db, w.boss.actor, { eventId: id, memberIds: [cal.id] }),
    );
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss, ben));
  });

  it("Confirm with one chat for all the dates, someone is out only once they have no sign-up left", async () => {
    const w = await world();
    const pat = await w.person("Pat");
    const { seriesId, ids: dates } = await w.series("one");
    const [chat] = await w.allChats();
    expect(chat!.seriesId).toBe(seriesId);
    await w.signUp(pat, dates[0]!);
    await w.signUp(pat, dates[1]!);
    expect((await w.join(pat, dates[0]!)).data).toEqual({ chatId: chat!.id });

    await w.cancelSignUp(pat, dates[0]!);
    expect(await w.inIt(chat!.id)).toEqual(ids(w.boss, pat));
    await w.cancelSignUp(pat, dates[1]!);
    expect(await w.inIt(chat!.id)).toEqual(ids(w.boss));
  });
});

describe("When the event changes", () => {
  it("Confirm a new time, place, both or a cancellation each leave one gray line, once, and the chat stays open", async () => {
    const w = await world();
    const id = await w.event({ chat: "one" });
    const chat = await w.chatFor(id);
    const said = () =>
      w.service.held
        .lines(chat.id)
        .flatMap((line) => (line.what === "event" ? [line] : []));

    const later = { starts: "2027-03-02T15:00", ends: "2027-03-02T17:00" };
    await w.change(id, later);
    await w.change(id, { ...later, locations: [{ text: "De Anza Cove" }] });
    await w.change(id);
    await w.done(cancelEvent(w.db, w.boss.actor, { id, message: "Rain." }));
    expect(said().map((line) => line.value)).toEqual([
      "time",
      "place",
      "time-and-place",
      "cancelled",
    ]);
    const keys = said().map((line) => line.key);

    // The same jobs run a second time.
    for (const kind of ["event-changed-notice", "event-cancelled-email"]) {
      const again = await w.db
        .update(outbox)
        .set({ doneAt: null })
        .where(eq(outbox.kind, kind))
        .returning({ id: outbox.id });
      expect(again.length, kind).toBeGreaterThan(0);
    }
    await w.deliver();
    expect(said().map((line) => line.key)).toEqual(keys);

    expect(await w.inIt(chat.id)).toEqual(ids(w.boss));
    await (await w.tab(w.boss)).say(chat.id, "Another day, then");
  });

  it("Confirm a deleted event's chat stays for its people, with no event to view", async () => {
    const w = await world();
    const pat = await w.person("Pat");
    const id = await w.event({ chat: "one" });
    const chat = await w.chatFor(id);
    await w.signUp(pat, id);
    await w.join(pat, id);
    await w.done(cancelEvent(w.db, w.boss.actor, { id, message: "Rain." }));
    await w.done(deleteEvent(w.db, w.boss.actor, { id }));
    expect(await w.allChats()).toEqual([
      expect.objectContaining({ id: chat.id, eventId: null }),
    ]);
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss, pat));
    expect(w.service.held.chat(chat.id)!.event).toBeNull();
  });
});

describe("A week after the event", () => {
  it("Confirm the daily sweep archives a chat 7 days after its last date ended, in one call, once", async () => {
    const w = await world();
    const single = await w.event({ chat: "one" });
    await w.series("one", { title: "Study night" });
    const chat = await w.chatFor(single);
    const [repeating] = (await w.allChats()).filter((c) => c.id !== chat.id);
    // The single event and the first of the dates end at 4 PM on March 2.
    const ended = new Date("2027-03-03T00:00:00Z").getTime();

    pinClock(new Date(ended + 7 * DAY - 60 * MINUTE));
    await w.sweep();
    expect(w.archived).toEqual([]);

    pinClock(new Date(ended + 8 * DAY));
    await w.sweep();
    expect(w.archived).toEqual([[chat.id]]);
    expect((await w.chatFor(single)).archivedAt).not.toBeNull();
    await w.sweep();
    expect(w.archived).toHaveLength(1);

    // A week after March 16, the last date.
    pinClock(new Date(ended + 22 * DAY));
    await w.sweep();
    expect(w.archived).toEqual([[chat.id], [repeating!.id]]);
  });
});

describe("With Messages off", () => {
  it("Confirm events are saved with no chat, and joining and leaving answer as not found", async () => {
    const w = await world();
    const pat = await w.person("Pat");
    await w.joinBySigningUp(pat);
    const had = await w.event({ chat: "one" });
    const chat = await w.chatFor(had);
    await w.turnMessagesOff();

    const id = await w.event({ title: "Study night", chat: "one" });
    await w.change(id, { title: "Study night", chat: "one" });
    expect(await w.allChats()).toHaveLength(1);

    await w.signUp(pat, had);
    expect(await w.inIt(chat.id)).toEqual(ids(w.boss));
    expect(
      await joinEventChat(w.db, pat.actor, { eventId: had }),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect(await leave(w.db, w.boss.actor, { chatId: chat.id })).toMatchObject({
      ok: false,
      error: "not-found",
    });
  });
});
