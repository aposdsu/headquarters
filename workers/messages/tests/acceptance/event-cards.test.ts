// Sharing an event in a chat. The service keeps only which event it is, and HQ
// says what each member may see of it.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Command } from "../../../../lib/messages/contract.ts";
import { CHAPTER_START, letsFrom } from "../../../../lib/messages/may.ts";
import {
  chapter,
  connect,
  everything,
  inObject,
  person,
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
  messageIds,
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
} from "./helpers.ts";

beforeEach(begin);
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const cardFor = (eventId: string) => ({ kind: "event", eventId });

/** A message that shares an event. */
const sharing = (chatId: string, eventId: string, text = "") =>
  ({ ...sendCommand(chatId, text), event: eventId }) satisfies Command;

/** Sends one that shares an event, a second after whatever happened before. */
async function share(tab: Tab, chatId: string, eventId: string, text = "") {
  tick();
  const command = sharing(chatId, eventId, text);
  expect(await tab.ask(command), "the event is accepted").toMatchObject({
    type: "sent",
    messageId: command.messageId,
  });
  return command;
}

/** A message as it's found in what was loaded. */
const found = <T extends { id: string }>(items: T[], id: string) =>
  items.find((item) => item.id === id);

const lastOf = async (tab: Tab, chatId: string) =>
  (await list(tab)).chats.find((chat) => chat.chatId === chatId)?.last;

async function twoPeople() {
  startClock();
  const [me, other] = [person("Made Up Sharer"), person("Made Up Reader")];
  const chatId = await newChat([me, other]);
  return {
    other,
    chatId,
    writer: await connect(me),
    reader: await connect(other),
  };
}

describe("Sharing an event", () => {
  for (const [what, text] of [
    ["with words", "Are you going to this"],
    ["with no words", ""],
  ] as const) {
    it(`Confirm an event shared ${what} arrives with its card and comes back the same from every way of reading`, async () => {
      const { other, chatId, writer, reader } = await twoPeople();
      const before = await say(writer, chatId, "Before it");
      const eventId = uuid();
      const command = await share(writer, chatId, eventId, text);
      const id = command.messageId;
      const expected = {
        id,
        text,
        gone: null,
        card: cardFor(eventId),
      };

      const live = await reader.next("message", (e) => e.item.id === id);
      expect(live.item, "as it arrives").toMatchObject(expected);
      expect(await lastOf(reader, chatId), "last on the list").toMatchObject(
        expected,
      );
      const after = await say(writer, chatId, "After it");

      // Saved, so it holds after a sleep and on a later connection.
      await evictDurableObject(chapter());
      for (const tab of [await connect(other), await connect(writer.who)]) {
        const opened = await openChat(tab, chatId);
        expect(found(opened.items, id), "opened").toMatchObject(expected);
        expect(
          found((await older(tab, chatId, after.id)).items, id),
          "going back",
        ).toMatchObject(expected);
        expect(
          found((await newer(tab, chatId, before.id)).items, id),
          "going forward",
        ).toMatchObject(expected);
      }
    });
  }

  it("Confirm a message that shares no event has no card, also with an event's address in its words", async () => {
    const { chatId, writer, reader } = await twoPeople();
    const eventId = uuid();
    const shared = await share(writer, chatId, eventId);
    const linked = await say(
      writer,
      chatId,
      `See http://hq.made-up.test/events/${eventId}`,
    );

    const live = await reader.next("message", (e) => e.item.id === linked.id);
    expect(live.item).toMatchObject({ text: linked.text, card: null });
    const { items } = await openChat(reader, chatId);
    expect(found(items, linked.id)).toMatchObject({ card: null });
    expect(found(items, shared.messageId)).toMatchObject({
      card: cardFor(eventId),
    });
    expect(await lastOf(reader, chatId)).toMatchObject({
      id: linked.id,
      card: null,
    });
  });

  it("Confirm sharing an event takes being allowed to add as well as to write, and a refused one isn't saved", async () => {
    startClock();
    const [officer, member] = [
      person("Made Up Officer"),
      person("Made Up Member"),
    ];
    const chatId = await newChat([officer, member]);
    const settings = { ...CHAPTER_START, add: "admins" as const };
    const seatOf = (who: Person, isAdmin: boolean) =>
      seat(who, {
        isAdmin,
        lets: letsFrom(settings, isAdmin, () => false),
      });
    await putChat(
      chatId,
      chatOf([seatOf(officer, true), seatOf(member, false)], {
        kind: "chapter",
        settings,
        version: 2,
      }),
    );
    const theirs = await connect(member);
    const officers = await connect(officer);
    // They may write here.
    await say(theirs, chatId, "Words are fine");
    const saved = (await everything()).messages;

    for (const text of ["", "Look at this"]) {
      const command = sharing(chatId, uuid(), text);
      expect(await theirs.ask(command)).toEqual({
        type: "refused",
        requestId: command.requestId,
        why: "not-allowed",
      });
    }
    expect((await everything()).messages, "nothing was saved").toEqual(saved);
    await officers.caughtUp();
    expect(officers.messages()).toHaveLength(1);

    const eventId = uuid();
    const allowed = await share(officers, chatId, eventId);
    const arrived = await theirs.next(
      "message",
      (e) => e.item.id === allowed.messageId,
    );
    expect(arrived.item).toMatchObject({ card: cardFor(eventId) });
  });

  it("Confirm a shared event sent again gets the same answer and is saved once", async () => {
    const { chatId, writer, reader } = await twoPeople();
    const eventId = uuid();
    const command = sharing(chatId, eventId);
    const first = await writer.ask(command);
    expect(first).toMatchObject({ type: "sent" });
    tick(MINUTE);
    const requestId = uuid();
    expect(await writer.ask({ ...command, requestId })).toEqual({
      ...first,
      requestId,
    });

    const { items } = await openChat(reader, chatId);
    expect(messageIds(items)).toEqual([command.messageId]);
    expect(found(items, command.messageId)).toMatchObject({
      card: cardFor(eventId),
    });
    expect((await everything()).messages).toHaveLength(1);
    expect(reader.messages(), "passed on once").toHaveLength(1);
  });

  it("Confirm someone who isn't in the chat, or wasn't when it was sent, never gets the card", async () => {
    startClock();
    const [me, other, gone, late, stranger] = [
      person("Made Up Sharer"),
      person("Made Up Reader"),
      person("Made Up Removed"),
      person("Made Up Latecomer"),
      person("Made Up Stranger"),
    ];
    const chatId = await newChat([me, other, gone]);
    // Each has a chat of their own, so they can connect and have a list.
    await newChat([late, stranger], { name: "Made Up Other Group" });
    const writer = await connect(me);
    const reader = await connect(other);
    const removed = await connect(gone);
    const before = await say(writer, chatId, "Everyone here gets this");

    tick(MINUTE);
    const until = Date.now();
    const without = seat(gone, {
      inChat: false,
      leftHow: "removed",
      periods: [{ from: 1_000, until }],
    });
    await putChat(
      chatId,
      chatOf([seat(me), seat(other), without], { version: 2 }),
    );
    tick(MINUTE);
    const eventId = uuid();
    const shared = await share(writer, chatId, eventId);
    await reader.next("message", (e) => e.item.id === shared.messageId);
    expect(await lastOf(reader, chatId)).toMatchObject({
      card: cardFor(eventId),
    });

    tick(MINUTE);
    await putChat(
      chatId,
      chatOf(
        [
          seat(me),
          seat(other),
          without,
          seat(late, { periods: [{ from: Date.now(), until: null }] }),
        ],
        { version: 3 },
      ),
    );
    const after = await say(writer, chatId, "Said once they had joined");

    const outsiders = [
      removed,
      await connect(gone),
      await connect(late),
      await connect(stranger),
    ];
    for (const tab of outsiders) {
      await list(tab);
      for (const about of [
        { type: "open" },
        { type: "open", around: shared.messageId },
        { type: "older", before: after.id },
        { type: "older", before: shared.messageId },
        { type: "newer", after: before.id },
        { type: "newer", after: shared.messageId },
      ] as const)
        await tab.ask({ ...about, requestId: uuid(), chatId });
      await tab.caughtUp();
      const heard = JSON.stringify(tab.events);
      expect(heard, tab.who.name).not.toContain(eventId);
      expect(
        tab.messages().map((m) => m.id),
        tab.who.name,
      ).not.toContain(shared.messageId);
    }
  });

  it("Confirm a shared event that was deleted has no card", async () => {
    const { chatId, writer, reader } = await twoPeople();
    const before = await say(writer, chatId, "Before it");
    const eventId = uuid();
    const command = await share(writer, chatId, eventId, "Come to this");
    const id = command.messageId;
    const after = await say(writer, chatId, "After it");
    expect(found((await openChat(reader, chatId)).items, id)).toMatchObject({
      card: cardFor(eventId),
    });

    // Deleting has no command yet, so what it leaves behind is written where
    // the messages are kept.
    await inObject((state) => {
      state.storage.sql.exec(
        "UPDATE messages SET deleted_at = ? WHERE id = ?",
        Date.now(),
        id,
      );
    });

    const tab = await connect(reader.who);
    const gone = { id, gone: "deleted", text: "", card: null };
    expect(found((await openChat(tab, chatId)).items, id)).toMatchObject(gone);
    expect(found((await older(tab, chatId, after.id)).items, id)).toMatchObject(
      gone,
    );
    expect(
      found((await newer(tab, chatId, before.id)).items, id),
    ).toMatchObject(gone);
    expect(JSON.stringify(tab.events)).not.toContain(eventId);

    // As the last one too.
    await inObject((state) => {
      state.storage.sql.exec("DELETE FROM messages WHERE id = ?", after.id);
    });
    expect(await lastOf(tab, chatId)).toMatchObject(gone);
    expect(JSON.stringify(tab.events)).not.toContain(eventId);
  });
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

describe("What sharing an event costs and leaves behind", () => {
  it("Confirm a shared event writes two rows, as any message does", async () => {
    const { chatId, writer } = await twoPeople();
    for (const text of ["", "Are you going"]) {
      const written = await rowsWrittenBy(() =>
        share(writer, chatId, uuid(), text),
      );
      expect(written, "rows written to send it").toBe(2);
    }
  });

  it("Confirm nothing logged when saving a shared event fails holds which event it was", async () => {
    const { chatId, writer } = await twoPeople();
    const lines: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        lines.push(
          args
            .map((one) =>
              one instanceof Error
                ? `${one.message} ${one.stack} ${String(one.cause)}`
                : JSON.stringify(one),
            )
            .join(" "),
        );
      });
    }
    // The object writes to the console this test is listening to.
    await inObject(() => console.log("made-up-canary"));

    const eventId = uuid();
    // A database's error can hold what was being saved, on lines written like
    // the ones that say where in the code it happened.
    await inObject((state) => {
      state.storage.sql.exec(
        `CREATE TRIGGER made_up_failure BEFORE INSERT ON messages
         BEGIN SELECT RAISE(ABORT, 'made-up failure saving ${eventId}\n    at ${eventId} (made-up:1:1)'); END`,
      );
    });
    const command = sharing(chatId, eventId);
    expect(await writer.ask(command)).toEqual({
      type: "refused",
      requestId: command.requestId,
      why: "failed",
    });

    expect(lines.join("\n")).toContain("made-up-canary");
    expect(lines.join("\n")).not.toContain(eventId);
  });
});
