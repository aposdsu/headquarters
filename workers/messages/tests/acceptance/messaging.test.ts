// Sending a message: who gets it, what saving it costs, what someone outside the
// chat learns, what a failure reaches, and what sleeping keeps.
import { evictDurableObject, reset, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COMMANDS,
  readCommand,
  type CommandOf,
  type CommandType,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import {
  chapter,
  closeTabs,
  connect,
  everything,
  inObject,
  makeChat,
  person,
  savedWith,
  sendCommand,
  uuid,
  type Tab,
} from "./service.ts";

beforeEach(reset);
afterEach(closeTabs);

type Cursors = { rowsWritten: number }[];
type Counted = { cursors: Cursors; stop: () => void };

/** Keeps the cursor of every statement the object runs from now on. */
function countWrites(): Promise<void> {
  return runInDurableObject(chapter(), (instance, state) => {
    const sql = state.storage.sql;
    const exec = sql.exec;
    const cursors: Cursors = [];
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...bindings: unknown[]) => {
        const cursor = exec.call(sql, query, ...bindings);
        cursors.push(cursor);
        return cursor;
      },
    });
    (instance as unknown as { counted: Counted }).counted = {
      cursors,
      stop: () => {
        Reflect.deleteProperty(sql, "exec");
      },
    };
  });
}

/** The rows written since `countWrites`, by the database's own count. */
function rowsWritten(): Promise<number> {
  return runInDurableObject(chapter(), (instance) => {
    const { counted } = instance as unknown as { counted: Counted };
    counted.stop();
    return counted.cursors.reduce((sum, one) => sum + one.rowsWritten, 0);
  });
}

describe("A message in a chat of 150 people", () => {
  it("Confirm a message in a chat of 150 is saved once with 2 rows written, and every open connection of the other 149 gets it", async () => {
    const people = Array.from({ length: 150 }, (_, i) =>
      person(`Made Up ${i}`),
    );
    const chatId = await makeChat(people);
    const outsider = person("Made Up Outsider");
    await makeChat([outsider]);

    const [sender, ...others] = people;
    const writer = await connect(sender);
    const readers: Tab[] = [];
    for (const one of others) readers.push(await connect(one));
    // Some have HQ open in a second tab.
    for (const one of others.slice(0, 3)) readers.push(await connect(one));
    const stranger = await connect(outsider);

    const command = sendCommand(chatId, "Meet by the big oak at six");
    await countWrites();
    const sent = await writer.ask(command);
    expect(sent).toMatchObject({
      type: "sent",
      chatId,
      messageId: command.messageId,
    });
    const written = await rowsWritten();

    const { n, at } = sent as Extract<MessagesEvent, { type: "sent" }>;
    for (const reader of readers) {
      await reader.next("message");
      await reader.caughtUp();
      expect(reader.messages(), reader.who.name).toEqual([
        expect.objectContaining({
          id: command.messageId,
          chatId,
          n,
          at,
          from: sender.memberId,
          text: command.text,
        }),
      ]);
    }
    await stranger.caughtUp();
    expect(stranger.messages(), "someone outside the chat").toEqual([]);

    expect(await savedWith(command.text)).toBe(1);
    expect(written, "rows written to save it").toBe(2);

    // The browser sends it again when no answer reached it.
    const again = await writer.ask({ ...command, requestId: uuid() });
    expect(again).toMatchObject({ type: "sent", n, at });
    expect(await savedWith(command.text)).toBe(1);
  }, 120_000);
});

/**
 * A valid example of every command. A command added to the contract without one
 * here fails the type check.
 */
const EXAMPLES: {
  [T in CommandType]: (requestId: string, chatId: string) => CommandOf<T>;
} = {
  list: (requestId) => ({ type: "list", requestId }),
  open: (requestId, chatId) => ({ type: "open", requestId, chatId }),
  leave: (requestId) => ({ type: "leave", requestId }),
  older: (requestId, chatId) => ({
    type: "older",
    requestId,
    chatId,
    before: uuid(),
  }),
  newer: (requestId, chatId) => ({
    type: "newer",
    requestId,
    chatId,
    after: uuid(),
  }),
  send: (requestId, chatId) => ({
    type: "send",
    requestId,
    chatId,
    messageId: uuid(),
    text: "Let me in",
  }),
  read: (requestId, chatId) => ({
    type: "read",
    requestId,
    chatId,
    upTo: uuid(),
  }),
  visible: (requestId) => ({
    type: "visible",
    requestId,
    visible: true,
    messages: true,
  }),
  "pin-chat": (requestId, chatId) => ({
    type: "pin-chat",
    requestId,
    chatId,
    pinned: true,
  }),
  mute: (requestId, chatId) => ({
    type: "mute",
    requestId,
    chatId,
    until: "for-good",
    mentions: true,
  }),
  archive: (requestId, chatId) => ({
    type: "archive",
    requestId,
    chatId,
    archived: true,
  }),
  "delete-chat": (requestId, chatId) => ({
    type: "delete-chat",
    requestId,
    chatId,
  }),
  mark: (requestId, chatId) => ({
    type: "mark",
    requestId,
    chatIds: [chatId],
    unread: true,
    upTo: Date.now(),
  }),
  edit: (requestId, chatId) => ({
    type: "edit",
    requestId,
    chatId,
    messageId: uuid(),
    text: "Changed",
  }),
  delete: (requestId, chatId) => ({
    type: "delete",
    requestId,
    chatId,
    messageId: uuid(),
  }),
  attach: (requestId, chatId) => ({
    type: "attach",
    requestId,
    chatId,
    files: [
      {
        kind: "file",
        id: uuid(),
        name: "notes.pdf",
        type: "application/pdf",
        size: 10,
      },
    ],
  }),
  links: (requestId, chatId) => ({
    type: "links",
    requestId,
    chatId,
    fileIds: [uuid()],
  }),
  "read-link": (requestId) => ({
    type: "read-link",
    requestId,
    address: "https://made-up.test/page",
  }),
  "remove-card": (requestId, chatId) => ({
    type: "remove-card",
    requestId,
    chatId,
    messageId: uuid(),
    removed: true,
  }),
  media: (requestId, chatId) => ({
    type: "media",
    requestId,
    chatId,
    kind: "photos",
    before: null,
  }),
  pin: (requestId, chatId) => ({
    type: "pin",
    requestId,
    chatId,
    messageId: uuid(),
  }),
  vote: (requestId, chatId) => ({
    type: "vote",
    requestId,
    chatId,
    messageId: uuid(),
    options: [0],
  }),
  "end-poll": (requestId, chatId) => ({
    type: "end-poll",
    requestId,
    chatId,
    messageId: uuid(),
    ended: true,
  }),
  voters: (requestId, chatId) => ({
    type: "voters",
    requestId,
    chatId,
    messageId: uuid(),
  }),
  typing: (requestId, chatId) => ({ type: "typing", requestId, chatId }),
  react: (requestId, chatId) => ({
    type: "react",
    requestId,
    chatId,
    messageId: uuid(),
    emoji: "👍",
  }),
  remove: (requestId, chatId) => ({
    type: "remove",
    requestId,
    chatId,
    messageId: uuid(),
  }),
  search: (requestId, chatId) => ({
    type: "search",
    requestId,
    chatId,
    text: "oak",
  }),
};

describe("A chat someone isn't in", () => {
  it("Confirm every command about a chat someone isn't in is answered as for a chat that doesn't exist", async () => {
    const inside = [person("Made Up Insider"), person("Made Up Second")];
    const chatId = await makeChat(inside);
    const outsider = person("Made Up Outsider");
    await makeChat([outsider]);
    const member = await connect(inside[0]);
    const tab = await connect(outsider);
    const first = sendCommand(chatId, "Only for the two of us");
    await member.ask(first);
    const before = await everything();

    let compared = 0;
    for (const type of COMMANDS) {
      const answer = async (about: string) => {
        const command = EXAMPLES[type](uuid(), about);
        // An example the contract refuses would be answered the same anywhere.
        expect(readCommand(JSON.stringify(command)).ok, type).toBe(true);
        // A real message, where the command names one.
        const real =
          "messageId" in command && type !== "send"
            ? { ...command, messageId: first.messageId }
            : command;
        const { requestId, ...rest } = (await tab.ask(real)) as Extract<
          MessagesEvent,
          { type: "refused" }
        >;
        expect(requestId, type).toBe(command.requestId);
        return rest;
      };
      const example = EXAMPLES[type](uuid(), chatId);
      if (!("chatId" in example) && !("chatIds" in example)) continue;

      const there = await answer(chatId);
      const nowhere = await answer(uuid());
      expect(there, type).toEqual(nowhere);
      if ("chatId" in example) {
        expect(there, type).toEqual({ type: "refused", why: "not-found" });
      }
      compared += 1;
    }

    expect(compared).toBeGreaterThan(20);
    expect((await everything()).messages).toEqual(before.messages);
    await member.caughtUp();
    expect(
      member.messages().filter((m) => m.from !== inside[0].memberId),
    ).toEqual([]);
  });
});

describe("A command that throws", () => {
  it("Confirm when a command throws, only its sender gets an error and everyone else's messages go on", async () => {
    const people = [
      person("Made Up A"),
      person("Made Up B"),
      person("Made Up C"),
    ];
    const chatId = await makeChat(people);
    const [a, b, c] = [
      await connect(people[0]),
      await connect(people[1]),
      await connect(people[2]),
    ];

    // The database itself refuses the next save.
    await inObject((state) => {
      state.storage.sql.exec(
        `CREATE TRIGGER made_up_failure BEFORE INSERT ON messages
         BEGIN SELECT RAISE(ABORT, 'made-up failure'); END`,
      );
    });
    const failing = sendCommand(chatId, "This one cannot be saved");
    expect(await a.ask(failing)).toEqual({
      type: "refused",
      requestId: failing.requestId,
      why: "failed",
    });
    await inObject((state) => {
      state.storage.sql.exec("DROP TRIGGER made_up_failure");
    });

    for (const other of [b, c]) {
      await other.caughtUp();
      expect(other.messages()).toEqual([]);
      expect(
        other.events.filter((e) => e.type === "refused" && e.why === "failed"),
      ).toEqual([]);
    }
    expect(await savedWith(failing.text)).toBe(0);

    const fromB = sendCommand(chatId, "Still here");
    expect(await b.ask(fromB)).toMatchObject({ type: "sent" });
    for (const other of [a, c]) {
      await other.next("message", (e) => e.item.id === fromB.messageId);
    }
    // And its sender's connection still works, the same message included.
    expect(await a.ask({ ...failing, requestId: uuid() })).toMatchObject({
      type: "sent",
      messageId: failing.messageId,
    });
    await b.next("message", (e) => e.item.id === failing.messageId);
    expect([a.closed, b.closed, c.closed]).toEqual([null, null, null]);
  });
});

describe("An object that was put to sleep", () => {
  it("Confirm connections stay open while the object sleeps and the next message still arrives", async () => {
    const people = [person("Made Up A"), person("Made Up B")];
    const chatId = await makeChat(people);
    const a = await connect(people[0]);
    const b = await connect(people[1]);
    await runInDurableObject(chapter(), (instance) => {
      (instance as unknown as { awake?: true }).awake = true;
    });

    await evictDurableObject(chapter());

    const command = sendCommand(chatId, "Are you still there");
    expect(await a.ask(command)).toMatchObject({ type: "sent" });
    const arrived = await b.next("message");
    expect(arrived.item).toMatchObject({
      id: command.messageId,
      from: people[0].memberId,
      text: command.text,
    });
    expect([a.closed, b.closed]).toEqual([null, null]);
    const stillAwake = await runInDurableObject(
      chapter(),
      (instance) => (instance as unknown as { awake?: true }).awake,
    );
    expect(stillAwake, "the object really had gone to sleep").toBeUndefined();
  });
});
