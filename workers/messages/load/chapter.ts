// The chapter on a busy evening: 150 people with a tab open, 10 messages a
// second to a mix of small chats and one with everybody in it, and everyone
// reading the big one as it goes.

import { setTimeout as wait } from "node:timers/promises";
import { keptAwake } from "./awake.ts";
import { takeBack, type Result } from "./judge.ts";
import { allow, command, makeChat, people, Tab, type Chat } from "./people.ts";
import { CHATS, MEMBERS, schedule } from "./schedule.ts";
import type { Service } from "./service.ts";
import type { Usage } from "./usage.ts";

const A_SECOND = 10;
const SEARCHED = 20_000;
const LISTS = 20;
const SEARCHES = 20;
/** As a tab does: it says how far it has read this often at most. */
const READ_EVERY = 3_000;
/** As a tab on screen does, or it would be taken for lost. */
const PING_EVERY = 45_000;

export async function busyChapter(
  service: Service,
  seconds: number,
  say: (words: string) => void,
): Promise<Result> {
  const { ask } = service;
  const members = people(MEMBERS);
  await allow(service, members);
  const everyone = await makeChat(service, members);
  const small: Chat[] = [];
  for (const places of CHATS.slice(1))
    small.push(
      await makeChat(
        service,
        places.map((place) => members[place]),
      ),
    );
  const old = await makeChat(service, members.slice(0, 5));
  await ask({
    do: "fill",
    chatId: old.chatId,
    senderId: members[1].memberId,
    count: SEARCHED,
  });

  // These have been going a while: the first message in a new chat also tells
  // everyone of the chat, which isn't what an evening is made of.
  for (const { chatId, people } of [everyone, ...small])
    await ask({
      do: "fill",
      chatId,
      senderId: people[0].memberId,
      count: 1,
    });

  const problems = new Map<string, number>();
  const problem = (words: string) =>
    problems.set(words, (problems.get(words) ?? 0) + 1);

  const tabs: Tab[] = [];
  for (let i = 0; i < MEMBERS; i += 10)
    tabs.push(
      ...(await Promise.all(
        members.slice(i, i + 10).map((who) => Tab.open(service, who)),
      )),
    );
  const tabOf = new Map(tabs.map((tab) => [tab.who.memberId, tab]));
  const { chatId } = everyone;
  for (const tab of tabs) {
    await tab.ask(command("visible", { visible: true, messages: true }));
    await tab.ask(command("list", {}));
    await tab.ask(command("open", { chatId }));
  }
  say(`${tabs.length} people are connected.`);

  // ---- What arrives ----

  /** Who still has to get each message, and when it was sent. */
  const sent = new Map<string, { at: number; to: Set<string> }>();
  const inChat = new Map(
    [everyone, ...small].map((chat) => [
      chat.chatId,
      new Set(chat.people.map((one) => one.memberId)),
    ]),
  );
  const waits: number[] = [];
  const deliveries = { expected: 0, lost: 0, doubled: 0, unexpected: 0 };
  let messages = 0;
  let reads = 0;
  const answered = { lists: 0, searches: 0 };
  let running = true;

  for (const [i, tab] of tabs.entries()) {
    const { memberId } = tab.who;
    // Spread out over half of it, as people's own tabs are.
    const readAfter = READ_EVERY * (0.5 + i / tabs.length / 2);
    let newest: string | null = null;
    let timer: NodeJS.Timeout | undefined;
    const read = async () => {
      timer = undefined;
      if (!newest || tab.closed !== null) return;
      const upTo = newest;
      newest = null;
      const { type } = await tab.ask(command("read", { chatId, upTo }));
      if (type === "done") reads += 1;
    };
    tab.onEvent = (event) => {
      if (event.type === "refused") return problem(`refused: ${event.why}`);
      if (event.type !== "message" || event.item.kind !== "message") return;
      const { item } = event;
      const message = sent.get(item.id);
      if (message?.to.delete(memberId))
        waits.push(performance.now() - message.at);
      else if (inChat.get(item.chatId)?.has(memberId)) deliveries.doubled += 1;
      else deliveries.unexpected += 1;
      if (item.chatId !== chatId) return;
      newest = item.id;
      timer ??= setTimeout(read, readAfter);
    };
    tab.onClose = (code) => {
      if (running) problem(`a connection closed with ${code}`);
    };
  }

  // ---- What they do ----

  const usage = async () => (await ask({ do: "usage" })).answer as Usage;
  const before = await usage();
  const pings = setInterval(() => {
    for (const tab of tabs) if (tab.closed === null) tab.ping();
  }, PING_EVERY);

  const asked = { lists: 0, searches: 0 };
  const answers: Promise<unknown>[] = [];
  const total = seconds * A_SECOND;
  const chats = [everyone, ...small];
  const plan = schedule(total);
  const began = performance.now();
  for (let i = 0; i < total; i += 1) {
    // By the clock and not one after another, so a slow service falls behind.
    const due = began + (i * 1_000) / A_SECOND;
    const early = due - performance.now();
    if (early > 0) await wait(early);

    const chat = chats[plan[i].chat];
    const from = members[plan[i].from].memberId;
    const messageId = crypto.randomUUID();
    const to = new Set(inChat.get(chat.chatId));
    to.delete(from);
    deliveries.expected += to.size;
    sent.set(messageId, { at: performance.now(), to });
    answers.push(
      tabOf
        .get(from)!
        .ask(
          command("send", {
            chatId: chat.chatId,
            messageId,
            text: `Made-up words, number ${i}, about as long as people write.`,
          }),
        )
        .then(({ type }) => {
          if (type === "sent") messages += 1;
          // Why is noted with everything else that was refused.
          else if (type === "refused") takeBack(sent, deliveries, messageId);
        }),
    );

    if (i % Math.ceil(total / LISTS) === 0) {
      asked.lists += 1;
      const tab = tabs[(i * 17) % MEMBERS];
      answers.push(
        tab.ask(command("list", {})).then(({ type }) => {
          if (type === "list") answered.lists += 1;
        }),
      );
    }
    if (i % Math.ceil(total / SEARCHES) === Math.floor(total / SEARCHES / 2)) {
      asked.searches += 1;
      const tab = tabOf.get(old.people[asked.searches % 5].memberId)!;
      const search = command("search", { chatId: old.chatId, text: "19999" });
      answers.push(
        tab.ask(search).then((event) => {
          if (event.type === "found" && event.messages.length > 0)
            answered.searches += 1;
        }),
      );
    }
    if (i > 0 && i % (A_SECOND * 30) === 0)
      say(`${i / A_SECOND} seconds: ${waits.length} deliveries.`);
  }

  // The last ones have a while to arrive, and the last reads to be sent.
  // Waiting can take longer than an object stays up with nothing to do.
  await keptAwake(usage, async () => {
    const waiting = () => [...sent.values()].some(({ to }) => to.size > 0);
    for (let i = 0; i < 40 && waiting(); i += 1) await wait(250);
    await Promise.race([Promise.all(answers), wait(5_000)]);
    await wait(READ_EVERY + 500);
  });
  clearInterval(pings);
  for (const { to } of sent.values()) deliveries.lost += to.size;

  if (asked.lists < LISTS || asked.searches < SEARCHES)
    problem("too few lists or searches were asked for");
  const after = await usage();
  if (after.started !== before.started)
    problem("the object was restarted, so its rows can't be counted");
  running = false;
  for (const tab of tabs) tab.close();
  say(`Rows read: ${after.rowsRead - before.rowsRead}.`);

  return {
    deliveries,
    waits,
    messages,
    reads,
    rowsWritten: after.rowsWritten - before.rowsWritten,
    alarms: after.alarms - before.alarms,
    alarmRuns: after.alarmRuns - before.alarmRuns,
    lists: { asked: asked.lists, answered: answered.lists },
    searches: { asked: asked.searches, answered: answered.searches },
    problems: [...problems].map(([words, times]) => `${words} (${times})`),
  };
}
