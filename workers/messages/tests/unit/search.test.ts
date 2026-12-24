// What searching a chat and paging through its links cost, by the database's own
// count: a day of reading is shared by the whole chapter.
import { afterEach, beforeEach, expect, it } from "vitest";
import type { MessagesEvent } from "../../../../lib/messages/contract.ts";
import { found, links, searching } from "../acceptance/finding.ts";
import { begin, end, newChat, say, tick } from "../acceptance/helpers.ts";
import {
  connect,
  inObject,
  person,
  type Person,
} from "../acceptance/service.ts";

beforeEach(begin);
afterEach(end);

async function costOf(run: () => Promise<unknown>) {
  const cursors: { rowsWritten: number; rowsRead: number }[] = [];
  await inObject((state) => {
    const { sql } = state.storage;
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
  return inObject((state) => {
    Reflect.deleteProperty(state.storage.sql, "exec");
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

  const all = await costOf(() => found(tab, chatId, "zebrawood"));
  expect(all.read).toBeGreaterThan(20_000);
  expect(all.read).toBeLessThan(20_300);
  expect(all.written).toBe(0);

  const few = await costOf(() => found(tab, chatId, "made-up message"));
  expect(few.read).toBeLessThan(2_300);
}, 60_000);

it("shares the day's rows between searches that run at once", async () => {
  const { chatId, tab } = await bigChat(20_000);
  const answers = (await Promise.all(
    Array.from({ length: 40 }, () => tab.ask(searching(chatId, "zebrawood"))),
  )) as MessagesEvent[];
  const refused = answers.filter((one) => one.type === "refused");
  expect(refused.length).toBeGreaterThanOrEqual(25);
  for (const one of refused)
    expect(one).toMatchObject({ why: "search-day-limit" });
}, 60_000);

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
