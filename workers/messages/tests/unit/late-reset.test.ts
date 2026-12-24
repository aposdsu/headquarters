import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  begin,
  closedWith,
  end,
  MINUTE,
  newChat,
  say,
  SECOND,
  startClock,
} from "../acceptance/helpers.ts";
import {
  connect,
  inObject,
  person,
  sendCommand,
} from "../acceptance/service.ts";

beforeEach(begin);
afterEach(end);

it("pauses for a quarter of an hour, not a day, when Cloudflare starts again a little late", async () => {
  const midnight = new Date(startClock()).setUTCHours(24, 0, 0, 0);
  const ana = person("Made Up Ana");
  const chatId = await newChat([ana, person("Made Up Ben")]);
  vi.setSystemTime(midnight + 5 * SECOND);
  const tab = await connect(ana);
  await inObject(({ storage: { sql } }) => {
    const { exec } = sql;
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...values: unknown[]) => {
        if (/^\s*INSERT/i.test(query))
          throw new Error(
            "Exceeded allowed rows written in Durable Objects free tier.",
          );
        return exec.call(sql, query, ...values);
      },
    });
  });

  const until = midnight + 5 * SECOND + 15 * MINUTE;
  expect(await tab.ask(sendCommand(chatId, "Too early"))).toMatchObject({
    why: "paused",
    until,
  });
  await closedWith(tab, "the tab");
  expect(await tab.next("paused")).toEqual({ type: "paused", until });

  await inObject(({ storage: { sql } }) => {
    Reflect.deleteProperty(sql, "exec");
  });
  vi.setSystemTime(until + SECOND);
  await say(await connect(ana), chatId, "Back again");
});
