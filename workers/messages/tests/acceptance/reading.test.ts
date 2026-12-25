// Reading up to a message, catching up after being away, and what a member
// blocked.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chapter,
  connect,
  everything,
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
  connectWith,
  end,
  HOUR,
  ids,
  list,
  MINUTE,
  newChat,
  newer,
  older,
  openChat,
  passOf,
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

const unreadOf = async (tab: Tab, chatId: string) =>
  (await list(tab)).chats.find((chat) => chat.chatId === chatId)!.you.unread;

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

/** How far a member's row says they've read in a chat. */
async function savedRead(who: Person, chatId: string): Promise<number> {
  const seats = (await everything()).seats as {
    member_id: string;
    chat_id: string;
    read_n: number;
  }[];
  return seats.find(
    (r) => r.member_id === who.memberId && r.chat_id === chatId,
  )!.read_n;
}

/** A member with two tabs and two messages they haven't read. */
async function twoUnread() {
  startClock();
  const [me, b] = [person("Made Up Replier"), person("Made Up B")];
  // Theirs from the start, so the other's first message there tells their tabs
  // of no new chat, and a "changed" afterwards could only be something read.
  const startedBy = me.memberId;
  const chatId = await newChat([me, b], { startedBy });
  const otherChat = await newChat([me, b], {
    name: "Made Up Other Group",
    startedBy,
  });
  const writer = await connect(b);
  const phone = await connect(me);
  const laptop = await connect(me);
  const first = await say(writer, chatId, "Are you coming");
  await say(writer, chatId, "Let me know");
  expect(await unreadOf(laptop, chatId)).toBe(2);
  return { me, b, chatId, otherChat, writer, phone, laptop, first };
}

/** Nothing was marked read, and no tab was told anything had changed. */
async function stillUnread(
  tabs: Tab[],
  chatId: string,
  firstUnread: string,
): Promise<void> {
  for (const tab of tabs) {
    await tab.caughtUp();
    expect(
      tab.events.filter((e) => e.type === "changed" && e.chatId === chatId),
    ).toEqual([]);
    expect(await unreadOf(tab, chatId)).toBe(2);
  }
  // Asked last: it's the one thing here that changes which chat is open.
  expect((await openChat(tabs.at(-1)!, chatId)).firstUnread).toBe(firstUnread);
}

describe("Reading up to a message", () => {
  it("Confirm reading up to a message drops the count on all of the member's connections, and nobody else's", async () => {
    startClock();
    const [me, b, c] = [
      person("Made Up Reader"),
      person("Made Up B"),
      person("Made Up C"),
    ];
    const chatId = await newChat([me, b, c]);
    const writer = await connect(b);
    const phone = await connect(me);
    const laptop = await connect(me);
    const bystander = await connect(c);
    const said: Said[] = [];
    for (let i = 0; i < 5; i += 1) {
      said.push(await say(writer, chatId, `Message ${i}`));
    }
    expect(await unreadOf(phone, chatId)).toBe(5);

    await read(phone, chatId, said[2].id);

    for (const tab of [phone, laptop]) {
      const changed = await tab.next(
        "changed",
        (e) => e.chatId === chatId && e.chat?.you.unread === 2,
      );
      expect(changed.chat?.you.unread).toBe(2);
    }
    expect(await unreadOf(laptop, chatId)).toBe(2);
    expect((await openChat(laptop, chatId)).firstUnread).toBe(said[3].id);
    expect(await unreadOf(bystander, chatId)).toBe(5);

    // Saved: it holds for a later connection, after a sleep.
    await evictDurableObject(chapter());
    const later = await connect(me);
    expect(await unreadOf(later, chatId)).toBe(2);

    // Reading something older never brings the count back up.
    await read(later, chatId, said[0].id);
    expect(await unreadOf(later, chatId)).toBe(2);

    await read(later, chatId, said[4].id);
    const last = await list(later);
    expect(last.chats[0].you.unread).toBe(0);
    expect(last.unread).toBe(0);
    expect(await unreadOf(bystander, chatId)).toBe(5);
  });

  it("Confirm sending from the tab that has the chat open marks it read up to that message, on every tab", async () => {
    const { chatId, writer, phone, laptop, me } = await twoUnread();
    await openChat(phone, chatId);

    let cleared!: Said;
    const clearing = await rowsWrittenBy(async () => {
      cleared = await say(phone, chatId, "On my way");
    });
    expect(
      clearing,
      "the message and its index; how far they've read waits",
    ).toBe(2);

    for (const tab of [phone, laptop]) {
      await tab.next(
        "changed",
        (e) => e.chatId === chatId && e.chat?.you.unread === 0,
      );
    }
    const listed = await list(laptop);
    expect(listed.chats.find((c) => c.chatId === chatId)!.you.unread).toBe(0);
    expect(listed.unread).toBe(0);

    const again = await rowsWrittenBy(() => say(phone, chatId, "Nearly there"));
    expect(again, "nothing was unread").toBe(2);
    // The position is kept, and written once the member's tab closes.
    await say(phone, chatId, "Last one");
    phone.socket.close(1000);
    await vi.waitFor(async () =>
      expect(await savedRead(me, chatId)).toBe(cleared.n),
    );
    expect((await openChat(laptop, chatId)).firstUnread).toBeNull();

    const next = await say(writer, chatId, "Great");
    expect(await unreadOf(laptop, chatId)).toBe(1);
    expect((await openChat(laptop, chatId)).firstUnread).toBe(next.id);
  });

  for (const where of [
    "no chat open",
    "another chat open",
    "the chat closed again",
  ] as const) {
    it(`Confirm a message sent from a tab with ${where} leaves what was unread as it was`, async () => {
      const { chatId, otherChat, phone, laptop, first } = await twoUnread();
      // Open on their other tab, which says nothing about the one that sends.
      await openChat(laptop, chatId);
      if (where !== "no chat open") await openChat(phone, chatId);
      if (where === "another chat open") await openChat(phone, otherChat);
      if (where === "the chat closed again") {
        const requestId = uuid();
        expect(await phone.ask({ type: "leave", requestId })).toEqual({
          type: "done",
          requestId,
        });
      }

      const written = await rowsWrittenBy(() =>
        say(phone, chatId, "Sent without looking"),
      );
      expect(written, "rows written to send it").toBe(2);

      await stillUnread([phone, laptop], chatId, first.id);
    });
  }

  it("Confirm a repeat of a saved message marks nothing as read", async () => {
    const { chatId, phone, laptop, first } = await twoUnread();
    const command = sendCommand(chatId, "Waited to be sent again");
    const saved = await phone.ask(command);
    expect(saved).toMatchObject({ type: "sent" });

    await openChat(phone, chatId);
    const requestId = uuid();
    expect(await phone.ask({ ...command, requestId })).toEqual({
      ...saved,
      requestId,
    });

    await stillUnread([phone, laptop], chatId, first.id);
  });
});

describe("Catching up", () => {
  it("Confirm a tab that reconnects gets its list and the chat on screen with everything new, edited and deleted since", async () => {
    startClock();
    const [me, b] = [person("Made Up Away"), person("Made Up B")];
    const chatId = await newChat([me, b]);
    const tab = await connect(me);
    const writer = await connect(b);
    const toEdit = await say(writer, chatId, "Meet at five");
    const toDelete = await say(writer, chatId, "Words to be taken back");
    const kept = await say(writer, chatId, "See you there");
    await openChat(tab, chatId);
    await read(tab, chatId, kept.id);
    const { pass } = await passOf(tab);

    tab.socket.close(1000);
    tick(HOUR);

    const first = await say(writer, chatId, "Running late");
    // Editing and deleting have no command yet, so what they leave behind is
    // written where the messages are kept.
    tick(MINUTE);
    await inObject((state) => {
      state.storage.sql.exec(
        "UPDATE messages SET text = ?, edited_at = ? WHERE id = ?",
        "Meet at six",
        Date.now(),
        toEdit.id,
      );
      state.storage.sql.exec(
        "UPDATE messages SET deleted_at = ? WHERE id = ?",
        Date.now(),
        toDelete.id,
      );
    });
    const second = await say(writer, chatId, "Nearly there");
    const added = await newChat([me, b], { name: "Made Up New Group" });
    const inNew = await say(writer, added, "Welcome to the new one");

    // The same list and chat a screen asks for again once it's back.
    const back = await connectWith(me, pass);
    const listed = await list(back);
    expect(listed.chats.map((chat) => chat.chatId)).toEqual([added, chatId]);
    expect(listed.chats[0]).toMatchObject({
      last: { id: inNew.id },
      you: { unread: 1 },
    });
    expect(listed.chats[1]).toMatchObject({
      last: { id: second.id, text: "Nearly there" },
      movedAt: second.at,
      you: { unread: 2 },
    });
    expect(listed.unread).toBe(2);

    const opened = await openChat(back, chatId);
    expect(opened.items.map((item) => item.id)).toEqual(
      ids([toEdit, toDelete, kept, first, second]),
    );
    expect(opened.items[0]).toMatchObject({
      text: "Meet at six",
      editedAt: expect.any(Number),
      gone: null,
    });
    expect(opened.items[1]).toMatchObject({ text: "", gone: "deleted" });
    expect(opened.firstUnread).toBe(first.id);
    expect(JSON.stringify(back.events)).not.toContain(toDelete.text);
  });
});

describe("Someone they blocked", () => {
  it("Confirm messages from someone they blocked are marked hidden and count for nothing", async () => {
    startClock();
    const [me, blocked, friend] = [
      person("Made Up Blocker"),
      person("Made Up Blocked"),
      person("Made Up Friend"),
    ];
    const chatId = await newChat(
      [me, blocked, friend],
      {},
      { [me.memberId]: { blocked: [blocked.memberId] } },
    );
    const theirsOnly = uuid();
    await putChat(theirsOnly, chatOf([seat(me), seat(blocked), seat(friend)]));
    const tab = await connect(me);
    const writer = await connect(blocked);
    const other = await connect(friend);

    const one = await say(writer, chatId, "From the blocked one");
    const two = await say(other, chatId, "From a friend");
    const three = await say(writer, chatId, "Blocked again");
    await say(writer, theirsOnly, "Nobody else wrote here");

    const hiddenOf = (items: { id: string }[]) =>
      items.map((item) => [
        item.id,
        (item as { hidden?: boolean }).hidden ?? false,
      ]);
    const marked = [
      [one.id, true],
      [two.id, false],
      [three.id, true],
    ];
    // As they arrive, when opened, and going back and forward.
    await tab.next("message", (e) => e.item.id === three.id);
    expect(hiddenOf(tab.messages().filter((m) => m.chatId === chatId))).toEqual(
      marked,
    );
    const opened = await openChat(tab, chatId);
    expect(hiddenOf(opened.items)).toEqual(marked);
    expect(opened.chat.you.unread).toBe(1);
    expect(opened.firstUnread).toBe(two.id);
    expect(hiddenOf((await older(tab, chatId, three.id)).items)).toEqual(
      marked.slice(0, 2),
    );
    expect(hiddenOf((await newer(tab, chatId, one.id)).items)).toEqual(
      marked.slice(1),
    );

    const listed = await list(tab);
    const shown = (id: string) => listed.chats.find((c) => c.chatId === id)!;
    expect(shown(chatId).you.unread).toBe(1);
    expect(shown(chatId).last).toMatchObject({ id: three.id, hidden: true });
    expect(shown(theirsOnly).you.unread).toBe(0);
    expect(listed.unread).toBe(1);
    expect(listed.you.blocked).toEqual([blocked.memberId]);

    // Nothing changes for the others.
    const theirs = await openChat(other, chatId);
    expect(hiddenOf(theirs.items)).toEqual(marked.map(([id]) => [id, false]));
    expect(theirs.chat.you.unread).toBe(2);

    // Blocking someone later covers what they had already written.
    await putMember(me, {
      version: 2,
      blocked: [blocked.memberId, friend.memberId],
    });
    const after = await openChat(tab, chatId);
    expect(hiddenOf(after.items)).toEqual(marked.map(([id]) => [id, true]));
    expect(after.chat.you.unread).toBe(0);
    expect((await list(tab)).unread).toBe(0);
  });
});

describe("Reading on and on", () => {
  /** A chat with five messages unread by the member, who has two tabs. */
  async function fiveUnread() {
    startClock();
    const [me, b, c] = [
      person("Made Up Reader"),
      person("Made Up B"),
      person("Made Up C"),
    ];
    const chatId = await newChat([me, b, c]);
    const writer = await connect(b);
    const bystander = await connect(c);
    const phone = await connect(me);
    const laptop = await connect(me);
    const said: Said[] = [];
    for (let i = 0; i < 5; i += 1)
      said.push(await say(writer, chatId, `Message ${i}`));
    expect(await unreadOf(phone, chatId)).toBe(5);
    return { me, chatId, writer, bystander, phone, laptop, said };
  }

  const mark = (tab: Tab, chatId: string, unread: boolean) =>
    tab.ask({
      type: "mark",
      requestId: uuid(),
      chatIds: [chatId],
      unread,
      upTo: Date.now(),
    });

  it("Confirm a second device sees the latest position at once after the first reads on several times, and others' counts don't change", async () => {
    const { me, chatId, bystander, phone, laptop, said } = await fiveUnread();
    for (const one of said.slice(0, 4)) await read(phone, chatId, one.id);

    expect(await unreadOf(laptop, chatId)).toBe(1);
    const listed = await list(await connect(me));
    expect(listed.chats.find((c) => c.chatId === chatId)!.you.unread).toBe(1);
    expect(listed.unread).toBe(1);
    expect((await openChat(laptop, chatId)).firstUnread).toBe(said[4].id);
    expect(await unreadOf(bystander, chatId)).toBe(5);
  });

  it("Confirm reading several times in a row ends at the last position in the row once the last tab closes, and after a sleep the count is the same", async () => {
    const { me, chatId, bystander, phone, laptop, said } = await fiveUnread();
    for (const one of said.slice(0, 4)) await read(phone, chatId, one.id);

    phone.socket.close(1000);
    laptop.socket.close(1000);
    await vi.waitFor(async () =>
      expect(await savedRead(me, chatId)).toBe(said[3].n),
    );

    await evictDurableObject(chapter());
    const later = await connect(me);
    expect(await unreadOf(later, chatId)).toBe(1);
    expect((await list(later)).unread).toBe(1);
    expect(await unreadOf(bystander, chatId)).toBe(5);
  });

  it("Confirm a delayed older read never moves the position back or raises the count", async () => {
    const { me, chatId, phone, laptop, said } = await fiveUnread();
    await read(phone, chatId, said[3].id);
    await read(phone, chatId, said[1].id);
    expect(await unreadOf(laptop, chatId)).toBe(1);

    phone.socket.close(1000);
    laptop.socket.close(1000);
    await vi.waitFor(async () =>
      expect(await savedRead(me, chatId)).toBe(said[3].n),
    );
    await evictDurableObject(chapter());
    expect(await unreadOf(await connect(me), chatId)).toBe(1);
  });

  it("Confirm marking a chat unread right after reading is not undone by the pending position", async () => {
    const { me, chatId, phone, said } = await fiveUnread();
    await read(phone, chatId, said[4].id);
    expect(await mark(phone, chatId, true)).toMatchObject({ type: "done" });

    phone.socket.close(1000);
    await vi.waitFor(async () =>
      expect(await savedRead(me, chatId)).toBe(said[4].n),
    );
    await evictDurableObject(chapter());
    const later = await connect(me);
    const row = (await list(later)).chats.find((c) => c.chatId === chatId)!;
    expect(row.you.markedUnread).toBe(true);
    expect((await list(later)).unread).toBe(1);
  });

  it("Confirm archiving or muting right after reading keeps what was asked and the position", async () => {
    const { me, chatId, phone, said } = await fiveUnread();
    await read(phone, chatId, said[2].id);
    expect(
      await phone.ask({
        type: "archive",
        requestId: uuid(),
        chatId,
        archived: true,
      }),
    ).toMatchObject({ type: "done" });
    expect(
      await phone.ask({
        type: "mute",
        requestId: uuid(),
        chatId,
        until: "for-good",
        mentions: false,
      }),
    ).toMatchObject({ type: "done" });

    phone.socket.close(1000);
    await vi.waitFor(async () =>
      expect(await savedRead(me, chatId)).toBe(said[2].n),
    );
    await evictDurableObject(chapter());
    const later = await connect(me);
    expect(await list(later)).toMatchObject({ archived: 1, archivedUnread: 1 });
    const opened = await openChat(later, chatId);
    expect(opened.chat.you).toMatchObject({
      archived: true,
      mutedUntil: "for-good",
      unread: 2,
    });
  });

  it("Confirm read receipts go out at once to the others in the chat", async () => {
    const { chatId, writer, phone, said } = await fiveUnread();
    for (const tab of [writer, phone])
      await tab.ask({
        type: "visible",
        requestId: uuid(),
        visible: true,
        messages: true,
      });
    await openChat(writer, chatId);
    await openChat(phone, chatId);
    await writer.caughtUp();
    const from = writer.events.length;
    await read(phone, chatId, said[4].id);
    await writer.caughtUp();
    expect(
      writer.events.slice(from).filter((e) => e.type === "seen"),
    ).toMatchObject([{ chatId, seen: [{ messageId: said[4].id }] }]);
  });
});
