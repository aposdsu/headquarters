// What seen, typing and who's online cost, and who hears of a change while
// they're connected.
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  begin,
  chatOf,
  connectWith,
  end,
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

async function watching(who: Person): Promise<Tab> {
  const tab = await connectWith(who, await tokenFor(who));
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
    typing: await rows(() =>
      readerTab.ask({ type: "typing", requestId: uuid(), chatId: group }),
    ),
    typingInBig: await rows(() =>
      readerTab.ask({ type: "typing", requestId: uuid(), chatId: big }),
    ),
  };
  const told = heard(busyTab);
  const reading = await rows(() => read(readerTab, group, last.id));
  expect(await told()).toMatchObject([
    {
      type: "seen",
      seen: expect.arrayContaining([
        { memberId: reader.memberId, messageId: last.id },
      ]),
    },
  ]);
  for (const [what, { written }] of Object.entries(costs))
    expect(written, what).toBe(0);
  expect(costs.going.read).toBeLessThan(90);
  expect(costs.coming.read).toBeLessThan(320);
  expect(costs.typing.read).toBeLessThan(50);
  expect(costs.typingInBig.read).toBeLessThan(10);
  // With what reading always read: its own chat, for its own tabs.
  expect(reading.read).toBeLessThan(180);
  expect(reading.written).toBe(1);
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
  const camOnly = [{ memberId: cam.memberId, online: true }];
  expect(await onA()).toEqual([{ type: "online", all: true, people: camOnly }]);
  expect(await onB()).toEqual([{ type: "online", all: true, people: [] }]);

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
