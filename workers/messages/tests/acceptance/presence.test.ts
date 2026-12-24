// Seen, typing and who's online: who is told what, who is never told, and that
// none of it is kept but how far each person has read.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ChatState,
  MemberState,
  MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import {
  chapter,
  everything,
  inObject,
  person,
  putMember,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  alarm,
  begin,
  chatOf,
  connectWith,
  end,
  list,
  MINUTE,
  newChat,
  openChat,
  putChat,
  read,
  say,
  seat,
  SECOND,
  startClock,
  tick,
  until,
} from "./helpers.ts";

vi.setConfig({ testTimeout: 30_000 });
beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

// ---- Tabs ----

/** Says whether the tab is on screen and whether it's showing Messages. */
async function look(tab: Tab, visible: boolean, messages: boolean) {
  const answer = await tab.ask({
    type: "visible",
    requestId: uuid(),
    visible,
    messages,
  });
  expect(answer).toMatchObject({ type: "done" });
}

const connected = async (who: Person) => connectWith(who, await tokenFor(who));

/** A tab on screen, showing Messages unless it says otherwise. */
async function watching(who: Person, messages = true) {
  const tab = await connected(who);
  await look(tab, true, messages);
  return tab;
}

const typing = (tab: Tab, chatId: string) =>
  tab.ask({ type: "typing", requestId: uuid(), chatId });

/**
 * A chat that's been written in, so everyone in it knows of it. The tab that
 * wrote is never on screen, so it puts nobody online.
 */
async function room(
  people: Person[],
  over: Partial<ChatState> = {},
  states: Partial<Record<string, Partial<MemberState>>> = {},
) {
  const chatId = await newChat(people, over, states);
  const writer = await connected(people[0]);
  await say(writer, chatId, "First words");
  return chatId;
}

const direct = { kind: "direct", name: null } as const;

const trio = () =>
  [
    person("Made Up Ana"),
    person("Made Up Ben"),
    person("Made Up Cam"),
  ] as const;

// ---- What a tab was told ----

/** Who a screen would show as online, after every event from the first. */
function onlineNow(tab: Tab): string[] {
  const online = new Set<string>();
  for (const event of tab.events) {
    if (event.type !== "online") continue;
    if (event.all) online.clear();
    for (const one of event.people) {
      if (one.online) online.add(one.memberId);
      else online.delete(one.memberId);
    }
  }
  return [...online].sort();
}

const idsOf = (...people: Person[]) => people.map((one) => one.memberId).sort();

/**
 * How far a screen would show each person has read in a chat, after every event
 * from the first. Undefined if the tab was never told.
 */
function seenNow(tab: Tab, chatId: string) {
  const told = tab.events.flatMap((e) =>
    e.type === "seen" && e.chatId === chatId ? [e] : [],
  );
  if (!told.length) return undefined;
  const upTo = new Map<string, (typeof told)[number]["seen"][number]>();
  for (const event of told) {
    if (event.all) upTo.clear();
    for (const one of event.seen) upTo.set(one.memberId, one);
  }
  return [...upTo.values()];
}

const seenBy = (tab: Tab, chatId: string, who: Person) =>
  seenNow(tab, chatId)?.find((one) => one.memberId === who.memberId)?.messageId;

/** Every presence event that names this person, whatever it says of them. */
const naming = (events: MessagesEvent[], who: Person) =>
  events.filter(
    (event) =>
      (event.type === "online" &&
        event.people.some((one) => one.memberId === who.memberId)) ||
      (event.type === "typing" && event.memberId === who.memberId) ||
      (event.type === "seen" &&
        event.seen.some((one) => one.memberId === who.memberId)),
  );

const presence = (events: MessagesEvent[]) =>
  events.filter((event) => ["online", "typing", "seen"].includes(event.type));

const typingFrom = (events: MessagesEvent[], who: Person) =>
  events.filter(
    (event) => event.type === "typing" && event.memberId === who.memberId,
  );

async function settled(...tabs: Tab[]) {
  for (const tab of tabs) await tab.caughtUp();
}

const wentOffline = (tab: Tab, who: Person, from: number) =>
  until(
    () =>
      tab.events
        .slice(from)
        .some(
          (e) =>
            e.type === "online" &&
            e.people.some((p) => p.memberId === who.memberId && !p.online),
        ),
    `${who.name} is said to have gone`,
  );

/**
 * Both of them, and a third who nothing is hidden from, do everything there is
 * to notice: come on screen, open the chat, list, write, read and type.
 */
async function everythingBetween(
  [ana, ben, cam]: readonly [Person, Person, Person],
  chatId: string,
) {
  const c = await watching(cam);
  const a = await watching(ana);
  const b = await watching(ben);
  for (const tab of [a, b, c]) await openChat(tab, chatId);
  const said = await say(c, chatId, "Who is coming");
  for (const tab of [a, b]) await read(tab, chatId, said.id);
  for (const tab of [a, b, c]) await typing(tab, chatId);
  for (const tab of [a, b, c]) await list(tab);
  for (const tab of [a, b, c]) await openChat(tab, chatId);
  await settled(a, b, c);
  return { a, b, c, said };
}

// ---- Online ----

describe("Who's online", () => {
  it("Confirm a tab showing Messages is told who's online, when it starts and with the list, and then who comes and goes", async () => {
    const [ana, ben, cam] = trio();
    await room([ana, ben, cam]);

    const a = await watching(ana);
    const b = await watching(ben);
    await settled(a, b);
    expect(onlineNow(a)).toEqual(idsOf(ben));
    expect(onlineNow(b)).toEqual(idsOf(ana));
    const first = await b.next("online", (e) => e.all);
    expect(first.people).toEqual([{ memberId: ana.memberId, online: true }]);

    const from = b.events.length;
    await list(b);
    await settled(b);
    expect(
      b.events.slice(from).filter((e) => e.type === "online" && e.all),
    ).toEqual([
      {
        type: "online",
        all: true,
        people: [{ memberId: ana.memberId, online: true }],
      },
    ]);

    const c = await watching(cam);
    await settled(a, b, c);
    expect(onlineNow(a)).toEqual(idsOf(ben, cam));
    expect(onlineNow(c)).toEqual(idsOf(ana, ben));
    for (const [tab, who] of [
      [a, ana],
      [b, ben],
      [c, cam],
    ] as const) {
      expect(naming(tab.events, who), "never themselves").toEqual([]);
    }
  });

  it("Confirm someone is online from any page of HQ, and a tab not showing Messages or not on screen is told nothing", async () => {
    const [ana, ben] = trio();
    const chatId = await room([ana, ben], direct);
    const b = await watching(ben);
    const elsewhere = await watching(ana, false);
    const hidden = await connected(ana);
    await look(hidden, false, true);
    await settled(b);
    expect(onlineNow(b)).toEqual(idsOf(ana));

    await openChat(b, chatId);
    const said = await say(b, chatId, "Are you there");
    await typing(b, chatId);
    const watcher = await watching(ben);
    await look(watcher, false, false);
    await settled(elsewhere, hidden);
    expect(presence(elsewhere.events)).toEqual([]);
    expect(presence(hidden.events)).toEqual([]);

    await look(elsewhere, true, true);
    await openChat(elsewhere, chatId);
    await settled(elsewhere);
    expect(onlineNow(elsewhere)).toEqual(idsOf(ben));
    expect(seenBy(elsewhere, chatId, ben)).toBe(said.id);
  });

  it("Confirm someone goes when their last tab on screen is hidden or closed, and not before", async () => {
    const [ana, ben] = trio();
    await room([ana, ben], direct);
    const b = await watching(ben);
    const one = await watching(ana);
    const two = await watching(ana, false);
    await settled(b);
    expect(onlineNow(b)).toEqual(idsOf(ana));

    await look(one, false, true);
    await settled(one, b);
    expect(onlineNow(b), "another tab is on screen").toEqual(idsOf(ana));

    let from = b.events.length;
    await look(two, false, false);
    await wentOffline(b, ana, from);
    expect(onlineNow(b)).toEqual([]);

    await look(one, true, true);
    await settled(one, b);
    expect(onlineNow(b)).toEqual(idsOf(ana));
    from = b.events.length;
    one.socket.close(1000);
    await wentOffline(b, ana, from);
    expect(onlineNow(b)).toEqual([]);
  });

  it("Confirm someone whose connection is lost goes at the next check", async () => {
    const [ana, ben] = trio();
    await room([ana, ben], direct);
    const b = await watching(ben);
    await watching(ana);
    await settled(b);
    expect(onlineNow(b)).toEqual(idsOf(ana));

    const from = b.events.length;
    tick(2 * MINUTE);
    // Ben's tab says it's still there, and Ana's says nothing more.
    await look(b, true, true);
    await alarm();
    await wentOffline(b, ana, from);
    expect(onlineNow(b)).toEqual([]);
  });

  it("Confirm someone isn't told of a person they share only a chat nobody has written in that they didn't start", async () => {
    const [ana, ben] = trio();
    const chatId = await newChat([ana, ben], {
      ...direct,
      startedBy: ana.memberId,
    });
    const b = await watching(ben);
    const a = await watching(ana);
    await list(b);
    await settled(a, b);
    expect(onlineNow(a)).toEqual(idsOf(ben));
    expect(naming(b.events, ana)).toEqual([]);

    await say(a, chatId, "Hello");
    await list(b);
    await settled(b);
    expect(onlineNow(b)).toEqual(idsOf(ana));
  });

  it("Confirm people in a chat of 20 are told of each other", async () => {
    const [ana, ben] = trio();
    const rest = Array.from({ length: 18 }, () => person());
    const chatId = await room([ana, ben, ...rest]);
    const a = await watching(ana);
    const b = await watching(ben);
    await openChat(a, chatId);
    await openChat(b, chatId);
    const said = await say(a, chatId, "All twenty");
    await read(b, chatId, said.id);
    await typing(b, chatId);
    await settled(a, b);
    expect(onlineNow(a)).toEqual(idsOf(ben));
    expect(seenBy(a, chatId, ben)).toBe(said.id);
    expect(typingFrom(a.events, ben)).toHaveLength(1);
  });
});

// ---- Typing ----

describe("Typing", () => {
  it("Confirm typing reaches the others whichever chat they have open, at most once in 8 seconds from a tab", async () => {
    const [ana, ben, cam] = trio();
    const chatId = await room([ana, ben, cam]);
    const other = await room([ben, cam]);
    const a = await watching(ana);
    const onOther = await watching(ben);
    await openChat(onOther, other);
    const onList = await watching(cam);
    const elsewhere = await watching(cam, false);
    await openChat(a, chatId);

    expect(await typing(a, chatId)).toMatchObject({ type: "done" });
    await settled(a, onOther, onList, elsewhere);
    for (const tab of [onOther, onList]) {
      expect(typingFrom(tab.events, ana)).toEqual([
        { type: "typing", chatId, memberId: ana.memberId },
      ]);
    }
    expect(typingFrom(a.events, ana), "not to themselves").toEqual([]);
    expect(presence(elsewhere.events)).toEqual([]);

    tick(7 * SECOND);
    expect(await typing(a, chatId)).toMatchObject({ type: "done" });
    await settled(onList);
    expect(typingFrom(onList.events, ana)).toHaveLength(1);

    tick(2 * SECOND);
    await typing(a, chatId);
    await settled(onList);
    expect(typingFrom(onList.events, ana)).toHaveLength(2);
  });

  it("Confirm someone who may not write in a chat is refused and nobody sees them type", async () => {
    const [ana, ben] = trio();
    const stranger = person("Made Up Stranger");
    await putMember(stranger);
    const chatId = await room(
      [ben, ana],
      {},
      {
        [ana.memberId]: { maySend: false },
      },
    );
    const b = await watching(ben);
    for (const who of [ana, stranger]) {
      const tab = await watching(who);
      expect(await typing(tab, chatId)).toMatchObject({ type: "refused" });
    }
    await settled(b);
    expect(typingFrom(b.events, ana)).toEqual([]);
    expect(typingFrom(b.events, stranger)).toEqual([]);
  });
});

// ---- Seen ----

describe("Seen", () => {
  it("Confirm a tab with the chat open is told how far each person has read, when it opens it and as they read", async () => {
    const [ana, ben, cam] = trio();
    const chatId = await room([ana, ben, cam]);
    const other = await room([ana, ben]);
    const a = await watching(ana);
    const onOther = await watching(ana);
    await openChat(onOther, other);
    const elsewhere = await watching(ana, false);
    const b = await watching(ben);
    const c = await watching(cam);
    await openChat(a, chatId);
    await openChat(b, chatId);
    await openChat(c, chatId);
    const first = await say(a, chatId, "Bring the banner");
    await read(b, chatId, first.id);
    await settled(a, onOther, elsewhere);
    expect(seenBy(a, chatId, ben)).toBe(first.id);
    expect(seenBy(a, chatId, cam)).not.toBe(first.id);
    expect(seenNow(onOther, chatId)).toBeUndefined();
    expect(presence(elsewhere.events)).toEqual([]);

    const from = a.events.length;
    await read(c, chatId, first.id);
    await settled(a);
    expect(a.events.slice(from).filter((e) => e.type === "seen")).toEqual([
      {
        type: "seen",
        chatId,
        all: false,
        seen: [{ memberId: cam.memberId, messageId: first.id }],
      },
    ]);
    expect(seenBy(a, chatId, ben), "the others stay").toBe(first.id);
    expect(seenBy(a, chatId, cam)).toBe(first.id);

    const later = await watching(ana);
    await openChat(later, chatId);
    await settled(later);
    expect(seenBy(later, chatId, ben)).toBe(first.id);
    expect(seenBy(later, chatId, cam)).toBe(first.id);
  });

  it("Confirm someone added after a message was written never counts as having seen it", async () => {
    const [ana, ben, cam] = trio();
    const chatId = await room([ana, ben]);
    const a = await watching(ana);
    const b = await watching(ben);
    await openChat(a, chatId);
    const said = await say(a, chatId, "Before Cam");
    await read(b, chatId, said.id);
    tick();
    await putMember(cam);
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(cam, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 2 },
      ),
    );
    const c = await watching(cam);
    await openChat(c, chatId);
    await openChat(a, chatId);
    await settled(a);
    expect(seenBy(a, chatId, ben)).toBe(said.id);
    expect(seenBy(a, chatId, cam)).not.toBe(said.id);
  });
});

// ---- Who is never told ----

const HIDDEN = [
  ["has both settings off", { showSeen: false, showOnline: false }, {}],
  ["has blocked the other", { blocked: true }, {}],
  ["is blocked by the other", {}, { blocked: true }],
] as const;

type Change = { showSeen?: boolean; showOnline?: boolean; blocked?: boolean };

/** One person's state with this change, naming the other if it blocks them. */
const stateWith = (
  { blocked, ...settings }: Change,
  other: Person,
): Partial<MemberState> => ({
  ...settings,
  ...(blocked && { blocked: [other.memberId] }),
});

describe("Who is never told", () => {
  for (const [what, anas, bens] of HIDDEN) {
    it(`Confirm neither is told anything of the other when one ${what} before connecting`, async () => {
      const people = trio();
      const [ana, ben, cam] = people;
      const chatId = await room(
        [cam, ana, ben],
        {},
        {
          [ana.memberId]: stateWith(anas, ben),
          [ben.memberId]: stateWith(bens, ana),
        },
      );
      const { a, b, c } = await everythingBetween(people, chatId);
      expect(naming(a.events, ben)).toEqual([]);
      expect(naming(b.events, ana)).toEqual([]);
      // A third person shows it all works where nothing is hidden.
      expect(onlineNow(b)).toContain(cam.memberId);
      expect(onlineNow(c)).toContain(ben.memberId);
    });

    it(`Confirm each is gone from the other's screen at once when one ${what} while connected, and is back when that's undone`, async () => {
      const people = trio();
      const [ana, ben, cam] = people;
      const chatId = await room([cam, ana, ben]);
      const { a, b, c, said } = await everythingBetween(people, chatId);
      const both = [
        [a, ben],
        [b, ana],
      ] as const;
      for (const [tab, other] of both) {
        expect(onlineNow(tab)).toContain(other.memberId);
        expect(seenBy(tab, chatId, other)).toBe(said.id);
      }

      await putMember(ana, { version: 2, ...stateWith(anas, ben) });
      await putMember(ben, { version: 2, ...stateWith(bens, ana) });
      await settled(a, b, c);
      for (const [tab, other] of both) {
        expect(onlineNow(tab)).not.toContain(other.memberId);
        expect(seenBy(tab, chatId, other)).toBeUndefined();
      }

      expect(onlineNow(b), "the third person stays").toContain(cam.memberId);

      const marks = [a.events.length, b.events.length];
      tick(10 * SECOND);
      const next = await say(c, chatId, "And tonight");
      for (const tab of [a, b]) await read(tab, chatId, next.id);
      for (const tab of [a, b]) await typing(tab, chatId);
      for (const tab of [a, b]) await list(tab);
      for (const tab of [a, b]) await openChat(tab, chatId);
      await settled(a, b);
      expect(naming(a.events.slice(marks[0]), ben)).toEqual([]);
      expect(naming(b.events.slice(marks[1]), ana)).toEqual([]);

      await putMember(ana, { version: 3 });
      await putMember(ben, { version: 3 });
      await settled(a, b);
      for (const [tab, other] of both) {
        expect(onlineNow(tab)).toContain(other.memberId);
        expect(seenBy(tab, chatId, other)).toBe(next.id);
      }
    });
  }

  it("Confirm nothing about a person is sent when only a chat of 21 is shared", async () => {
    const people = trio();
    const [ana, ben, cam] = people;
    const rest = Array.from({ length: 18 }, () => person());
    const chatId = await room([cam, ana, ben, ...rest]);
    await room([ana, cam], direct);
    await room([ben, cam], direct);

    const { a, b, c } = await everythingBetween(people, chatId);
    expect(onlineNow(a)).toEqual(idsOf(cam));
    expect(onlineNow(b)).toEqual(idsOf(cam));
    expect(naming(a.events, ben)).toEqual([]);
    expect(naming(b.events, ana)).toEqual([]);
    for (const tab of [a, b, c]) {
      const inBig = tab.events.filter(
        (e) => (e.type === "seen" && e.seen.length) || e.type === "typing",
      );
      expect(inBig, "a big chat shows no seen or typing").toEqual([]);
    }
    expect(await typing(a, chatId)).toMatchObject({ type: "done" });
  });

  it("Confirm each setting hides only its own, both ways", async () => {
    for (const off of ["showSeen", "showOnline"] as const) {
      const one = person("Made Up One");
      const two = person("Made Up Two");
      const chatId = await room(
        [two, one],
        {},
        {
          [one.memberId]: { [off]: false },
        },
      );
      const a = await watching(one);
      const b = await watching(two);
      await openChat(a, chatId);
      await openChat(b, chatId);
      const said = await say(a, chatId, "Mine");
      await read(b, chatId, said.id);
      const reply = await say(b, chatId, "Yours");
      const marks = [a.events.length, b.events.length];
      await read(a, chatId, reply.id);
      await typing(a, chatId);
      await typing(b, chatId);
      await settled(a, b);
      if (off === "showOnline") {
        expect(onlineNow(a)).toEqual([]);
        expect(onlineNow(b)).toEqual([]);
        expect(seenBy(b, chatId, one)).toBe(reply.id);
        expect(typingFrom(a.events, two)).toHaveLength(1);
        expect(typingFrom(b.events, one)).toHaveLength(1);
      } else {
        expect(onlineNow(a)).toEqual(idsOf(two));
        expect(onlineNow(b)).toEqual(idsOf(one));
        for (const [tab, other] of [
          [a, two],
          [b, one],
        ] as const) {
          expect(seenBy(tab, chatId, other)).toBeUndefined();
          expect(typingFrom(tab.events, other)).toEqual([]);
        }
        expect(
          b.events.slice(marks[1]).filter((e) => e.type === "seen"),
          "their reading sends nothing",
        ).toEqual([]);
      }
    }
  });
});

// ---- Kept nowhere ----

describe("What's kept", () => {
  it("Confirm being online, typing and leaving are neither stored nor logged", async () => {
    const [ana, ben] = trio();
    const chatId = await room([ana, ben], direct);
    const lines: unknown[][] = [];
    for (const method of ["log", "info", "warn", "error", "debug", "trace"]) {
      vi.spyOn(console, method as "log").mockImplementation(
        (...args) => void lines.push(args),
      );
    }
    await inObject(() => console.log("made-up-canary"));
    expect(lines).toHaveLength(1);
    const kept = async () => {
      // The next check of the connections is noted there, as it always was.
      const { due: _due, ...rest } = await everything();
      return rest;
    };
    const before = await kept();

    const b = await watching(ben);
    const a = await watching(ana);
    await typing(a, chatId);
    await settled(b);
    expect(onlineNow(b)).toEqual(idsOf(ana));
    expect(typingFrom(b.events, ana)).toHaveLength(1);
    const from = b.events.length;
    a.socket.close(1000);
    await wentOffline(b, ana, from);

    expect(await kept()).toEqual(before);
    expect(lines).toHaveLength(1);
  });

  it("Confirm seen, typing and who's online still work after the service slept", async () => {
    const [ana, ben] = trio();
    const chatId = await room([ana, ben], direct);
    const a = await watching(ana);
    const b = await watching(ben);
    await openChat(a, chatId);
    await openChat(b, chatId);
    const said = await say(a, chatId, "Back soon");
    await evictDurableObject(chapter());

    await read(b, chatId, said.id);
    await typing(b, chatId);
    await settled(a);
    expect(seenBy(a, chatId, ben)).toBe(said.id);
    expect(typingFrom(a.events, ben)).toHaveLength(1);
    await list(a);
    await settled(a);
    expect(onlineNow(a)).toEqual(idsOf(ben));

    await evictDurableObject(chapter());
    const from = a.events.length;
    b.socket.close(1000);
    await wentOffline(a, ben, from);
    expect(onlineNow(a)).toEqual([]);
  });
});
