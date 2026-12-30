// What searching a chat and paging through its links and photos cost, by the database's own
// count: a day of reading is shared by the whole chapter.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EventOf,
  MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { found, links, searching } from "../acceptance/finding.ts";
import { begin, end, newChat, say, tick } from "../acceptance/helpers.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  uuid,
  type Person,
} from "../acceptance/service.ts";
import { file, photo, share } from "../acceptance/uploading.ts";

beforeEach(begin);
afterEach(end);

/**
 * What `run` makes the object read and write. With `holdUntil`, a search waits
 * between its batches until that many have begun, so a later one is known to
 * have reached the object before the first goes on, whatever the timing.
 */
async function costOf(run: () => Promise<unknown>, holdUntil = 0) {
  const cursors: { rowsWritten: number; rowsRead: number }[] = [];
  const { scheduler: clock } = globalThis as unknown as {
    scheduler: { wait: (ms: number) => Promise<void> };
  };
  await inObject((state) => {
    const { sql } = state.storage;
    const { exec } = sql;
    let begun = 0;
    let begin = () => {};
    const everyoneBegan = new Promise<void>((resolve) => (begin = resolve));
    if (holdUntil > 0) {
      const { wait } = clock;
      clock.wait = async (ms) => {
        await everyoneBegan;
        return wait.call(clock, ms);
      };
    }
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...values: unknown[]) => {
        const cursor = exec.call(sql, query, ...values);
        cursors.push(cursor);
        if (query.includes("ORDER BY n DESC LIMIT") && ++begun >= holdUntil)
          begin();
        return cursor;
      },
    });
  });
  await run();
  return inObject((state) => {
    Reflect.deleteProperty(state.storage.sql, "exec");
    Reflect.deleteProperty(clock, "wait");
    const sum = (of: "rowsWritten" | "rowsRead") =>
      cursors.reduce((all, one) => all + one[of], 0);
    return { written: sum("rowsWritten"), read: sum("rowsRead") };
  });
}

/** Messages of about 90 characters, one in a hundred with a link. */
const fill = (chatId: string, sender: Person, count: number) =>
  inObject((state) => {
    state.storage.sql.exec(
      `WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < ?3)
       INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at)
       SELECT ?1, base + i, lower(hex(randomblob(16))), 'message', ?2,
         'Made-up message ' || i || ' ' || hex(randomblob(30))
           || iif(i % 100 = 0, ' https://made-up.org/' || i, ''), ?4
       FROM made, (SELECT COALESCE(MAX(n), 0) AS base FROM messages WHERE chat_id = ?1)`,
      chatId,
      sender.memberId,
      count,
      Date.now(),
    );
  });

async function bigChat(count: number) {
  const me = person("Made Up Me");
  const writer = person("Made Up Writer");
  const chatId = await newChat([me, writer]);
  await fill(chatId, writer, count);
  return { chatId, tab: await connect(me), w: await connect(writer) };
}

it("reads about one row for each message it goes through, and stops at 50 found", async () => {
  const { chatId, tab } = await bigChat(25_000);
  // The chapter checks its connections every two minutes by an alarm, which writes two
  // rows (the one done and the next noted). One falling inside the window is not the
  // search's doing, so there is none while it is measured.
  await inObject(({ storage }) => storage.deleteAlarm());

  const all = await costOf(() => found(tab, chatId, "zebrawood"));
  expect(all.read).toBeGreaterThan(20_000);
  expect(all.read).toBeLessThan(20_300);
  expect(all.written).toBe(0);

  const few = await costOf(() => found(tab, chatId, "made-up message"));
  expect(few.read).toBeLessThan(2_300);
}, 60_000);

it("shares the day's rows between searches that run at once", async () => {
  const { chatId, tab } = await bigChat(20_000);
  for (let i = 0; i < 12; i += 1) await found(tab, chatId, "zebrawood");
  // Room for three more.
  const tabs = await Promise.all(
    Array.from({ length: 10 }, () => connect(tab.who)),
  );
  const answers: MessagesEvent[] = await Promise.all(
    tabs.map((one) => one.ask(searching(chatId, "zebrawood"))),
  );
  const refused = answers.filter((one) => one.type === "refused");
  expect(refused.length).toBeGreaterThanOrEqual(7);
  for (const one of refused)
    expect(one).toMatchObject({ why: "search-day-limit" });
}, 60_000);

describe("A search that nobody waits for any more", () => {
  /** The rows of someone's searches today that are saved, for when no tab is left to keep them. */
  const saved = ({ memberId }: Person) =>
    inObject(({ storage: { sql } }) => {
      const { counts } = sql
        .exec<{
          counts: string | null;
        }>("SELECT counts FROM members WHERE id = ?", memberId)
        .one();
      return counts
        ? (JSON.parse(counts) as { searched: number }).searched
        : null;
    });

  it("ends when its tab closes, and what it read counts", async () => {
    const { chatId, tab } = await bigChat(20_000);
    let counted: number | null = null;
    const { read } = await costOf(async () => {
      tab.send(searching(chatId, "zebrawood"));
      // Answered first, so the search is under way.
      await links(tab, chatId);
      tab.socket.close();
      await vi.waitFor(async () => {
        counted = await saved(tab.who);
        expect(counted).not.toBeNull();
      });
      // Time enough for all of it, had it gone on.
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(read).toBeLessThan(18_000);
    expect(counted).toBeGreaterThanOrEqual(2_000);
    expect(await saved(tab.who)).toBe(counted);
  }, 60_000);

  it("ends when its tab searches again, and another tab's goes on", async () => {
    const { chatId, tab } = await bigChat(20_000);
    const other = await connect(tab.who);
    const { read } = await costOf(async () => {
      const [first, second, others] = await Promise.all([
        tab.ask(searching(chatId, "zebra")),
        tab.ask(searching(chatId, "zebrawood")),
        other.ask(searching(chatId, "zebrawood")),
      ]);
      expect(first).toMatchObject({ type: "refused", why: "too-fast" });
      expect(second).toMatchObject({ type: "found" });
      expect(others).toMatchObject({ type: "found" });
    }, 3);
    // The older one may be some way in by then. Three whole ones read over 60,000.
    expect(read).toBeLessThan(59_000);
  }, 60_000);

  it.each([1, 25])(
    "counts what it read after the last tab closes, %i searches in",
    async (searches) => {
      const { chatId, tab } = await bigChat(6_000);
      for (let i = 0; i < searches; i += 1)
        await found(tab, chatId, "zebrawood");
      tab.socket.close();
      await vi.waitFor(async () =>
        expect(await saved(tab.who)).toBeGreaterThanOrEqual(6_000 * searches),
      );
    },
    60_000,
  );

  it("counts what it read when the last tab closes after a sleep", async () => {
    const { chatId, tab, w } = await bigChat(6_000);
    await found(tab, chatId, "zebrawood");
    await evictDurableObject(chapter());
    tab.socket.close();
    await vi.waitFor(async () =>
      expect(await saved(tab.who)).toBeGreaterThanOrEqual(6_000),
    );
    expect(w.closed).toBeNull();
  }, 60_000);
});

it("reads only messages with a link for a page of links, and writes one row more for each", async () => {
  const { chatId, tab, w } = await bigChat(20_000);

  const page = await costOf(async () => {
    expect((await links(tab, chatId)).more).toBe(true);
  });
  expect(page.read).toBeLessThan(200);

  const without = await costOf(() => say(w, chatId, "No link"));
  tick();
  const one = await costOf(() => say(w, chatId, "See made-up.org"));
  expect(one.written).toBe(without.written + 1);
}, 60_000);

it("reads only messages with photos for a page of them, and names of files only where there are some", async () => {
  const { chatId, tab, w } = await bigChat(20_000);
  const id = await share(w, chatId, [photo(), file("Zebrawood plan.pdf")]);
  // As many again under made-up ids, spread over the chat.
  await inObject(({ storage: { sql } }) => {
    sql.exec(
      "UPDATE messages SET holds = 3 WHERE chat_id = ? AND n % 100 = 1",
      chatId,
    );
    sql.exec(
      `INSERT INTO files (chat_id, message_id, position, place, id, kind, name, type, size, small_type, small_size)
       SELECT messages.chat_id, messages.id, position, place, '00000000-0000-4000-8000-' || printf('%012d', 10 * n + position), files.kind, 'IMG ' || n || '.jpg', type, size, small_type, small_size
       FROM messages JOIN files ON message_id = ? WHERE messages.chat_id = ? AND n % 100 = 1 AND messages.id <> message_id`,
      id,
      chatId,
    );
  });

  const page = await costOf(async () => {
    const answer = await tab.ask({
      type: "media",
      requestId: uuid(),
      chatId,
      kind: "photos",
      before: null,
    });
    expect(answer).toMatchObject({ type: "media", more: true });
    expect((answer as EventOf<"media">).items).toHaveLength(30);
  });
  expect(page.read).toBeLessThan(400);

  const named = await costOf(async () => {
    expect(await found(tab, chatId, "zebrawood PLAN")).toEqual([id]);
  });
  // About two for each file, on top of one for each message.
  expect(named.read).toBeLessThan(21_000);
}, 60_000);
