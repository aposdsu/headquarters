import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CONNECT_PATH,
  offerProtocols,
} from "../../../../lib/messages/contract.ts";
import {
  HQ,
  person,
  SECRET,
  SERVICE,
  tokenFor,
} from "../acceptance/service.ts";

// The Worker in front keeps no settings, so it asks the chapter's object where
// to send.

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

it("asks where to send when something breaks before anything worked", async () => {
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

it("learns where to send from the first request that works, and tells when the object breaks after", async () => {
  const { default: worker } = await import("../../src/index.ts");
  let isBroken = false;
  const measuresTo = vi.fn(async () => {
    if (isBroken) throw new Error("made up");
    return TO;
  });
  const object = {
    measuresTo,
    fetch: async () => {
      if (isBroken) throw new TypeError("made up");
      return new Response(null, { status: 503 });
    },
  };
  const env = {
    MESSAGES_SECRET: SECRET,
    CHAPTER: { getByName: () => object },
  } as unknown as Env;
  const ana = person();
  const token = await tokenFor(ana);
  const connect = () =>
    worker.fetch(
      new Request(SERVICE + CONNECT_PATH, {
        headers: {
          Upgrade: "websocket",
          Origin: HQ,
          "Sec-WebSocket-Protocol": offerProtocols(token).join(", "),
        },
      }) as Parameters<typeof worker.fetch>[0],
      env,
      {} as ExecutionContext,
    );

  await connect();
  await connect();
  expect(measuresTo).toHaveBeenCalledOnce();
  isBroken = true;
  vi.spyOn(console, "error").mockReturnValue();
  expect((await connect()).status).toBe(503);
  await vi.waitFor(() => expect(posted).toHaveLength(1));
  expect(posted[0]).toContain("messages service: request: TypeError");
});
