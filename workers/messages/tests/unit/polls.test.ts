// What a busy poll costs, by the database's own count. Rows written are what the
// free plan runs out of first.
import { afterEach, beforeEach, expect, it } from "vitest";
import { done } from "../acceptance/changing.ts";
import {
  begin,
  end,
  newChat,
  openChat,
  startClock,
  tick,
} from "../acceptance/helpers.ts";
import { ask, tally, vote } from "../acceptance/polling.ts";
import { connect, inObject, person } from "../acceptance/service.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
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

it("writes two rows for a vote, one for one that moves, and none for the same again", async () => {
  const people = Array.from({ length: 70 }, (_, i) => person(`Made Up ${i}`));
  const chatId = await newChat(people);
  const tabs = await Promise.all(people.map((one) => connect(one)));
  const poll = await ask(tabs[0]!, chatId, "Pizza?", ["Yes", "No"]);
  tick();

  const all = await costOf(async () => {
    for (const [i, tab] of tabs.entries())
      await done(tab, vote(chatId, poll.id, [i % 2]));
  });
  expect(all.written).toBe(140);
  // Everyone looking is told of each, and each is counted for each of them.
  expect(all.read).toBeLessThan(200_000);

  const again = await costOf(() => done(tabs[0]!, vote(chatId, poll.id, [0])));
  expect(again.written).toBe(0);
  const moves = await costOf(() => done(tabs[0]!, vote(chatId, poll.id, [1])));
  expect(moves.written).toBe(1);

  const { items } = await openChat(tabs[0]!, chatId);
  const [shown] = items.filter((item) => item.kind === "message");
  expect(tally(shown!)).toEqual({ votes: [34, 36], voters: 70, yours: [1] });
}, 60_000);
