// Reading up to a message, catching up after being away, and what a member
// blocked.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  chapter,
  connect,
  inObject,
  person,
  putMember,
  uuid,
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

  it("Confirm sending a message counts as having read the chat up to it, and still writes 2 rows", async () => {
    startClock();
    const [me, b] = [person("Made Up Replier"), person("Made Up B")];
    const chatId = await newChat([me, b]);
    const writer = await connect(b);
    const phone = await connect(me);
    const laptop = await connect(me);
    await say(writer, chatId, "Are you coming");
    await say(writer, chatId, "Let me know");
    expect(await unreadOf(laptop, chatId)).toBe(2);

    // Every statement's cursor, for the database's own count of rows written.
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
    await say(phone, chatId, "On my way");
    const written = await inObject((state) => {
      Reflect.deleteProperty(state.storage.sql, "exec");
      return cursors.reduce((sum, one) => sum + one.rowsWritten, 0);
    });
    expect(written, "rows written to send it").toBe(2);

    const listed = await list(laptop);
    expect(listed.chats[0].you.unread).toBe(0);
    expect(listed.unread).toBe(0);
    expect((await openChat(laptop, chatId)).firstUnread).toBeNull();

    const next = await say(writer, chatId, "Great");
    expect(await unreadOf(laptop, chatId)).toBe(1);
    expect((await openChat(laptop, chatId)).firstUnread).toBe(next.id);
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
    // Only what came after their own message: writing it read the rest.
    expect(theirs.chat.you.unread).toBe(1);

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
