// Acceptance tests for the mock of PostHog. Vitest integration tests (PGlite).
// HQ's error client (posthog-node) sends its errors through the mock the way it
// does on the dev site, and any call that gets past the mock fails.
import { gzipSync } from "node:zlib";
import { PostHog } from "posthog-node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createErrorClient } from "../../server/errors.ts";
import { FAILURES } from "../../server/mocks/failures.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import overTheAmount from "../../server/mocks/answers/posthog/over-the-amount.json";
import { createTestDb } from "../support/db.ts";

const NEWER = "/i/v1/analytics/events";
const INGEST = "https://us.i.posthog.com";
const ASSETS = "https://us-assets.i.posthog.com";

const open: { close: () => Promise<void> }[] = [];
let network: ReturnType<typeof vi.fn> | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or the mock did may have reached the network.
  if (network) expect(network).not.toHaveBeenCalled();
});

async function world() {
  const t = await createTestDb();
  open.push(t);
  const { db } = t;
  const mocks: Mocks = createMocks({
    db: () => db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call left HQ.");
  });
  vi.stubGlobal("fetch", network);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});

  let noted = 0;
  /** HQ's error client, as the live site builds it, sending to the mock. */
  const client = () =>
    createErrorClient(
      { VERCEL_ENV: "production", NEXT_PUBLIC_POSTHOG_KEY: "phc_test" },
      {
        noteRefused: async () => void noted++,
        fetch: async (url, options) =>
          mocks.fetch(url, {
            method: options.method,
            headers: options.headers,
            body: options.body as BodyInit,
            signal: options.signal,
          }),
      },
    ) as PostHog;
  /** An error happens on the server and the client is given time to send it. */
  const fail = async (message = "Something broke") => {
    const c = client();
    c.captureException(new Error(message));
    await c.shutdown();
  };
  const post = (path: string, body: unknown, headers: HeadersInit = {}) =>
    mocks.fetch(`${INGEST}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { mocks, fail, post, logged, noted: () => noted };
}

describe("An error sent through the mock PostHog", () => {
  it("Confirm an error HQ catches reaches PostHog as one exception event on the current address, and nothing is noted", async () => {
    const w = await world();
    await w.fail("Something broke");
    const sent = await w.mocks.posthog.sent();
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe(NEWER);
    expect(sent[0].events).toHaveLength(1);
    expect(sent[0].events[0]).toMatchObject({ event: "$exception" });
    expect(sent[0].body).toContain("Something broke");
    expect(w.noted()).toBe(0);
  });

  it("Confirm the mock, not the network, answered: the error is in what the mock was sent and no call left HQ", async () => {
    const w = await world();
    await w.fail();
    expect(await w.mocks.posthog.sent()).toHaveLength(1);
    expect(network).not.toHaveBeenCalled();
  });

  it("Confirm what is sent packed, as the package packs it, is kept unpacked", async () => {
    const w = await world();
    const event = { event: "$pageview", distinct_id: "anon-1", uuid: "u1" };
    const packed = await w.mocks.fetch(`${INGEST}${NEWER}`, {
      method: "POST",
      headers: { "content-encoding": "gzip" },
      body: gzipSync(JSON.stringify({ batch: [event] })),
    });
    expect(packed.status).toBe(200);
    expect(await packed.json()).toEqual({ results: { u1: { result: "ok" } } });
    const [sent] = await w.mocks.posthog.sent();
    expect(sent.events).toEqual([event]);
  });

  it("Confirm the project's settings are answered when the package asks for them, and are not kept as an error", async () => {
    const w = await world();
    const answer = await w.mocks.fetch(`${ASSETS}/array/phc_test/config`);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ autocapture_opt_out: false });
    expect(await w.mocks.posthog.sent()).toEqual([]);
  });

  it("Confirm an event with no name or no person, or a body that isn't events, is refused with 400 and none of it is kept", async () => {
    const w = await world();
    const good = { event: "x", distinct_id: "a", uuid: "g" };
    for (const body of [
      { batch: [good, { event: "y", uuid: "b" }] },
      { batch: [{ distinct_id: "a", uuid: "c" }] },
      "not json",
      { batch: "no" },
    ])
      expect((await w.post(NEWER, body)).status).toBe(400);
    expect(await w.mocks.posthog.sent()).toEqual([]);
  });

  it("Confirm a request over the biggest size is refused with 413", async () => {
    const w = await world();
    const big = "x".repeat(20 * 1024 * 1024 + 1);
    expect((await w.post(NEWER, big)).status).toBe(413);
    expect(await w.mocks.posthog.sent()).toEqual([]);
  });

  it("Confirm an address PostHog doesn't have is not answered as if it did", async () => {
    const w = await world();
    await expect(w.post("/nothing/here", {})).rejects.toThrow(/doesn't know/);
  });
});

describe("The older addresses", () => {
  it.each(["/e/", "/i/v0/e/"])(
    "Confirm %s answers {status: 1} to an event and keeps it",
    async (path) => {
      const w = await world();
      const event = { event: "e", api_key: "phc_test", distinct_id: "a" };
      const answer = await w.post(path, event);
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ status: 1 });
      expect((await w.mocks.posthog.sent())[0]).toMatchObject({
        path,
        events: [event],
      });
    },
  );

  it.each(["/e/", "/i/v0/e/"])(
    "Confirm %s over the plan's amount answers with PostHog's own example, naming exceptions as limited",
    async (path) => {
      const w = await world();
      await w.mocks.setFailure("posthog", "over-the-amount", { times: 1 });
      const answer = await w.post(path, { event: "e", distinct_id: "a" });
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual(overTheAmount);
      expect(overTheAmount).toEqual({
        status: 1,
        quota_limited: ["exceptions"],
      });
    },
  );
});

describe("A failure of PostHog, played for an error HQ catches", () => {
  it("Confirm over-the-amount: PostHog drops the error for being over the plan's amount, HQ logs it and notes it once for the System page", async () => {
    const w = await world();
    await w.mocks.setFailure("posthog", "over-the-amount", { times: 1 });
    await w.fail();
    expect(w.noted()).toBe(1);
    expect(await w.mocks.posthog.sent()).toHaveLength(1);
    expect(w.logged).toHaveBeenCalled();
  });

  it("Confirm nothing-left: PostHog answers 402 and HQ notes that it threw the error away", async () => {
    const w = await world();
    await w.mocks.setFailure("posthog", "nothing-left", { times: 1 });
    await w.fail();
    expect(w.noted()).toBe(1);
  });

  it("Confirm refused: PostHog refuses the request, the error is lost with a log and nothing is noted as over the amount", async () => {
    const w = await world();
    await w.mocks.setFailure("posthog", "refused", { times: 1 });
    await w.fail();
    expect(w.noted()).toBe(0);
    expect(await w.mocks.posthog.sent()).toEqual([]);
    expect(w.logged).toHaveBeenCalled();
  });

  it("Confirm down: a PostHog that is down loses the error with a log and nothing is noted", async () => {
    const w = await world();
    await w.mocks.setFailure("posthog", "down");
    await w.fail();
    expect(w.noted()).toBe(0);
    expect(await w.mocks.posthog.sent()).toEqual([]);
    expect(w.logged).toHaveBeenCalled();
  }, 60_000);

  it("Confirm answer-lost: the error arrived, the answer didn't, HQ logs it and notes nothing", async () => {
    const w = await world();
    await w.mocks.setFailure("posthog", "answer-lost");
    await w.fail();
    expect(w.noted()).toBe(0);
    expect((await w.mocks.posthog.sent()).length).toBeGreaterThan(0);
    expect(w.logged).toHaveBeenCalled();
  }, 60_000);

  it("Confirm slow: a PostHog that never answers ends when the package gives up, with a log and nothing noted", async () => {
    const w = await world();
    await w.mocks.setFailure("posthog", "slow");
    await w.fail();
    expect(w.noted()).toBe(0);
    expect(w.logged).toHaveBeenCalled();
  }, 120_000);

  it("Confirm the failures the page names are the ones the mock can play, and others are refused", async () => {
    const w = await world();
    for (const failure of Object.keys(FAILURES.posthog))
      await w.mocks.setFailure("posthog", failure as never);
    await w.mocks.setFailure("posthog", null);
    await expect(
      w.mocks.setFailure("posthog", "invented" as never),
    ).rejects.toThrow(/can't happen to posthog/);
  });
});
