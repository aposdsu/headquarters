// What seen, typing and who's online cost, and who hears of a change while
// they're connected.
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChapterMessages } from "../../src/object.ts";
import {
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
  startClock,
  tick,
} from "../acceptance/helpers.ts";
import {
  chapter,
  inObject,
  person,
  putMember,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "../acceptance/service.ts";

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const look = (tab: Tab, visible: boolean) =>
  tab.ask({ type: "visible", requestId: uuid(), visible, messages: true });

const typing = (tab: Tab, chatId: string) =>
  tab.ask({ type: "typing", requestId: uuid(), chatId });

const connected = async (who: Person) => connectWith(who, await tokenFor(who));

async function watching(who: Person): Promise<Tab> {
  const tab = await connected(who);
  await look(tab, true);
  return tab;
}

/** Everything about who's online, typing or has read, from here on. */
function heard(tab: Tab) {
  const from = tab.events.length;
  return async () => {
    await tab.caughtUp();
    return tab.events
      .slice(from)
      .filter((e) => ["online", "typing", "seen"].includes(e.type));
  };
}

/** What a tab is told when someone closes HQ, and also when they're hidden from it. */
const left = ({ memberId }: Person) => ({
  type: "online",
  all: false,
  people: [{ memberId, online: false }],
});

/** The rows the object reads and writes while it does something. */
async function rows(run: () => Promise<unknown>) {
  const cursors: { rowsRead: number; rowsWritten: number }[] = [];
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
    const sum = (of: "rowsRead" | "rowsWritten") =>
      cursors.reduce((all, one) => all + one[of], 0);
    return { read: sum("rowsRead"), written: sum("rowsWritten") };
  });
}

it("costs a chapter of 70 in one big chat few rows, and writes none", async () => {
  const people = Array.from({ length: 70 }, (_, i) => person(`Person ${i}`));
  const big = await newChat(people);
  const inChats = async (some: Person[]) => {
    const chatId = uuid();
    await putChat(chatId, chatOf(some.map((one) => seat(one))));
    return chatId;
  };
  // Twelve small chats for the busiest person: a group of 20, seven of two and
  // four of eight.
  const [busy, reader] = people;
  const group = await inChats(people.slice(0, 20));
  const small = [group];
  for (let i = 1; i < 8; i += 1) small.push(await inChats([busy, people[i]]));
  for (let i = 0; i < 4; i += 1)
    small.push(await inChats([busy, ...people.slice(20 + i * 7, 27 + i * 7)]));
  const tabs: Tab[] = [];
  for (const who of people.slice(0, 10)) tabs.push(await watching(who));
  const [busyTab, readerTab] = tabs;
  for (const chatId of [big, ...small]) await say(busyTab, chatId, "Hello");
  const last = await say(busyTab, group, "All of you");
  // Each chat has been opened, which saves who's in it.
  for (const chatId of small) await openChat(busyTab, chatId);
  for (const tab of tabs) await openChat(tab, group);

  const costs = {
    going: await rows(() => look(busyTab, false)),
    // Who came back, told to the others, and everyone else, told to them.
    coming: await rows(() => look(busyTab, true)),
    typing: await rows(() => typing(readerTab, group)),
    typingInBig: await rows(() => typing(readerTab, big)),
  };
  const told = heard(busyTab);
  const reading = await rows(() => read(readerTab, group, last.id));
  expect(await told()).toEqual([
    {
      type: "seen",
      chatId: group,
      all: false,
      seen: [{ memberId: reader.memberId, messageId: last.id }],
    },
  ]);
  for (const [what, { written }] of Object.entries(costs))
    expect(written, what).toBe(0);
  expect(costs.going.read).toBeLessThan(90);
  expect(costs.coming.read).toBeLessThan(230);
  expect(costs.typing.read).toBeLessThan(50);
  expect(costs.typingInBig.read).toBeLessThan(10);
  // With what reading always read: its own chat, for its own tabs.
  expect(reading.read).toBeLessThan(50);
  // How far they've read is kept a moment before it's written, so reading on
  // is one row however often.
  expect(reading.written).toBe(0);
});

it("stops telling people of each other once their chat is too big or one is taken out", async () => {
  const [ana, ben, ...rest] = Array.from({ length: 20 }, () => person());
  const [new1, cam] = [person(), person()];
  const chatId = await newChat([ana, ben, ...rest]);
  const other = await newChat([ana, cam], { kind: "direct", name: null });
  const [a, b, c] = [
    await watching(ana),
    await watching(ben),
    await watching(cam),
  ];
  await say(a, chatId, "Hello");
  await say(a, other, "Hello");
  await openChat(a, chatId);
  await look(a, true);
  const [onA, onB, onC] = [heard(a), heard(b), heard(c)];
  const everyone = [ana, ben, ...rest];
  await putMember(new1);
  await putChat(
    chatId,
    chatOf(
      [...everyone, new1].map((one) => seat(one)),
      { version: 2 },
    ),
  );
  expect(await onA()).toEqual([left(ben)]);
  expect(await onB()).toEqual([left(ana)]);

  // Small again, without Ben.
  const again = [heard(a), heard(b)];
  await putChat(
    chatId,
    chatOf(
      [
        ...everyone.filter((one) => one !== ben).map((one) => seat(one)),
        seat(ben, {
          inChat: false,
          leftHow: "removed",
          periods: [{ from: 1_000, until: Date.now() }],
        }),
      ],
      { version: 3 },
    ),
  );
  for (const told of again) expect(await told()).toEqual([]);
  await look(b, false);
  expect(await again[0]()).toEqual([]);
  expect(await onC(), "nothing changed for them").toEqual([]);
});

it("sends nothing to those a block between two others doesn't matter to", async () => {
  const [ana, ben, cam] = [person(), person(), person()];
  const chatId = await newChat([ana, ben, cam]);
  const c = await watching(cam);
  const a = await watching(ana);
  const b = await watching(ben);
  const said = await say(c, chatId, "Hello");
  for (const tab of [a, b, c]) await openChat(tab, chatId);
  for (const tab of [a, b]) await read(tab, chatId, said.id);
  const [onA, onB, onC] = [heard(a), heard(b), heard(c)];
  await putMember(ana, { version: 2, blocked: [ben.memberId] });
  expect((await onA()).map((e) => e.type)).toEqual(["online", "seen"]);
  expect((await onB()).map((e) => e.type)).toEqual(["online", "seen"]);
  expect(await onC()).toEqual([]);

  // Nor does anything Ana does then show Ben that she did it.
  const later = heard(b);
  tick();
  const next = await say(c, chatId, "And again");
  await read(a, chatId, next.id);
  await look(a, false);
  await look(a, true);
  a.socket.close(1000);
  await c.next("online", (e) =>
    e.people.some((p) => p.memberId === ana.memberId && !p.online),
  );
  expect(await later()).toEqual([]);
});

it("says the same of someone who blocked them as of someone who closed HQ", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  const [a, b] = [await watching(ana), await watching(ben)];
  await say(a, chatId, "Hello");
  const blocked = heard(b);
  await putMember(ana, { version: 2, blocked: [ben.memberId] });
  expect(await blocked()).toEqual([left(ana)]);
  await putMember(ana, { version: 3 });
  const closed = heard(b);
  a.socket.close(1000);
  await b.next("online", (e) => e.people.some((p) => !p.online));
  await vi.waitFor(async () => expect(await closed()).toEqual([left(ana)]));
});

it("goes on showing others how far someone read after they delete the chat, and no further", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  const [a, b] = [await watching(ana), await watching(ben)];
  const first = await say(a, chatId, "First");
  await read(b, chatId, first.id);
  await say(a, chatId, "Second");
  await openChat(a, chatId);
  const seen = async () => {
    const told = heard(a);
    await openChat(a, chatId);
    return (await told()).flatMap((e) => (e.type === "seen" ? e.seen : []));
  };
  const upTo = (messageId: string) => [{ memberId: ben.memberId, messageId }];
  expect(await seen()).toEqual(upTo(first.id));

  const meanwhile = heard(a);
  await b.ask({ type: "delete-chat", requestId: uuid(), chatId });
  expect(await meanwhile()).toEqual([]);
  expect(await seen(), "with one unread").toEqual(upTo(first.id));
  expect((await list(b)).unread, "none of it is new to them").toBe(0);

  const third = await say(a, chatId, "Third");
  const { unread, chats } = await list(b);
  expect([unread, chats[0]!.you.unread]).toEqual([1, 1]);
  expect((await openChat(b, chatId)).firstUnread).toBe(third.id);
  await read(b, chatId, third.id);
  expect(await seen()).toEqual(upTo(third.id));
});

it("lets go of someone whose connection breaks, once", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  await say(await connected(ana), chatId, "Hello");
  const [, b] = [await watching(ana), await watching(ben)];
  const told = heard(b);
  await runInDurableObject(chapter(), (instance, state) => {
    const service = instance as ChapterMessages;
    for (const one of state.getWebSockets(ana.memberId)) {
      service.webSocketError(one);
      service.webSocketClose(one);
    }
  });
  expect(await told()).toEqual([left(ana)]);
});

// ---- A day's looks ----

const A_DAY = 2_000;

/** Puts someone this many looks into their day. */
async function looked(who: Person, today: number) {
  await inObject(({ storage }) => {
    const kind = { today: 0, from: 0, inMinute: 0 };
    storage.sql.exec(
      "UPDATE members SET counts = ? WHERE id = ?",
      JSON.stringify({
        day: Math.floor(Date.now() / (24 * 60 * MINUTE)),
        all: today,
        saved: today,
        messages: kind,
        changes: kind,
        searches: kind,
        links: kind,
        looks: { ...kind, today },
      }),
      who.memberId,
    );
  });
}

it("refuses lists and chats past a day's looks, over every connection, until the next day", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  await looked(ana, A_DAY - 2);
  const one = await connected(ana);
  await list(one);
  await openChat(one, chatId);
  const asks = [{ type: "list" }, { type: "open", chatId }] as const;
  const refused = { type: "refused", why: "too-fast" };
  one.socket.close(1000);
  const again = await connected(ana);
  for (const ask of asks)
    expect(await again.ask({ ...ask, requestId: uuid() })).toMatchObject(
      refused,
    );
  // Everything else goes on.
  await say(again, chatId, "Still here");
  await list(await connected(ben));
  tick(24 * 60 * MINUTE);
  await list(await connected(ana));
});

it("takes that a tab is on screen past a day's looks, and tells nobody", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  await say(await connected(ben), chatId, "Hello");
  await looked(ana, A_DAY - 1);
  const b = await watching(ben);
  const a = await watching(ana);
  const told = heard(b);
  const cost = await rows(async () => {
    // The dot others were shown goes, once.
    for (let i = 0; i < 40; i += 1) await look(a, i % 2 === 1);
  });
  expect(await told()).toEqual([left(ana)]);
  expect(cost.written).toBe(0);
  expect(cost.read).toBeLessThan(80);
  const onScreen = await inObject((state) =>
    state
      .getWebSockets(ana.memberId)
      .map(
        (ws) => (ws.deserializeAttachment() as { visible: boolean }).visible,
      ),
  );
  expect(onScreen).toEqual([true]);
  a.socket.close(1000);
  const next = heard(b);
  await look(await connected(ana), true);
  expect(await next()).toEqual([]);
  tick(24 * 60 * MINUTE);
  await look(await connected(ana), true);
  expect(await next()).toEqual([
    { ...left(ana), people: [{ memberId: ana.memberId, online: true }] },
  ]);
});

it("saves a day's looks every 25 and when someone's last tab closes, without when they were", async () => {
  const ana = person();
  await newChat([ana]);
  const a = await connected(ana);
  const { written } = await rows(async () => {
    for (let i = 0; i < 25; i += 1) await list(a);
  });
  expect(written).toBe(1);
  await list(a);
  a.socket.close(1000);
  const saved = () =>
    inObject(
      ({ storage }) =>
        storage.sql
          .exec<{ looks: string }>(
            "SELECT counts ->> 'looks' AS looks FROM members WHERE id = ?",
            ana.memberId,
          )
          .one().looks,
    );
  await vi.waitFor(async () =>
    expect(JSON.parse(await saved())).toEqual({
      today: 26,
      from: 0,
      inMinute: 0,
    }),
  );
});

it("passes typing on once in 8 seconds, also after connecting again", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  const b = await watching(ben);
  const one = await connected(ana);
  await say(one, chatId, "Hello");
  const told = heard(b);
  await typing(one, chatId);
  one.socket.close(1000);
  const again = await connected(ana);
  await typing(again, chatId);
  expect(await told()).toHaveLength(1);
  tick(9_000);
  await typing(again, chatId);
  expect(await told()).toHaveLength(2);
});
