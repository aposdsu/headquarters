// A new one-to-one or group shows only to whoever started it until someone has
// written in it.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ChatState,
  Line,
  MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { CHAPTER_START, letsFrom } from "../../../../lib/messages/may.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  putMember,
  sendCommand,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  list,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
} from "./helpers.ts";

beforeEach(begin);
afterEach(end);

const KINDS = ["direct", "group"] as const;

/** The members, known to the service and in no chat yet. */
async function members(...names: string[]) {
  startClock();
  const people = names.map((name) => person(`Made Up ${name}`));
  for (const one of people) await putMember(one);
  return people;
}

/** A gray line, a second after what happened before. */
function gray(change: Record<string, unknown>): Line {
  tick();
  return {
    key: `made-up-line-${uuid()}`,
    at: Date.now(),
    ...change,
  } as Line;
}
const named = () => gray({ what: "named", value: "Made Up New Name" });
const added = (who: Person) =>
  gray({ what: "added", memberIds: [who.memberId] });

/** A new chat of these, started by the first unless it says otherwise. */
async function newChatOf(
  people: Person[],
  over: Partial<ChatState> = {},
  lines: Line[] = [],
) {
  const chatId = uuid();
  const state = chatOf(
    people.map((one) => seat(one)),
    { startedBy: people[0].memberId, ...over },
  );
  await putChat(chatId, state, lines);
  return { chatId, state };
}

/** What a tab was told about chats and what's in them, once all has arrived. */
async function told(tab: Tab, from = 0): Promise<MessagesEvent[]> {
  await tab.caughtUp();
  return tab.events
    .slice(from)
    .filter((event) => ["changed", "message", "sent"].includes(event.type));
}
const typesOf = (events: MessagesEvent[]) => events.map((event) => event.type);

const listedBy = async (tab: Tab) =>
  (await list(tab)).chats.map((chat) => chat.chatId);

const NOTHING = {
  chats: [],
  more: false,
  unread: 0,
  archived: 0,
  archivedUnread: 0,
};

describe("A new chat nobody has written in", () => {
  for (const kind of KINDS) {
    it(`Confirm a new ${kind === "direct" ? "one-to-one" : "group"} shows only to whoever started it, and nobody else hears of it or its changes`, async () => {
      const [starter, other, third] = await members(
        "Starter",
        "Other",
        "Third",
      );
      const first = await connect(starter);
      const others = [await connect(other), await connect(other)];
      const later = await connect(third);
      const people = [starter, other];
      const group = kind === "group";
      const { chatId, state } = await newChatOf(people, {
        kind,
        name: group ? "Made Up Group" : null,
      });

      const change = async (
        version: number,
        over: Partial<ChatState>,
        lines: Line[],
      ) => putChat(chatId, { ...state, version, ...over }, lines);
      if (group) {
        const renamed = { name: "Made Up New Name" };
        await change(2, renamed, [named()]);
        await change(
          3,
          { ...renamed, people: [...people, third].map((one) => seat(one)) },
          [added(third)],
        );
      } else {
        await change(2, { takesMessages: false }, [
          gray({ what: "described" }),
        ]);
        await change(3, {}, [gray({ what: "photographed" })]);
      }

      const theirs = await told(first);
      expect(typesOf(theirs), "whoever started it hears all of it").toEqual([
        "changed",
        "message",
        "changed",
        "message",
        "changed",
      ]);
      const mine = await list(first);
      expect(mine.chats.map((chat) => chat.chatId)).toEqual([chatId]);

      for (const tab of [...others, later]) {
        expect(await told(tab)).toEqual([]);
        expect(await list(tab)).toMatchObject(NOTHING);
      }

      // Still so after a sleep, and on a new connection.
      await evictDurableObject(chapter());
      expect(await list(await connect(other))).toMatchObject(NOTHING);
      expect(await listedBy(await connect(starter))).toEqual([chatId]);
    });
  }

  it("Confirm a new chat whose starter HQ no longer knows is kept from everyone in it", async () => {
    const people = await members("One", "Two");
    const tabs = [await connect(people[0]), await connect(people[1])];
    for (const kind of KINDS) {
      await newChatOf(people, { kind, startedBy: undefined }, [named()]);
    }
    for (const tab of tabs) {
      expect(await told(tab)).toEqual([]);
      expect(await list(tab)).toMatchObject(NOTHING);
    }
  });

  for (const [who, startedByThem] of [
    ["someone else started", true],
    ["whose starter HQ no longer knows", false],
  ] as const) {
    it(`Confirm someone can open and write in a new chat ${who}`, async () => {
      const [starter, other] = await members("Starter", "Other");
      const line = named();
      const { chatId } = await newChatOf(
        [starter, other],
        { startedBy: startedByThem ? starter.memberId : undefined },
        [line],
      );
      const tab = await connect(other);

      const opened = await openChat(tab, chatId);
      expect(opened.chat.chatId).toBe(chatId);
      expect(opened.items.map((item) => item.id)).toEqual([line.key]);
      // Opening it isn't writing in it.
      expect(await list(tab)).toMatchObject(NOTHING);

      await say(tab, chatId, "Leaving at eight");
      expect(await listedBy(tab)).toEqual([chatId]);
    });
  }
});

describe("The first message in a new chat", () => {
  for (const kind of KINDS) {
    for (const who of ["whoever started it", "someone else"] as const) {
      it(`Confirm the first message in a new ${kind === "direct" ? "one-to-one" : "group"}, from ${who}, brings the whole chat just before it to every tab that didn't know of it`, async () => {
        const [starter, other, third] = await members(
          "Starter",
          "Other",
          "Third",
        );
        const people =
          kind === "direct" ? [starter, other] : [starter, other, third];
        const writer = who === "someone else" ? other : starter;
        const { chatId } = await newChatOf(people, {
          kind,
          name: kind === "group" ? "Made Up Group" : null,
        });
        const tabs: { of: Person; tab: Tab }[] = [];
        for (const one of people) {
          tabs.push({ of: one, tab: await connect(one) });
          tabs.push({ of: one, tab: await connect(one) });
        }
        const sender = tabs.find((t) => t.of === writer)!.tab;

        const command = sendCommand(chatId, "Leaving at eight");
        expect(await sender.ask(command)).toMatchObject({ type: "sent" });

        for (const { of, tab } of tabs) {
          const isNew = of !== starter;
          const got = await told(tab);
          const last = tab === sender ? "sent" : "message";
          expect(typesOf(got), of.name).toEqual(
            isNew ? ["changed", last] : [last],
          );
          const [changed] = got;
          if (changed.type !== "changed") continue;
          expect(changed, of.name).toMatchObject({
            chatId,
            messages: [],
            people: null,
            chat: {
              chatId,
              last: { id: command.messageId },
              you: { unread: of === writer ? 0 : 1 },
            },
          });
          // The whole chat, as their list has it.
          expect((await list(tab)).chats).toEqual([changed.chat]);
        }

        const before = tabs.map(({ tab }) => tab.events.length);
        await say(sender, chatId, "From the north lot");
        // Sent again, as when its answer never arrived.
        await sender.ask({ ...command, requestId: uuid() });
        for (const [i, { of, tab }] of tabs.entries()) {
          expect(typesOf(await told(tab, before[i])), of.name).toEqual(
            tab === sender ? ["sent", "sent"] : ["message"],
          );
        }
      });
    }
  }

  it("Confirm the gray lines from before are there once the others get the chat, as far as their time in it reaches", async () => {
    const [starter, early, late] = await members("Starter", "Early", "Late");
    const first = named();
    const { chatId, state } = await newChatOf([starter, early], {}, [first]);
    const second = added(late);
    await putChat(
      chatId,
      {
        ...state,
        version: 2,
        people: [
          seat(starter),
          seat(early),
          seat(late, { periods: [{ from: second.at, until: null }] }),
        ],
      },
      [second],
    );
    const tabs = [await connect(early), await connect(late)];
    tick();
    const writer = await connect(starter);
    const message = await say(writer, chatId, "Hello both");

    for (const [tab, lines] of [
      [tabs[0], [first, second]],
      [tabs[1], [second]],
    ] as const) {
      await tab.next("message", (e) => e.item.id === message.id);
      const { items } = await openChat(tab, chatId);
      expect(
        items.map((item) => item.id),
        tab.who.name,
      ).toEqual([...lines.map((line) => line.key), message.id]);
    }
  });

  it("Confirm someone taken out before the first message hears nothing of it and doesn't have the chat listed", async () => {
    const [starter, stays, goes] = await members("Starter", "Stays", "Goes");
    const { chatId, state } = await newChatOf([starter, stays, goes]);
    const tab = await connect(goes);
    tick();
    const until = Date.now();
    await putChat(chatId, {
      ...state,
      version: 2,
      people: [
        seat(starter),
        seat(stays),
        seat(goes, {
          inChat: false,
          leftHow: "removed",
          periods: [{ from: 1_000, until }],
        }),
      ],
    });
    tick();
    const staying = await connect(stays);
    const writer = await connect(starter);
    const message = await say(writer, chatId, "Without you");
    await staying.next("message", (e) => e.item.id === message.id);

    expect(await told(tab), "neither event").toEqual([]);
    expect(await list(tab), "on no list of theirs").toMatchObject(NOTHING);
    await evictDurableObject(chapter());
    expect(await list(await connect(goes))).toMatchObject(NOTHING);
  });
});

describe("An event's chat and a chapter chat", () => {
  for (const [what, over] of [
    [
      "an event's chat",
      { kind: "event", event: { kind: "event", id: uuid() } },
    ],
    ["a chapter chat", { kind: "chapter", settings: CHAPTER_START }],
  ] as const) {
    it(`Confirm ${what} shows to its people before anyone writes in it`, async () => {
      const [member] = await members("Member");
      const tab = await connect(member);
      const chatId = uuid();
      const line = named();
      await putChat(
        chatId,
        chatOf(
          [
            seat(member, {
              lets:
                over.kind === "chapter"
                  ? letsFrom(CHAPTER_START, false, () => false)
                  : [],
            }),
          ],
          over,
        ),
        [line],
      );

      const got = await told(tab);
      expect(typesOf(got).sort()).toEqual(["changed", "message"]);
      expect(await listedBy(tab)).toEqual([chatId]);
    });
  }
});

describe("A chat someone has written in", () => {
  const erase = (query: string, ...values: unknown[]) =>
    inObject((state) => {
      state.storage.sql.exec(query, ...values);
    });

  for (const [what, happens] of [
    [
      "its only message is deleted",
      (id: string) =>
        erase(
          "UPDATE messages SET deleted_at = ? WHERE id = ?",
          Date.now(),
          id,
        ),
    ],
    [
      "its only message is erased",
      (id: string) => erase("DELETE FROM messages WHERE id = ?", id),
    ],
    ["all that was in it is erased", () => erase("DELETE FROM messages")],
    ["the object has slept", () => evictDurableObject(chapter())],
  ] as const) {
    it(`Confirm a chat stays known to its people after ${what}`, async () => {
      const [starter, other] = await members("Starter", "Other");
      const { chatId, state } = await newChatOf([starter, other], {}, [
        named(),
      ]);
      const writer = await connect(starter);
      const message = await say(writer, chatId, "The only one");

      await happens(message.id);

      const tab = await connect(other);
      expect(await listedBy(tab)).toEqual([chatId]);
      await putChat(chatId, { ...state, version: 2, name: "Renamed since" });
      expect(typesOf(await told(tab))).toEqual(["changed"]);
      expect(await listedBy(tab)).toEqual([chatId]);

      // It isn't new to anyone a second time.
      const from = tab.events.length;
      await say(writer, chatId, "Another");
      expect(typesOf(await told(tab, from))).toEqual(["message"]);
    });
  }
});

/** The rows written while this runs, by the database's own count. */
async function rowsWrittenBy(run: () => Promise<unknown>): Promise<number> {
  const cursors: { rowsWritten: number }[] = [];
  await inObject((state) => {
    const sql = state.storage.sql;
    const exec = sql.exec;
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...bindings: unknown[]) => {
        const cursor = exec.call(sql, query, ...bindings);
        cursors.push(cursor);
        return cursor;
      },
    });
  });
  await run();
  return inObject((state) => {
    Reflect.deleteProperty(state.storage.sql, "exec");
    return cursors.reduce((sum, one) => sum + one.rowsWritten, 0);
  });
}

describe("What the first message costs", () => {
  for (const who of ["whoever started it", "someone else"] as const) {
    it(`Confirm the first message in a new chat, from ${who} with it open, writes two rows`, async () => {
      const [starter, other] = await members("Starter", "Other");
      const { chatId } = await newChatOf([starter, other], {}, [named()]);
      const tabs = [await connect(starter), await connect(other)];
      const sender = tabs[who === "someone else" ? 1 : 0];
      await openChat(sender, chatId);

      const written = await rowsWrittenBy(() =>
        say(sender, chatId, "The first"),
      );
      expect(written, "rows written to send it").toBe(2);
    });
  }
});
