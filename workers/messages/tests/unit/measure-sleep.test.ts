import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  begin,
  end,
  HOUR,
  MINUTE,
  startClock,
  tick,
} from "../acceptance/helpers.ts";
import { HQ, inObject, putSettings } from "../acceptance/service.ts";

const TO = { token: "made-up", address: "https://measure.made-up.test" };
let posted = 0;

beforeEach(async () => {
  await begin();
  startClock();
  posted = 0;
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (!String(input).startsWith(TO.address)) return real(input, init);
    posted += 1;
    return new Response();
  });
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const settings = (version: number) =>
  putSettings({ version, appUrl: HQ, appName: "Made Up App", posthog: TO });

let copies = 0;
/** Fails in an object that has just woken: a new copy of the code, which remembers nothing. */
async function failsAwake() {
  const { measureFrom, crashed } = (await import(
    /* @vite-ignore */ `../../src/measure.ts?copy=${++copies}`
  )) as typeof import("../../src/measure.ts");
  await inObject((state) => {
    measureFrom(state.storage.sql);
    crashed("alarm", "TypeError", []);
  });
}

it("doesn't tell of the same failure again within an hour, even after a sleep or new settings", async () => {
  await settings(1);
  await failsAwake();
  expect(posted).toBe(1);
  tick(59 * MINUTE);
  await settings(2);
  await failsAwake();
  expect(posted).toBe(1);
  tick(HOUR);
  await failsAwake();
  expect(posted).toBe(2);
});
