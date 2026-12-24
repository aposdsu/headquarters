// The limits against mistakes and ordinary abuse: how much one member can send
// in a minute and in a day, how much one connection can say in a minute, what a
// restart can let through, what counting costs, and how much one chat can write
// in a day. The clock is moved by hand.
import {
  abortAllDurableObjects,
  evictDurableObject,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOSED,
  type Command,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import {
  chapter,
  closeTabs,
  connect,
  person,
  savedWith,
  sendCommand,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  closedWith,
  end,
  list,
  messageIds,
  MINUTE,
  newChat,
  openChat,
  plain,
  read,
  say,
  SECOND,
  startClock,
  tick,
  type Said,
} from "./helpers.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const A_MINUTE = 30;
const A_DAY = 500;
const MOST_UNSAVED = 25;
const DAY = 24 * 60 * MINUTE;

/** When the day's limits start again: the next 00:00 UTC. */
const nextReset = () => (Math.floor(Date.now() / DAY) + 1) * DAY;

/** A member, someone to write to, and a chat of the two. */
async function two() {
  const ana = person("Made Up Ana");
  const ben = person("Made Up Ben");
  const chatId = await newChat([ana, ben]);
  return { ana, ben, chatId };
}

/** Sends a full minute's messages, a second apart. */
async function sendAMinute(tab: Tab, chatId: string): Promise<Said[]> {
  const said: Said[] = [];
  for (let i = 0; i < A_MINUTE; i += 1) {
    said.push(await say(tab, chatId, `Quick one ${i}`));
  }
  return said;
}

/** Sends a full day's messages, slowly enough never to be too fast. */
async function sendADay(tab: Tab, chatId: string): Promise<Said[]> {
  const said: Said[] = [];
  for (let i = 0; i < A_DAY; i += 1) {
    tick(2 * SECOND);
    said.push(await say(tab, chatId, `Slow one ${i}`));
  }
  return said;
}

/** The same message again, as a browser sends it when no answer reached it. */
const again = (chatId: string, one: Said) =>
  sendCommand(chatId, one.text, one.id);

describe("30 messages a minute", () => {
  it("Confirm a member's 31st message in a minute is refused as too fast, over any mix of tabs and chats, and a minute later they can send again", async () => {
    const { ana, ben, chatId } = await two();
    const other = await newChat([ana, ben], { name: "Made Up Second" });
    const phone = await connect(ana);
    const laptop = await connect(ana);
    const bens = await connect(ben);
    const theirs = await say(bens, chatId, "Before all that");

    const said: Said[] = [];
    for (let i = 0; i < A_MINUTE; i += 1) {
      const tab = i % 2 ? laptop : phone;
      said.push(await say(tab, i % 3 ? chatId : other, `Quick one ${i}`));
    }

    tick();
    const refused = sendCommand(chatId, "One too many");
    expect(await laptop.ask(refused)).toEqual({
      type: "refused",
      requestId: refused.requestId,
      why: "too-fast",
    });
    const third = await connect(ana);
    expect(
      await third.ask(sendCommand(other, "Another too many")),
    ).toMatchObject({ type: "refused", why: "too-fast" });

    // Nothing of it is kept or passed on, and everything else still works.
    expect(await savedWith("too many")).toBe(0);
    await bens.caughtUp();
    expect(bens.messages().map((one) => one.text)).not.toContain(refused.text);
    expect((await list(phone)).chats).toHaveLength(2);
    expect(messageIds((await openChat(phone, chatId)).items)).toContain(
      theirs.id,
    );
    await read(phone, chatId, theirs.id);

    // Someone else isn't held back by it.
    await say(bens, chatId, "From Ben");

    tick(MINUTE + SECOND);
    await sendAMinute(phone, chatId);
    expect(
      await phone.ask(sendCommand(chatId, "Too many again")),
    ).toMatchObject({ type: "refused", why: "too-fast" });
  });

  it("Confirm sending a saved message again gets the same answer, at the limit too, and doesn't count as another", async () => {
    const { ana, chatId } = await two();
    const tab = await connect(ana);
    const said: Said[] = [];
    for (let i = 0; i < A_MINUTE - 1; i += 1) {
      said.push(await say(tab, chatId, `Quick one ${i}`));
    }
    const first = said[0];
    for (let i = 0; i < 5; i += 1) {
      expect(await tab.ask(again(chatId, first))).toMatchObject({
        type: "sent",
        n: first.n,
        at: first.at,
      });
    }

    await say(tab, chatId, "The thirtieth");
    expect(
      await tab.ask(sendCommand(chatId, "The thirty-first")),
    ).toMatchObject({ type: "refused", why: "too-fast" });

    expect(await tab.ask(again(chatId, first))).toMatchObject({
      type: "sent",
      messageId: first.id,
      n: first.n,
      at: first.at,
    });
    expect(await savedWith(first.id)).toBe(1);
  });
});

describe("500 messages a day", () => {
  it("Confirm a member's 501st message in a day is refused until 00:00 UTC, reading still works, and after that they can send", async () => {
    const { ana, ben, chatId } = await two();
    const other = await newChat([ana, ben], { name: "Made Up Second" });
    const bens = await connect(ben);
    const theirs = await say(bens, chatId, "Before all that");
    const tab = await connect(ana);
    const reset = nextReset();
    const said = await sendADay(tab, chatId);

    // Two minutes on, so it isn't the minute's limit that answers.
    tick(2 * MINUTE);
    const refused = sendCommand(chatId, "Number five hundred and one");
    expect(await tab.ask(refused)).toEqual({
      type: "refused",
      requestId: refused.requestId,
      why: "day-limit",
      until: reset,
    });
    const second = await connect(ana);
    expect(await second.ask(sendCommand(other, "Nor from here"))).toMatchObject(
      { type: "refused", why: "day-limit", until: reset },
    );

    expect(await savedWith(refused.text)).toBe(0);
    expect(await savedWith("Nor from here")).toBe(0);
    await bens.caughtUp();
    expect(bens.messages()).toHaveLength(A_DAY);
    expect((await list(tab)).chats.map((chat) => chat.chatId)).toContain(
      chatId,
    );
    expect((await openChat(tab, chatId)).items.length).toBeGreaterThan(0);
    await read(tab, chatId, theirs.id);
    await say(bens, chatId, "Ben can still write");
    expect(await tab.ask(again(chatId, said[0]))).toMatchObject({
      type: "sent",
      n: said[0].n,
      at: said[0].at,
    });

    tick(60 * MINUTE);
    expect(await tab.ask(sendCommand(chatId, "An hour later"))).toMatchObject({
      type: "refused",
      why: "day-limit",
      until: reset,
    });

    vi.setSystemTime(reset + SECOND);
    await say(await connect(ana), chatId, "A new day");
  }, 120_000);
});

/** What happens to the service, and the tab the member has afterwards. */
const RESTARTS: [string, (who: Person, tab: Tab) => Promise<Tab>][] = [
  [
    "reconnect",
    async (who) => {
      closeTabs();
      return connect(who);
    },
  ],
  [
    "come back after the object slept with their tab open",
    async (_, tab) => {
      await evictDurableObject(chapter());
      return tab;
    },
  ],
  [
    "come back after the object restarted with every connection gone",
    async (who) => {
      await abortAllDurableObjects();
      return connect(who);
    },
  ],
];

/** Tries one more than a restart may let through, and counts what got in. */
async function getThrough(
  tab: Tab,
  chatId: string,
  why: "too-fast" | "day-limit",
  apart: number,
): Promise<number> {
  let through = 0;
  for (let i = 0; i <= MOST_UNSAVED; i += 1) {
    if (apart) tick(apart);
    const answer = await tab.ask(sendCommand(chatId, `Past the limit ${i}`));
    if (answer.type === "sent") through += 1;
    else expect(answer).toMatchObject({ type: "refused", why });
  }
  return through;
}

describe("A member at a limit", () => {
  it.each(RESTARTS)(
    "Confirm a member at the minute's limit gets at most 25 more through when they %s",
    async (_, restart) => {
      const { ana, chatId } = await two();
      const before = await connect(ana);
      await sendAMinute(before, chatId);
      expect(
        await before.ask(sendCommand(chatId, "At the limit")),
      ).toMatchObject({ type: "refused", why: "too-fast" });

      const tab = await restart(ana, before);

      // With no time passing, so it's still the same minute.
      expect(await getThrough(tab, chatId, "too-fast", 0)).toBeLessThanOrEqual(
        MOST_UNSAVED,
      );
    },
  );

  it.each(RESTARTS)(
    "Confirm a member at the day's limit gets at most 25 more through when they %s",
    async (_, restart) => {
      const { ana, chatId } = await two();
      const before = await connect(ana);
      await sendADay(before, chatId);
      tick(2 * MINUTE);
      expect(
        await before.ask(sendCommand(chatId, "At the limit")),
      ).toMatchObject({ type: "refused", why: "day-limit" });

      const tab = await restart(ana, before);
      tick(2 * MINUTE);

      expect(
        await getThrough(tab, chatId, "day-limit", 3 * SECOND),
      ).toBeLessThanOrEqual(MOST_UNSAVED);
    },
    120_000,
  );
});

// ---- What counting costs ----

type Counted = { cursors: { rowsWritten: number }[]; stop: () => void };

/** Keeps the cursor of every statement the object runs from now on. */
function countWrites(): Promise<void> {
  return runInDurableObject(chapter(), (instance, state) => {
    const sql = state.storage.sql;
    const exec = sql.exec;
    const cursors: Counted["cursors"] = [];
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

function rowsWritten(): Promise<number> {
  return runInDurableObject(chapter(), (instance) => {
    const { counted } = instance as unknown as { counted: Counted };
    counted.stop();
    return counted.cursors.reduce((sum, one) => sum + one.rowsWritten, 0);
  });
}

describe("Counting what a member sends", () => {
  it("Confirm 25 messages from one member write at most 2 rows each and 1 more in all", async () => {
    const { ana, ben, chatId } = await two();
    const tab = await connect(ana);
    await connect(ben);
    await countWrites();

    for (let i = 0; i < 25; i += 1) await say(tab, chatId, `Message ${i}`);

    expect(await rowsWritten()).toBeLessThanOrEqual(25 * 2 + 1);
  });
});

// ---- One connection ----

/** Says this many things, half of them nothing the service can read. */
async function chatter(tab: Tab, times: number): Promise<void> {
  for (let i = 0; i < times - 1; i += 1) {
    tab.socket.send(
      i % 2
        ? "not something the service can read"
        : JSON.stringify({ type: "leave", requestId: uuid() }),
    );
  }
  // The last one is answered, so all of them have been taken.
  expect(await tab.ask({ type: "leave", requestId: uuid() })).toMatchObject({
    type: "done",
  });
}

describe("120 things a minute on one connection", () => {
  it("Confirm a connection that says more than 120 things in a minute is closed, and no other one", async () => {
    const { ana, ben } = await two();
    const noisy = await connect(ana);
    const theirOther = await connect(ana);
    const bens = await connect(ben);

    await chatter(noisy, 120);
    expect(noisy.closed, "after exactly 120").toBeNull();
    tick(MINUTE + SECOND);
    await chatter(noisy, 120);
    expect(noisy.closed, "after 120 more, a minute later").toBeNull();

    noisy.socket.send("one more, which can't be read either");
    expect(await closedWith(noisy, "the noisy connection")).toBe(
      CLOSED.tooFast,
    );

    await theirOther.caughtUp();
    await bens.caughtUp();
    expect([theirOther.closed, bens.closed]).toEqual([null, null]);
  });
});

// ---- One chat ----

/** A quarter of the 100,000 rows the free plan lets be written in a day. */
const A_CHAT_A_DAY = 25_000;

type Answer = MessagesEvent & { requestId: string };

/** A connection that only hands back answers, quick enough to use thousands of times. */
async function quickTab(who: Person) {
  const { socket } = await plain(await tokenFor(who));
  const waiting = new Map<string, (answer: Answer) => void>();
  socket.addEventListener("message", (message) => {
    const event = JSON.parse(String(message.data)) as Answer;
    waiting.get(event.requestId)?.(event);
  });
  return (command: Command) =>
    new Promise<Answer>((resolve, reject) => {
      const late = setTimeout(
        () => reject(new Error(`"${command.type}" got no answer`)),
        20_000,
      );
      waiting.set(command.requestId, (answer) => {
        clearTimeout(late);
        waiting.delete(command.requestId);
        resolve(answer);
      });
      socket.send(JSON.stringify(command));
    });
}

describe("One busy chat", () => {
  it("Confirm a chat that has written a quarter of a day's rows takes no more messages from anyone until 00:00 UTC, and every other chat works", async () => {
    const people = Array.from({ length: 150 }, (_, i) =>
      person(`Made Up ${i}`),
    );
    const busy = await newChat(people);
    const quiet = await newChat([people[0], people[1]], {
      name: "Made Up Quiet",
    });
    const tabs: Awaited<ReturnType<typeof quickTab>>[] = [];
    for (const one of people) tabs.push(await quickTab(one));
    const reset = nextReset();

    // A message writes 2 rows, and each of the others reading it 1 more. The
    // senders take turns and a second passes for each message, so nobody
    // reaches a limit of their own.
    let written = 0;
    let refusal: Answer | undefined;
    for (let i = 0; i < 400 && !refusal; i += 1) {
      tick();
      const sender = i % people.length;
      const command = sendCommand(busy, `Busy ${i}`);
      const answer = await tabs[sender](command);
      if (answer.type !== "sent") {
        refusal = answer;
        break;
      }
      written += 2;
      const reads = await Promise.all(
        tabs
          .filter((_, at) => at !== sender)
          .map((ask) =>
            ask({
              type: "read",
              requestId: uuid(),
              chatId: busy,
              upTo: command.messageId,
            }),
          ),
      );
      written += reads.filter((one) => one.type === "done").length;
    }

    expect(refusal, `refused after ${written} rows`).toMatchObject({
      type: "refused",
      why: "chat-day-limit",
      until: reset,
    });
    expect(written).toBeGreaterThan(A_CHAT_A_DAY * 0.8);
    expect(written).toBeLessThan(A_CHAT_A_DAY * 1.2);

    // For everyone in it, with the reading still there.
    const another = await connect(people[1]);
    const refused = sendCommand(busy, "From someone who has sent little");
    expect(await another.ask(refused)).toEqual({
      type: "refused",
      requestId: refused.requestId,
      why: "chat-day-limit",
      until: reset,
    });
    expect(await savedWith(refused.text)).toBe(0);
    expect((await openChat(another, busy)).items.length).toBeGreaterThan(0);
    await say(another, quiet, "Every other chat works");

    vi.setSystemTime(reset + SECOND);
    await say(await connect(people[1]), busy, "A new day in the busy chat");
  }, 300_000);
});
