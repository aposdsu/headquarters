import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it } from "vitest";
import { callPath, CLOSED } from "../../../../lib/messages/contract.ts";
import { mayRead } from "../../../../lib/messages/may.ts";
import { visible } from "../../src/visible.ts";
import {
  begin,
  chatOf,
  closedWith,
  end,
  list,
  newChat,
  openChat,
  putChat,
  read,
  say,
  seat,
  startClock,
  tick,
} from "../acceptance/helpers.ts";
import {
  changesOf,
  deletion,
  done,
  editTo,
  reactWith,
  settled,
} from "../acceptance/changing.ts";
import {
  chapter,
  connect,
  person,
  putMember,
  signed,
  uuid,
} from "../acceptance/service.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const ana = person("Made Up Ana");
const ben = person("Made Up Ben");
const cal = person("Made Up Cal");

/** The rows the object reads while it does something. */
async function rowsRead(run: () => Promise<unknown>): Promise<number> {
  const cursors: { rowsRead: number }[] = [];
  await runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    const { exec } = sql;
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...values: unknown[]) => {
        const cursor = exec.call(sql, query, ...values);
        cursors.push(cursor);
        return cursor;
      },
    });
  });
  await run();
  return runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    Reflect.deleteProperty(sql, "exec");
    return cursors.reduce((sum, one) => sum + one.rowsRead, 0);
  });
}

it("shows someone who was removed the chat as it was when they went", async () => {
  const chatId = await newChat([ana, ben], { name: "Old Name" });
  const tab = await connect(ben);
  tick();
  const left = Date.now();
  const out = seat(ben, {
    inChat: false,
    leftHow: "removed",
    periods: [{ from: 1_000, until: left }],
  });
  // The change that removed Ben never arrived. This one also renames the chat.
  const people = [seat(ana), out, seat(cal)];
  const changed = { version: 3, name: "New Name", description: "New words" };
  await putChat(chatId, chatOf(people, changed));
  tick();
  await putChat(chatId, chatOf(people, { ...changed, version: 4 }));
  await list(tab);
  const { chat, people: shown } = await openChat(tab, chatId);

  expect(chat).toMatchObject({ name: "Old Name", description: null, size: 2 });
  expect(chat.first.map((one) => one.name)).toEqual([ana.name]);
  expect(shown).toEqual([]);
  const told = JSON.stringify(tab.events);
  for (const secret of ["New Name", "New words", cal.name, cal.memberId])
    expect(told).not.toContain(secret);

  await putChat(
    chatId,
    chatOf([seat(ana), seat(ben), seat(cal)], { ...changed, version: 5 }),
  );
  expect((await openChat(tab, chatId)).chat).toMatchObject({
    name: "New Name",
    size: 3,
  });
});

it("shows someone who went nothing of how the chat is run since", async () => {
  const people = [seat(ana), seat(ben)];
  const run = {
    write: "everyone",
    react: "everyone",
    add: "everyone",
    pin: "admins",
    remove: "admins",
    edit: "admins",
  } as const;
  const chatId = uuid();
  for (const one of [ana, ben]) await putMember(one);
  await putChat(chatId, chatOf(people, { kind: "chapter", settings: run }));
  const tab = await connect(ben);
  const { chat: before } = await openChat(tab, chatId);
  tick();
  const out = seat(ben, {
    inChat: false,
    leftHow: "followed",
    periods: [{ from: 1_000, until: Date.now() }],
  });
  const later = {
    kind: "chapter",
    settings: { ...run, write: "admins" },
    everyone: true,
    readOnly: { until: Date.now() + 1_000, why: "deleted" },
    takesMessages: false,
  } as const;
  await putChat(chatId, chatOf([seat(ana), out], { ...later, version: 2 }));
  const { chat } = await openChat(tab, chatId);
  const { settings, everyone, readOnly, event, takesMessages } = before;
  expect(chat).toMatchObject({
    settings,
    everyone,
    readOnly,
    event,
    takesMessages,
  });
});

it("shows someone who came back and went again all of both stays, when only their going arrived", async () => {
  const chatId = await newChat([ana, ben], { name: "First Name" });
  const writer = await connect(ana);
  const first = await say(writer, chatId, "during the first stay");
  tick();
  const wentAt = Date.now();
  const stays = [{ from: 1_000, until: wentAt }];
  const out = () =>
    seat(ben, { inChat: false, leftHow: "removed", periods: [...stays] });
  await putChat(chatId, chatOf([seat(ana), out()], { version: 2 }));
  await say(writer, chatId, "while they were out");
  await putChat(
    chatId,
    chatOf([seat(ana), out()], { version: 3, name: "Second Name" }),
  );

  // Version 4 had them back, and never got here.
  tick();
  const backAt = Date.now();
  const second = await say(writer, chatId, "during the second stay");
  tick();
  stays.push({ from: backAt, until: Date.now() });
  await putChat(
    chatId,
    chatOf([seat(ana), out()], { version: 5, name: "Third Name" }),
  );
  await say(writer, chatId, "after they went again");

  const tab = await connect(ben);
  const { items, chat } = await openChat(tab, chatId);
  expect(items.map((item) => item.id)).toEqual([first.id, second.id]);
  expect(chat).toMatchObject({ name: "Second Name", last: { id: second.id } });
  expect((await list(tab)).chats[0].last?.id).toBe(second.id);
});

it("tells nobody what a chat was called when it only knew them as gone", async () => {
  await putMember(ben);
  const chatId = await newChat([ana], { name: "Never Theirs" });
  const out = seat(ben, {
    inChat: false,
    leftHow: "removed",
    periods: [{ from: 1_000, until: 2_000 }],
  });
  await putChat(
    chatId,
    chatOf([seat(ana), out], { version: 2, name: "Never Theirs" }),
  );
  const tab = await connect(ben);
  await openChat(tab, chatId);
  expect(JSON.stringify(tab.events)).not.toContain("Never Theirs");
});

it("reads the periods of someone who came and went a hundred times", async () => {
  const chatId = await newChat([ana, ben]);
  const writer = await connect(ana);
  const first = await say(writer, chatId, "while in");
  await say(writer, chatId, "while out");
  const periods = Array.from({ length: 100 }, (_, i) => ({
    from: 1_000 + i * 10,
    until: 1_005 + i * 10,
  }));
  periods.push({ from: first.at, until: first.at + 1 });
  await putChat(
    chatId,
    chatOf(
      [seat(ana), seat(ben, { inChat: false, leftHow: "removed", periods })],
      { version: 2 },
    ),
  );
  const { items } = await openChat(await connect(ben), chatId);
  expect(items.map((item) => item.id)).toEqual([first.id]);
});

it("agrees with itself on the edges of a period, live and in a query", async () => {
  const chatId = await newChat([ana, ben]);
  const writer = await connect(ana);
  const said: Awaited<ReturnType<typeof say>>[] = [];
  for (let i = 0; i < 4; i += 1) said.push(await say(writer, chatId, `${i}`));
  // From the second one's moment, up to the fourth one's, which isn't in it.
  const periods = [{ from: said[1].at, until: said[3].at }];
  const out = seat(ben, { inChat: false, leftHow: "removed", periods });
  await putChat(chatId, chatOf([seat(ana), out], { version: 2 }));
  const { items } = await openChat(await connect(ben), chatId);
  const read = said.filter(({ at }) => mayRead(periods, at));
  expect(items.map((item) => item.id)).toEqual(read.map(({ id }) => id));
  expect(read.map(({ text }) => text)).toEqual(["1", "2"]);
  const live = await runInDurableObject(chapter(), (_, { storage }) => {
    const place = visible(storage.sql, ben.memberId, chatId)!;
    return said.filter(({ n, at }) => place.mayRead(n, at));
  });
  expect(live).toEqual(read);
});

it("tells nobody of a new chat because they read a gray line in it", async () => {
  await putMember(ana);
  await putMember(ben);
  const chatId = uuid();
  const line = { key: "made", at: Date.now(), what: "described" } as const;
  await putChat(
    chatId,
    chatOf([seat(ana), seat(ben)], { startedBy: ana.memberId }),
    [line],
  );
  const [tab, other] = [await connect(ben), await connect(ben)];
  await openChat(tab, chatId);
  await read(tab, chatId, line.key);
  await list(tab);
  await list(other);
  const told = [...tab.events, ...other.events].map((event) => event.type);
  expect(told).not.toContain("changed");
});

it("closes a member's connections when HQ says they may no longer use it", async () => {
  await newChat([ana, ben]);
  const [gone, stays] = [await connect(ana), await connect(ben)];
  await putMember(ana, { version: 2, mayUse: false });
  await gone.next("ended");
  expect(await closedWith(gone, "Ana's tab")).toBe(CLOSED.ended);
  await list(stays);
  expect(stays.closed).toBeNull();
});

it("reads a few rows for each chat on a list, however long or large it is", async () => {
  const many = Array.from({ length: 150 }, (_, i) => person(`Made Up ${i}`));
  const everyone = await newChat([ana, ...many]);
  const writer = await connect(many[0]);
  let last = "";
  for (let i = 0; i < 60; i += 1) {
    // Slowly enough for the limit on messages in a minute.
    tick(2_000);
    last = (await say(writer, everyone, `number ${i}`)).id;
  }
  const tab = await connect(ana);
  await read(tab, everyone, last);

  const one = await rowsRead(() => list(tab));
  expect(one, "for a chat of 151 people and 60 messages").toBeLessThan(30);
  const open = await rowsRead(() => openChat(tab, everyone));
  expect(open, "to open it the first time").toBeLessThan(500);
}, 60_000);

/** Puts messages in a chat without sending each one. */
const fill = (chatId: string, from: string, count: number) =>
  runInDurableObject(chapter(), (_, { storage }) => {
    storage.sql.exec(
      `WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < ?3)
       INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at)
       SELECT ?1, base + i, lower(hex(randomblob(16))), 'message', ?2, 'made up', ?4 + i
       FROM made, (SELECT COALESCE(MAX(n), 0) AS base FROM messages WHERE chat_id = ?1)`,
      chatId,
      from,
      count,
      Date.now(),
    );
  });

const LONG = 5_000;

it("reads a few rows for someone who went, however much was said since", async () => {
  const chatId = await newChat([ana, ben]);
  const last = await say(await connect(ana), chatId, "their last");
  tick();
  const out = seat(ben, {
    inChat: false,
    leftHow: "removed",
    periods: [{ from: 1_000, until: Date.now() }],
  });
  await putChat(chatId, chatOf([seat(ana), out], { version: 2 }));
  tick();
  await fill(chatId, ana.memberId, LONG);
  const tab = await connect(ben);
  let shown: string | undefined;
  const rows = await rowsRead(async () => {
    shown = (await list(tab)).chats[0].last?.id;
  });
  expect(shown).toBe(last.id);
  expect(rows).toBeLessThan(40);
});

it("reads a few rows for each person online when a message changes, however much is new to them", async () => {
  const many = Array.from({ length: 10 }, (_, i) => person(`Made Up ${i}`));
  const chatId = await newChat([ana, ...many]);
  await fill(chatId, ana.memberId, LONG);
  tick(LONG);
  const writer = await connect(ana);
  const { id } = await say(writer, chatId, "the newest");
  await read(writer, chatId, id);
  const tabs = await Promise.all(many.map((one) => connect(one)));
  const each = async (command: Parameters<typeof done>[1]) => {
    const before = changesOf(tabs[0], id).length;
    const rows = await rowsRead(() => done(writer, command));
    await settled(...tabs);
    for (const tab of tabs)
      expect(changesOf(tab, id), command.type).toHaveLength(before + 1);
    return rows / many.length;
  };
  expect(await each(reactWith(chatId, id, "👍"))).toBeLessThan(20);
  expect(await each(editTo(chatId, id, "the newest, fixed"))).toBeLessThan(20);
  // This one counts what's new to them, as far as a screen says.
  expect(await each(deletion(chatId, id))).toBeLessThan(150);
  const told = tabs[0].events.findLast((event) => event.type === "changed");
  expect(told?.chat?.you.unread).toBe(100);
}, 60_000);

it("goes straight to one person's reactions and earlier words when they're erased", async () => {
  const plans = await runInDurableObject(chapter(), (_, { storage }) =>
    ["reactions", "earlier_wording"].map((table) =>
      storage.sql
        .exec<{ detail: string }>(
          `EXPLAIN QUERY PLAN DELETE FROM ${table} WHERE member_id = ?`,
          ana.memberId,
        )
        .toArray()
        .map((step) => step.detail)
        .join(),
    ),
  );
  for (const plan of plans) expect(plan).toContain("SEARCH");
});

it("reads a few rows for someone just added, however long it went on before", async () => {
  const chatId = await newChat([ana, ben]);
  await fill(chatId, ana.memberId, LONG);
  tick(LONG + 120_000);
  await putMember(cal);
  const added = seat(cal, { periods: [{ from: Date.now(), until: null }] });
  const people = [seat(ana), seat(ben), added];
  await putChat(chatId, chatOf(people, { version: 2 }));
  const tab = await connect(cal);
  const quiet = await rowsRead(() => list(tab));
  tick();
  await say(await connect(ana), chatId, "welcome");
  const after = await rowsRead(() => list(tab));
  expect(Math.max(quiet, after)).toBeLessThan(60);
  const { chat, hidden } = await openChat(tab, chatId);
  expect([chat.you.unread, hidden]).toEqual([1, true]);
});

it("opens a chat of 500 in under 80 rows read, also after the object slept", async () => {
  const many = Array.from({ length: 499 }, (_, i) => person(`Made Up ${i}`));
  await putMember(ana);
  const everyone = uuid();
  await putChat(everyone, chatOf([ana, ...many].map((one) => seat(one))));
  const tab = await connect(ana);
  let last = "";
  for (let i = 0; i < 60; i += 1) {
    // Slowly enough for the limit on messages in a minute.
    tick(3_000);
    last = (await say(tab, everyone, `number ${i}`)).id;
  }
  // What's new to them is read as well, so all of it is old, as on a reconnect.
  await read(tab, everyone, last);
  // The first to open it saves who's in it.
  expect((await openChat(tab, everyone)).people).toHaveLength(500);

  expect(await rowsRead(() => openChat(tab, everyone))).toBeLessThan(80);
  await evictDurableObject(chapter());
  const { people } = await openChat(tab, everyone);
  expect(people).toHaveLength(500);
  expect(await rowsRead(() => openChat(tab, everyone))).toBeLessThan(80);
}, 60_000);

it("counts what's unread up to 100, and reads no more than that", async () => {
  const chatId = await newChat([ana, ben]);
  const writer = await connect(ben);
  let first = "";
  for (let i = 0; i < 250; i += 1) {
    // Slowly enough for the limit on messages in a minute.
    tick(3_000);
    const { id } = await say(writer, chatId, `number ${i}`);
    first ||= id;
  }
  const tab = await connect(ana);

  expect((await list(tab)).chats[0].you.unread).toBe(100);
  const opened = await openChat(tab, chatId);
  expect(opened.chat.you.unread).toBe(100);
  expect(opened.firstUnread).toBe(first);

  // 100 of the 250, and 51 messages to show when it opens.
  expect(await rowsRead(() => list(tab))).toBeLessThan(130);
  expect(await rowsRead(() => openChat(tab, chatId))).toBeLessThan(190);
}, 60_000);

it("shows who's in a chat as it is now, whatever changed since someone last opened it", async () => {
  const chatId = await newChat([ana, ben]);
  const tab = await connect(ana);
  let version = 1;
  const people = async () =>
    (await openChat(tab, chatId)).people
      .map(({ name, isAdmin, gone }) => [name, isAdmin, gone])
      .sort();
  const [a, b] = [ana.name, ben.name];
  const change = (...seats: ReturnType<typeof seat>[]) =>
    putChat(chatId, chatOf(seats, { version: ++version }));
  expect(await people()).toEqual([
    [a, false, null],
    [b, false, null],
  ]);

  await putMember({ ...ben, name: "Made Up Benedict" }, { version: 5 });
  const renamed = "Made Up Benedict";
  expect(await people()).toEqual([
    [a, false, null],
    [renamed, false, null],
  ]);

  await change(seat(ana), seat(ben, { isAdmin: true }), seat(cal));
  expect(await people()).toEqual([
    [a, false, null],
    [renamed, true, null],
    [cal.name, false, null],
  ]);

  await change(
    seat(ana),
    seat(ben, { isAdmin: true, gone: "left-chapter" }),
    seat(cal, {
      inChat: false,
      leftHow: "left",
      periods: [{ from: 1_000, until: Date.now() }],
    }),
  );
  expect(await people()).toEqual([
    [a, false, null],
    [renamed, true, "left-chapter"],
  ]);

  const erased = await signed(
    "DELETE",
    callPath("delete-member", ben.memberId),
    undefined,
  );
  expect(await erased.json()).toEqual({ done: true });
  expect(await people()).toEqual([[a, false, null]]);
});
