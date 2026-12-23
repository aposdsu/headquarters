// What someone can read: what was sent while they were in the chat, and nothing
// else, by any command.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHAPTER_START, letsFrom } from "../../../../lib/messages/may.ts";
import type { Line, MessagesEvent } from "../../../../lib/messages/contract.ts";
import {
  connect,
  everything,
  person,
  putMember,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  clock,
  end,
  ids,
  list,
  messageIds,
  MINUTE,
  newer,
  older,
  openChat,
  putChat,
  read,
  say,
  seat,
  startClock,
  tick,
  type Said,
} from "./helpers.ts";

beforeEach(begin);
afterEach(end);

const [ana, ben, me] = [
  person("Made Up Ana"),
  person("Made Up Ben"),
  person("Made Up Reader"),
];

/** The members, and the tabs of the two who are always in the chat. */
async function twoWriters() {
  for (const one of [ana, ben, me]) await putMember(one);
  return { a: await connect(ana), b: await connect(ben) };
}

/** A gray line sent beside a state, a second after what happened before. */
function added(who: Person): Line {
  tick();
  return {
    key: `made-up-line-${uuid()}`,
    at: Date.now(),
    byMemberId: ana.memberId,
    what: "added",
    memberIds: [who.memberId],
  };
}

/**
 * Loads a chat every way a screen can, on a new connection, and expects this
 * member to get what they may read and nothing else.
 */
async function loadsOnly(
  who: Person,
  chatId: string,
  {
    may,
    mayNot,
    hiddenLines = [],
    listed = true,
  }: {
    /** Oldest first. All of it was written by others. */
    may: Said[];
    mayNot: Said[];
    hiddenLines?: Line[];
    listed?: boolean;
  },
): Promise<Tab> {
  tick(MINUTE);
  const tab = await connect(who);

  const all = await list(tab);
  const chat = all.chats.find((one) => one.chatId === chatId);
  if (!listed) {
    expect(chat, "a chat they left is off their list").toBeUndefined();
  } else {
    expect(chat!.you.unread, "unread").toBe(may.length);
    expect(chat!.last?.id, "the last message in the list").toBe(may.at(-1)?.id);
    expect(chat!.movedAt).toBe(may.at(-1)?.at);
    expect(all.unread).toBe(may.length ? 1 : 0);
  }

  const opened = await openChat(tab, chatId);
  expect(messageIds(opened.items), "open").toEqual(ids(may));
  expect(opened.chat.you.unread).toBe(may.length);
  expect(opened.firstUnread).toBe(may[0]?.id ?? null);
  expect(opened).toMatchObject({ older: false, newer: false });

  for (const [i, one] of may.entries()) {
    const before = await older(tab, chatId, one.id);
    expect(messageIds(before.items), `older than ${one.text}`).toEqual(
      ids(may.slice(0, i)),
    );
    const after = await newer(tab, chatId, one.id);
    expect(messageIds(after.items), `newer than ${one.text}`).toEqual(
      ids(may.slice(i + 1)),
    );
    const around = await openChat(tab, chatId, one.id);
    expect(messageIds(around.items), `around ${one.text}`).toEqual(ids(may));
  }

  // Naming a message they may not read gets what naming one that doesn't exist
  // gets, so it doesn't even say the message is there.
  const commands = [
    (id: string) =>
      ({ type: "open", requestId: uuid(), chatId, around: id }) as const,
    (id: string) =>
      ({ type: "older", requestId: uuid(), chatId, before: id }) as const,
    (id: string) =>
      ({ type: "newer", requestId: uuid(), chatId, after: id }) as const,
    (id: string) =>
      ({ type: "read", requestId: uuid(), chatId, upTo: id }) as const,
  ];
  const answer = async (command: ReturnType<(typeof commands)[number]>) => ({
    ...((await tab.ask(command)) as MessagesEvent),
    requestId: null,
  });
  for (const command of commands) {
    const nowhere = await answer(command(uuid()));
    expect(nowhere).toMatchObject({ type: "refused", why: "gone" });
    for (const one of mayNot) {
      const made = command(one.id);
      expect(await answer(made), `${made.type}: ${one.text}`).toEqual(nowhere);
    }
  }
  // Refused reading moved nothing.
  if (listed) {
    const now = (await list(tab)).chats.find((one) => one.chatId === chatId)!;
    expect(now.you.unread).toBe(may.length);
  }

  const everythingSent = JSON.stringify(tab.events);
  for (const one of mayNot) {
    expect(everythingSent, one.text).not.toContain(one.text);
    expect(everythingSent, one.text).not.toContain(one.id);
  }
  for (const line of hiddenLines) {
    expect(everythingSent, "a gray line from outside").not.toContain(line.key);
  }
  return tab;
}

describe("Someone added later", () => {
  it("Confirm someone added to a group gets nothing from before, and is told earlier messages are hidden", async () => {
    startClock();
    const { a, b } = await twoWriters();
    const chatId = uuid();
    await putChat(chatId, chatOf([seat(ana), seat(ben)]));
    const before = [
      await say(a, chatId, "Monday plans, first"),
      await say(b, chatId, "Monday plans, second"),
    ];
    const earlier = added(ben);

    tick(24 * 60 * MINUTE);
    const from = Date.now();
    await putChat(
      chatId,
      chatOf(
        [seat(ana), seat(ben), seat(me, { periods: [{ from, until: null }] })],
        { version: 2 },
      ),
      [earlier],
    );
    const since = [
      await say(a, chatId, "Welcome on Tuesday"),
      await say(b, chatId, "Glad you're here"),
    ];

    const tab = await loadsOnly(me, chatId, {
      may: since,
      mayNot: before,
      hiddenLines: [earlier],
    });
    expect((await openChat(tab, chatId)).hidden).toBe(true);
    expect((await older(tab, chatId, since[0].id)).hidden).toBe(true);
    // Those who were there all along aren't told anything is hidden.
    expect((await openChat(a, chatId)).hidden).toBe(false);
  });

  it("Confirm someone added to an event's chat gets everything", async () => {
    const base = startClock();
    const { a, b } = await twoWriters();
    const chatId = uuid();
    const chat = {
      kind: "event",
      event: { kind: "event", id: uuid() },
    } as const;
    const periods = [{ from: base, until: null }];
    await putChat(
      chatId,
      chatOf([seat(ana, { periods }), seat(ben, { periods })], chat),
    );
    const said = [
      await say(a, chatId, "Who's bringing the net"),
      await say(b, chatId, "I will"),
    ];

    tick(24 * 60 * MINUTE);
    await putChat(
      chatId,
      chatOf(
        [seat(ana, { periods }), seat(ben, { periods }), seat(me, { periods })],
        { ...chat, version: 2 },
      ),
    );
    said.push(await say(a, chatId, "Welcome to the event"));

    const tab = await loadsOnly(me, chatId, { may: said, mayNot: [] });
    expect((await openChat(tab, chatId)).hidden).toBe(false);
  });

  it("Confirm in a chapter chat showing earlier messages since Monday, someone added gets what was sent since Monday and nothing older", async () => {
    startClock();
    const { a, b } = await twoWriters();
    const chatId = uuid();
    const settings = { ...CHAPTER_START };
    const inChapter = (who: Person, over = {}) =>
      seat(who, { lets: letsFrom(settings, false, () => false), ...over });
    const chat = { kind: "chapter", settings } as const;
    await putChat(chatId, chatOf([inChapter(ana), inChapter(ben)], chat));
    const sunday = [
      await say(a, chatId, "Sunday, before newcomers could read"),
      await say(b, chatId, "Sunday again"),
    ];

    tick(24 * 60 * MINUTE);
    const monday = Date.now();
    const shown = [await say(a, chatId, "Monday, newcomers will see this")];
    shown.push(await say(b, chatId, "Monday too"));

    tick(24 * 60 * MINUTE);
    await putChat(
      chatId,
      chatOf(
        [
          inChapter(ana),
          inChapter(ben),
          inChapter(me, { periods: [{ from: monday, until: null }] }),
        ],
        { ...chat, version: 2 },
      ),
    );
    shown.push(await say(a, chatId, "Tuesday, after they joined"));

    const tab = await loadsOnly(me, chatId, { may: shown, mayNot: sunday });
    expect((await openChat(tab, chatId)).hidden).toBe(true);
  });
});

describe("Someone who is out", () => {
  for (const leftHow of ["left", "removed"] as const) {
    it(`Confirm someone who ${leftHow === "left" ? "left" : "was removed"} gets what they could see until then and nothing after`, async () => {
      startClock();
      const { a, b } = await twoWriters();
      const chatId = uuid();
      await putChat(chatId, chatOf([seat(ana), seat(ben), seat(me)]));
      const live = await connect(me);
      const before = [
        await say(a, chatId, "While they were here"),
        await say(b, chatId, "Still here"),
      ];

      tick(MINUTE);
      const until = Date.now();
      await putChat(
        chatId,
        chatOf(
          [
            seat(ana),
            seat(ben),
            seat(me, {
              inChat: false,
              leftHow,
              periods: [{ from: 1_000, until }],
            }),
          ],
          { version: 2 },
        ),
      );
      const line = added(ben);
      await putChat(chatId, chatOf([], { version: 1 }), [line]);
      const after = [
        await say(a, chatId, "After they went"),
        await say(b, chatId, "Long after"),
      ];

      await live.caughtUp();
      expect(live.messages().map((m) => m.id)).toEqual(ids(before));
      await loadsOnly(me, chatId, {
        may: before,
        mayNot: after,
        hiddenLines: [line],
        listed: leftHow === "removed",
      });
    });
  }
});

describe("Someone who comes back", () => {
  it("Confirm someone who was out twice gets what they had and what's sent from now on, whatever order HQ's states arrive in", async () => {
    startClock();
    const { a, b } = await twoWriters();
    const chatId = uuid();
    const stay = [seat(ana), seat(ben)];
    const here = [seat(ana), seat(ben), seat(me)];
    await putChat(chatId, chatOf(here));
    clock(MINUTE);
    const had: Said[] = [await say(a, chatId, "First stay, one")];
    const missed: Said[] = [];

    // Out. HQ's state saying so (version 2) never arrives.
    clock(2 * MINUTE);
    const out1 = Date.now();
    clock(3 * MINUTE);
    missed.push(await say(a, chatId, "First time out, one"));
    missed.push(await say(b, chatId, "First time out, two"));

    // Back. Version 3 arrives late, after something was said.
    clock(4 * MINUTE);
    const back1 = Date.now();
    had.push(await say(a, chatId, "Second stay, one"));
    const firstTwo = [
      { from: 1_000, until: out1 },
      { from: back1, until: null },
    ];
    await putChat(
      chatId,
      chatOf([...stay, seat(me, { periods: firstTwo })], { version: 3 }),
    );
    had.push(await say(b, chatId, "Second stay, two"));

    // Out again, and back, before HQ's state saying they're out arrives.
    clock(6 * MINUTE);
    const out2 = Date.now();
    clock(7 * MINUTE);
    missed.push(await say(a, chatId, "Second time out, one"));
    missed.push(await say(b, chatId, "Second time out, two"));
    clock(8 * MINUTE);
    const back2 = Date.now();
    had.push(await say(a, chatId, "Third stay, one"));
    const allThree = [
      firstTwo[0],
      { from: back1, until: out2 },
      { from: back2, until: null },
    ];
    // Version 5 overtakes version 4.
    await putChat(
      chatId,
      chatOf([...stay, seat(me, { periods: allThree })], { version: 5 }),
    );
    const outAgain = seat(me, {
      inChat: false,
      leftHow: "removed",
      periods: [firstTwo[0], { from: back1, until: out2 }],
    });
    await putChat(chatId, chatOf([...stay, outAgain], { version: 4 }));
    // The very first state, sent again.
    await putChat(chatId, chatOf(here, { version: 1 }));

    const live = await connect(me);
    had.push(await say(b, chatId, "Third stay, two"));
    await live.next("message", (e) => e.item.id === had.at(-1)!.id);

    const tab = await loadsOnly(me, chatId, { may: had, mayNot: missed });
    expect((await openChat(tab, chatId)).chat.you.inChat).toBe(true);

    await read(tab, chatId, had.at(-1)!.id);
    const listed = await list(tab);
    expect(listed.chats[0].you.unread).toBe(0);
    expect(listed.unread).toBe(0);
  });

  it("Confirm someone who comes back to an event's chat gets everything", async () => {
    const base = startClock();
    const { a, b } = await twoWriters();
    const chatId = uuid();
    const chat = {
      kind: "event",
      event: { kind: "event", id: uuid() },
    } as const;
    const periods = [{ from: base, until: null }];
    const others = [seat(ana, { periods }), seat(ben, { periods })];
    await putChat(chatId, chatOf([...others, seat(me, { periods })], chat));
    const said = [await say(a, chatId, "Before they dropped out")];

    tick(MINUTE);
    const out = Date.now();
    const gone = [{ from: base, until: out }];
    await putChat(
      chatId,
      chatOf(
        [
          ...others,
          seat(me, { inChat: false, leftHow: "cancelled", periods: gone }),
        ],
        { ...chat, version: 2 },
      ),
    );
    said.push(await say(a, chatId, "While they were out, one"));
    said.push(await say(b, chatId, "While they were out, two"));

    tick(MINUTE);
    // Each stay in an event's chat reaches back to when the chat began.
    await putChat(
      chatId,
      chatOf([...others, seat(me, { periods: [...gone, ...periods] })], {
        ...chat,
        version: 3,
      }),
    );
    said.push(await say(a, chatId, "Good to have you back"));

    await loadsOnly(me, chatId, { may: said, mayNot: [] });
  });
});

describe("A state from HQ that's been overtaken", () => {
  it("Confirm a state with a version already held, or an older one, changes nothing", async () => {
    startClock();
    const { a } = await twoWriters();
    const chatId = uuid();
    await putChat(
      chatId,
      chatOf([seat(ana), seat(me)], { version: 5, name: "The name now" }),
    );
    await putMember(me, { version: 5 });
    await say(a, chatId, "Still the same chat");
    const tab = await connect(me);
    const before = await everything();
    const listed = (await list(tab)).chats;

    for (const version of [5, 4]) {
      const answer = await putChat(
        chatId,
        chatOf([seat(ana), seat(ben)], { version, name: "An old name" }),
      );
      expect(answer).toEqual({ version: 5 });
      expect(
        await putMember(me, {
          version,
          mayUse: false,
          blocked: [ana.memberId],
        }),
      ).toEqual({ version: 5 });
    }

    expect(await everything()).toEqual(before);
    expect((await list(tab)).chats).toEqual(listed);
    expect(tab.closed).toBeNull();
  });
});
