// The list and a chat's messages: how much comes at a time, the order everyone
// sees, and the numbers a chat gives its messages.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callPath } from "../../../../lib/messages/contract.ts";
import {
  chapter,
  connect,
  everything,
  inObject,
  person,
  savedWith,
  sendCommand,
  signed,
  uuid,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  ids,
  list,
  MINUTE,
  newChat,
  newer,
  older,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
  type Said,
} from "./helpers.ts";

beforeEach(begin);
afterEach(end);

describe("The list", () => {
  it("Confirm the list comes 30 chats at a time, newest first, each with its last message, unread count and time, in groups of any size", async () => {
    startClock();
    const me = person("Made Up Reader");
    const other = person("Made Up Writer");
    const crowd = [
      me,
      other,
      ...Array.from({ length: 148 }, (_, i) => person(`Made Up ${i}`)),
    ];
    const chats: { chatId: string; size: number }[] = [];
    chats.push({ chatId: await newChat(crowd), size: 150 });
    for (let i = 1; i < 35; i += 1) {
      chats.push({
        chatId: await newChat([me, other], { name: `Made Up Group ${i}` }),
        size: 2,
      });
    }
    const writer = await connect(other);
    // The chat at place i gets i % 3 + 1 messages, a minute after the one before.
    const last: Said[] = [];
    for (const [i, { chatId }] of chats.entries()) {
      tick(MINUTE);
      for (let k = 0; k <= i % 3; k += 1) {
        last[i] = await say(writer, chatId, `Chat ${i}, message ${k}`);
      }
    }

    const reader = await connect(me);
    const first = await list(reader);
    const second = await list(reader, first.chats.at(-1)!.chatId);

    expect(first.chats.length).toBe(30);
    expect(first.more).toBe(true);
    expect(second.chats.length).toBe(5);
    expect(second.more).toBe(false);
    const all = [...first.chats, ...second.chats];
    expect(all.map((chat) => chat.chatId)).toEqual(
      chats.map((chat) => chat.chatId).reverse(),
    );
    for (const [i, { chatId, size }] of chats.entries()) {
      const shown = all.find((chat) => chat.chatId === chatId)!;
      expect(shown.size, `chat ${i}`).toBe(size);
      expect(shown.you.unread, `chat ${i}`).toBe((i % 3) + 1);
      expect(shown.movedAt, `chat ${i}`).toBe(last[i].at);
      expect(shown.last, `chat ${i}`).toMatchObject({
        kind: "message",
        id: last[i].id,
        text: last[i].text,
        at: last[i].at,
        from: other.memberId,
      });
    }
    expect(first.unread).toBe(35);
    expect(first.you).toMatchObject({ memberId: me.memberId, blocked: [] });
    const big = all.find((chat) => chat.chatId === chats[0].chatId)!;
    expect(big.first.length).toBe(4);
    expect(big.first.map((one) => one.memberId)).not.toContain(me.memberId);

    // What this member wrote themselves is never unread.
    const own = await list(writer);
    expect(own.chats.map((chat) => chat.you.unread)).toEqual(
      own.chats.map(() => 0),
    );
    expect(own.unread).toBe(0);
  }, 60_000);
});

describe("A chat", () => {
  it("Confirm a chat comes 50 messages at a time, going back, forward and around one message", async () => {
    startClock();
    const writers = [1, 2, 3, 4].map((i) => person(`Made Up Writer ${i}`));
    const me = person("Made Up Reader");
    const chatId = await newChat([me, ...writers]);
    const tabs: Tab[] = [];
    for (const one of writers) tabs.push(await connect(one));
    const said: Said[] = [];
    for (let i = 0; i < 120; i += 1) {
      tick(2_000);
      said.push(await say(tabs[i % 4], chatId, `Message ${i}`));
    }
    const reader = await connect(me);

    const opened = await openChat(reader, chatId);
    expect(opened.items.map((item) => item.id)).toEqual(ids(said.slice(70)));
    expect(opened).toMatchObject({
      older: true,
      newer: false,
      hidden: false,
      firstUnread: said[0].id,
    });
    // Unread counting stops at 100: every screen shows "99+" from there.
    expect(opened.chat.you.unread).toBe(100);
    expect(opened.people.length).toBe(5);

    const middle = await older(reader, chatId, said[70].id);
    expect(middle.items.map((item) => item.id)).toEqual(
      ids(said.slice(20, 70)),
    );
    expect(middle.more).toBe(true);
    const start = await older(reader, chatId, said[20].id);
    expect(start.items.map((item) => item.id)).toEqual(ids(said.slice(0, 20)));
    expect(start).toMatchObject({ more: false, hidden: false });

    const onward = await newer(reader, chatId, said[9].id);
    expect(onward.items.map((item) => item.id)).toEqual(
      ids(said.slice(10, 60)),
    );
    expect(onward.more).toBe(true);
    const rest = await newer(reader, chatId, said[99].id);
    expect(rest.items.map((item) => item.id)).toEqual(ids(said.slice(100)));
    expect(rest.more).toBe(false);

    const around = await openChat(reader, chatId, said[60].id);
    expect(around.items.map((item) => item.id)).toEqual(
      ids(said.slice(35, 86)),
    );
    expect(around).toMatchObject({ older: true, newer: true });
  }, 60_000);

  it("Confirm messages sent at the same moment by several people are in the same order for everyone", async () => {
    startClock();
    const people = [1, 2, 3, 4, 5].map((i) => person(`Made Up ${i}`));
    const chatId = await newChat(people);
    const tabs: Tab[] = [];
    for (const one of people) tabs.push(await connect(one));

    // All at once, and on one tick of the clock, so only the chat's own
    // numbering can order them.
    const commands = tabs.flatMap((_, i) =>
      [0, 1, 2].map((k) => ({
        tab: i,
        command: sendCommand(chatId, `From ${i}, ${k}`),
      })),
    );
    const answers = await Promise.all(
      commands.map(({ tab, command }) => tabs[tab].ask(command)),
    );
    const numbers = new Map(
      answers.map((answer, i) => {
        expect(answer.type).toBe("sent");
        const { n } = answer as Extract<typeof answer, { type: "sent" }>;
        return [commands[i].command.messageId, n];
      }),
    );
    expect(new Set(numbers.values()).size).toBe(15);
    const order = [...numbers.keys()].sort(
      (a, b) => numbers.get(a)! - numbers.get(b)!,
    );

    for (const tab of tabs) {
      const opened = await openChat(tab, chatId);
      expect(
        opened.items.map((item) => item.id),
        tab.who.name,
      ).toEqual(order);
      expect(opened.items.map((item) => item.n)).toEqual(
        order.map((id) => numbers.get(id)),
      );
      expect((await list(tab)).chats[0].last?.id).toBe(order.at(-1));
    }
  });

  it("Confirm a gray line sent twice is saved once, in its place among the messages", async () => {
    const base = startClock();
    const [a, b] = [person("Made Up A"), person("Made Up B")];
    const chatId = await newChat([a, b]);
    const tab = await connect(a);
    const before = await say(tab, chatId, "Before the new name");

    tick();
    const line = {
      key: `made-up-line-${uuid()}`,
      at: Date.now(),
      byMemberId: b.memberId,
      what: "named" as const,
      value: "A new made-up name",
    };
    const state = chatOf([seat(a), seat(b)], {
      version: 2,
      name: line.value,
    });
    await putChat(chatId, state, [line]);
    await putChat(chatId, state, [line]);
    const after = await say(tab, chatId, "After it");
    expect(line.at).toBeGreaterThan(base);

    const opened = await openChat(tab, chatId);
    expect(opened.items.map((item) => item.id)).toEqual([
      before.id,
      line.key,
      after.id,
    ]);
    expect(opened.items[1]).toMatchObject({ kind: "line", line });
    expect(opened.chat.name).toBe("A new made-up name");
    // A line is nothing to read.
    const other = await connect(b);
    expect((await openChat(other, chatId)).chat.you.unread).toBe(2);
  });
});

describe("Sending", () => {
  it("Confirm the same message id sent twice makes one message and both get the same answer", async () => {
    startClock();
    const [a, b] = [person("Made Up A"), person("Made Up B")];
    const chatId = await newChat([a, b]);
    const tab = await connect(a);
    const second = await connect(a);
    const other = await connect(b);

    const command = sendCommand(chatId, "Only once, however often it's sent");
    const repeats = [
      command,
      { ...command, requestId: uuid() },
      { ...command, requestId: uuid() },
    ];
    // Two at once, from two tabs, then one after the object has slept.
    const together = await Promise.all([
      tab.ask(repeats[0]),
      second.ask(repeats[1]),
    ]);
    tick(MINUTE);
    await evictDurableObject(chapter());
    const later = await tab.ask(repeats[2]);

    // Each answer names its own request, and otherwise they're one answer.
    const answers = [...together, later].map((answer, i) => {
      expect(answer).toMatchObject({
        type: "sent",
        requestId: repeats[i].requestId,
      });
      return { ...answer, requestId: command.requestId };
    });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(await savedWith(command.text)).toBe(1);
    await other.caughtUp();
    expect(other.messages().map((m) => m.id)).toEqual([command.messageId]);
  });

  it("Confirm a message over 2,000 characters, an empty one, or anything over 16 KB is refused and nothing is saved", async () => {
    startClock();
    const [a, b] = [person("Made Up A"), person("Made Up B")];
    const chatId = await newChat([a, b]);
    const tab = await connect(a);
    const other = await connect(b);

    for (const [text, why] of [
      ["x".repeat(2_001), "too-long"],
      ["", "empty"],
      [" \n\t ", "empty"],
    ]) {
      const command = sendCommand(chatId, text);
      expect(await tab.ask(command)).toEqual({
        type: "refused",
        requestId: command.requestId,
        why,
      });
    }
    // Over the limit for one thing sent, though its words are short.
    tab.socket.send(
      JSON.stringify({
        ...sendCommand(chatId, "Short words in a huge envelope"),
        padding: "x".repeat(16 * 1024),
      }),
    );
    expect(await tab.next("refused", (e) => e.requestId === null)).toEqual({
      type: "refused",
      requestId: null,
      why: "too-long",
    });
    await other.caughtUp();
    expect(other.messages()).toEqual([]);
    expect((await everything()).messages).toEqual([]);

    const longest = sendCommand(chatId, "x".repeat(2_000));
    expect(await tab.ask(longest)).toMatchObject({ type: "sent" });
  });

  it("Confirm the number of a chat's erased newest message is never used again", async () => {
    startClock();
    const [a, b] = [person("Made Up A"), person("Made Up B")];
    const chatId = await newChat([a, b]);
    const tab = await connect(a);
    const said = [];
    for (const text of ["One", "Two", "Three"]) {
      said.push(await say(tab, chatId, text));
    }
    // Erasing a message altogether, as happens once it's old enough.
    const erase = (n: number) =>
      inObject((state) => {
        state.storage.sql.exec(
          "DELETE FROM messages WHERE chat_id = ? AND n >= ?",
          chatId,
          n,
        );
      });
    const used = said.map((one) => one.n);

    await erase(said[2].n);
    const fourth = await say(tab, chatId, "Four");
    expect(used).not.toContain(fourth.n);
    expect(fourth.n).toBeGreaterThan(Math.max(...used));
    used.push(fourth.n);

    // With the chat emptied, a newer state from HQ and a sleep in between.
    await erase(0);
    await putChat(
      chatId,
      chatOf([seat(a), seat(b)], { version: 2, name: "Renamed" }),
    );
    await evictDurableObject(chapter());
    const fifth = await say(tab, chatId, "Five");
    expect(fifth.n).toBeGreaterThan(Math.max(...used));
  });
});

describe("The daily check", () => {
  it("Confirm comparing versions names the chats to send again and the ones HQ doesn't have", async () => {
    const people = [person("Made Up A"), person("Made Up B")];
    const same = await newChat(people, { version: 3 });
    const behind = await newChat(people, { version: 3 });
    const unlisted = await newChat(people, { version: 3 });
    const missing = uuid();

    const response = await signed("POST", callPath("versions"), {
      chats: [
        { id: same, version: 3 },
        { id: behind, version: 4 },
        { id: missing, version: 1 },
      ],
    });
    expect(response.status).toBe(200);
    const { send, unknown } = (await response.json()) as {
      send: string[];
      unknown: string[];
    };
    expect(send.sort()).toEqual([behind, missing].sort());
    expect(unknown).toEqual([unlisted]);
  });
});
