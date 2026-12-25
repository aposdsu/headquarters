import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  begin,
  end,
  list,
  newChat,
  openChat,
  say,
  startClock,
} from "../acceptance/helpers.ts";
import { chapter, connect, person } from "../acceptance/service.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const people = ["Ana", "Ben", "Cal", "Dee", "Eli", "Fay", "Gus"].map((name) =>
  person(`Made Up ${name}`),
);

/** The queries the object asks while something is done, and the rows each read. */
async function asked(
  run: () => Promise<unknown>,
): Promise<{ query: string; rows: number }[]> {
  const cursors: { query: string; rowsRead: number }[] = [];
  await runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    const { exec } = sql;
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...values: unknown[]) => {
        const cursor = exec.call(sql, query, ...values);
        cursors.push({ query, rowsRead: 0 });
        const mine = cursors.at(-1)!;
        Object.defineProperty(mine, "rowsRead", {
          get: () => cursor.rowsRead,
        });
        return cursor;
      },
    });
  });
  await run();
  return runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    Reflect.deleteProperty(sql, "exec");
    return cursors.map(({ query, rowsRead }) => ({ query, rows: rowsRead }));
  });
}

it("shows the first people of a chat the same from the list saved with it as from its seats", async () => {
  const chatId = await newChat(people, { name: "Seven" });
  await say(await connect(people[0]!), chatId, "hello");
  const tab = await connect(people[3]!);
  const before = (await list(tab)).chats.find((one) => one.chatId === chatId);
  // Opening a chat saves who's in it.
  await openChat(tab, chatId);
  let again: Awaited<ReturnType<typeof list>> | undefined;
  const queries = await asked(async () => {
    again = await list(tab);
  });
  const after = again!.chats.find((one) => one.chatId === chatId);

  expect(before!.first).toHaveLength(4);
  expect(after!.first).toEqual(before!.first);
  expect(before!.first.map((one) => one.memberId)).not.toContain(
    people[3]!.memberId,
  );
  expect(
    queries.filter(({ query }) => /FROM seats\s+JOIN members/.test(query)),
  ).toEqual([]);
});

it("reads the reactions of a new message once for everyone it's told to", async () => {
  const chatId = await newChat(people, { name: "Seven" });
  const tabs = await Promise.all(people.map((one) => connect(one)));
  await say(tabs[0]!, chatId, "first");
  const queries = await asked(() => say(tabs[2]!, chatId, "second"));

  expect(
    queries.filter(({ query }) => query.includes("FROM reactions")),
  ).toHaveLength(1);
});
