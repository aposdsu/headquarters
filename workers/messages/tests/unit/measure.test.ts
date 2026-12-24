import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The Worker in front keeps no settings, so it asks the chapter's object where
// to send once something in it broke.

const TO = { token: "made-up", address: "https://measure.made-up.test" };
let posted: string[] = [];
let measure: typeof import("../../src/measure.ts");

beforeEach(async () => {
  posted = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    posted.push(String(init?.body));
    return new Response();
  });
  vi.resetModules();
  measure = await import("../../src/measure.ts");
});
afterEach(() => void vi.restoreAllMocks());

it("asks where to send once something broke, and only then", async () => {
  const ask = vi.fn(async () => TO);
  measure.askWhereToMeasure(ask);
  expect(ask).not.toHaveBeenCalled();
  measure.crashed("request", "TypeError", [
    "at answerCall (file:///worker/index.js:12:34)",
  ]);
  await vi.waitFor(() => expect(posted).toHaveLength(1));
  expect(JSON.parse(posted[0]!).properties.$exception_list).toMatchObject([
    {
      type: "TypeError",
      value: "request",
      stacktrace: {
        frames: [{ function: "answerCall", filename: "index.js", lineno: 12 }],
      },
    },
  ]);
  measure.crashed("reach the chapter", "Error", []);
  await vi.waitFor(() => expect(posted).toHaveLength(2));
  expect(ask).toHaveBeenCalledOnce();
});

it("stays silent when the object can't say, and doesn't ask it again at once", async () => {
  const ask = vi.fn(async () => {
    throw new Error("made up");
  });
  measure.askWhereToMeasure(ask);
  measure.crashed("request", "Error", []);
  await new Promise((done) => setTimeout(done, 10));
  measure.crashed("request", "Error", []);
  expect(ask).toHaveBeenCalledOnce();
  expect(posted).toEqual([]);
});

it("leaves out whatever doesn't look like the code's own words", async () => {
  measure.measureTo(TO);
  measure.crashed("due Hannah Park 555-0100", "Hannah", [
    "at Hannah Park (https://site.test/budget.pdf:1:1)",
    "at Owls Committee:1:1",
  ]);
  await vi.waitFor(() => expect(posted).toHaveLength(1));
  expect(posted[0]).not.toMatch(/hannah|owls|budget|site\.test|555/i);
});
