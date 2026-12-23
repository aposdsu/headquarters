import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import type { Database } from "@/server/db/index.ts";
import { outbox, scheduledJob } from "@/server/db/schema.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import {
  deliverSoon,
  queueSideEffect,
  transactionThenDeliver,
  type Handler,
} from "@/server/jobs/outbox.ts";
import { getQStash } from "@/server/jobs/qstash.ts";
import { handleDeliver } from "@/server/jobs/routes.ts";
import { scheduleJob } from "@/server/jobs/schedule.ts";
import { stopsOf } from "@/server/stopped.ts";
import { createFakeQstash, qstashRequest } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";

// QStash as it is on a bad day: refusing, slow, unreachable, and back again.

const mocks = vi.hoisted(() => ({
  db: undefined as unknown,
  background: [] as Promise<unknown>[],
  reported: vi.fn(),
}));
vi.mock("@vercel/functions", async (original) => ({
  ...(await original<object>()),
  waitUntil: (work: Promise<unknown>) => void mocks.background.push(work),
}));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<object>()),
  getDb: () => mocks.db,
}));
vi.mock("@/server/errors.ts", async (original) => ({
  ...(await original<object>()),
  createErrorClient: () => ({ captureException: mocks.reported }),
}));

const NOW = new Date("2027-02-10T20:00:00Z");
const KIND = "qstash-down-test";

let t: Awaited<ReturnType<typeof createTestDb>>;
let db: Database;
let answer: (signal: AbortSignal) => Promise<Response>;
/** What QStash was asked for: the headers of each message. */
let asked: Record<string, string>[];
let done: string[];

const status = (code: number) => async () =>
  new Response("{}", { status: code });
const back = status(200);

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  mocks.db = db;
  mocks.background.length = 0;
  mocks.reported.mockReset();
  pinClock(NOW);
  for (const name of [
    "QSTASH_TOKEN",
    "QSTASH_CURRENT_SIGNING_KEY",
    "QSTASH_NEXT_SIGNING_KEY",
  ]) {
    vi.stubEnv(name, "made-up");
  }
  vi.stubEnv("QSTASH_URL", "https://qstash.example.test");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  vi.spyOn(console, "error").mockImplementation(() => {});
  asked = [];
  done = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      asked.push(init.headers as Record<string, string>);
      return answer(init.signal!);
    }),
  );
  handlers[KIND] = async ({ payload }) =>
    void done.push((payload as { n: string }).n);
});
afterEach(async () => {
  delete handlers[KIND];
  unpinClock();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await t.close();
});

const queue = (n: string) =>
  db.transaction((tx) =>
    queueSideEffect(tx, { key: n, kind: KIND, payload: { n } }),
  );
/** Everything the server went on with after its answer. */
const settled = async () => {
  while (mocks.background.length) await mocks.background.shift();
};
const pending = async () =>
  (await db.select().from(outbox)).filter((r) => !r.doneAt).map((r) => r.key);
const handle = (handler: Handler) => (handlers[KIND] = handler);

it.each<[string, typeof answer]>([
  ["is down", status(503)],
  ["has no messages left today", status(429)],
  ["can't be reached", () => Promise.reject(new TypeError("fetch failed"))],
  // Its own time limit is seconds long, so the test has it end at once.
  ["takes too long", (signal) => Promise.reject(signal.reason)],
])(
  "delivers here when QStash %s, and asks it for nothing more",
  async (_, how) => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(
      AbortSignal.abort(new DOMException("Too slow", "TimeoutError")),
    );
    answer = how;
    await queue("a");
    await queue("b");
    await deliverSoon();
    await settled();
    expect(done).toEqual(["a", "b"]);
    expect(await pending()).toEqual([]);
    expect(asked).toHaveLength(1);
  },
);

it("does each thing once when QStash took the message but its answer was lost", async () => {
  answer = () => Promise.reject(new TypeError("fetch failed"));
  handle(async ({ payload }) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    done.push((payload as { n: string }).n);
  });
  for (const n of ["a", "b", "c"]) await queue(n);
  await deliverSoon();
  await Promise.all([
    settled(),
    handleDeliver(qstashRequest("/api/jobs/deliver"), {
      db,
      qstash: createFakeQstash(),
      handlers,
    }),
  ]);
  expect(done.sort()).toEqual(["a", "b", "c"]);
});

it("leaves a PDF's picture to the job routes, which have the fonts for it", async () => {
  answer = status(503);
  await db.insert(outbox).values({
    key: "picture",
    kind: "shared-file-thumbnail",
    payload: {},
  });
  await deliverSoon();
  answer = back;
  await settled();
  expect(await db.select().from(outbox)).toMatchObject([
    { attempts: 0, doneAt: null },
  ]);
  expect(asked.at(-1)).toMatchObject({ "Upstash-Delay": "60s" });
});

it("leaves it to QStash when it takes the message", async () => {
  answer = back;
  await queue("a");
  await deliverSoon();
  expect(mocks.background).toEqual([]);
  expect(await pending()).toEqual(["a"]);
});

it("carries out work that work queues, and asks QStash again for what failed", async () => {
  answer = status(503);
  handle(async ({ payload, db: inDelivery }) => {
    const { n } = payload as { n: string };
    if (n === "broken") {
      answer = back;
      throw new Error("The service is down");
    }
    done.push(n);
    if (n !== "first") return;
    await inDelivery.transaction((tx) =>
      queueSideEffect(tx, { key: "next", kind: KIND, payload: { n: "next" } }),
    );
    await deliverSoon();
  });
  await queue("first");
  await deliverSoon();
  await settled();
  expect(done).toEqual(["first", "next"]);

  await queue("broken");
  await deliverSoon();
  await settled();
  expect(await pending()).toEqual(["broken"]);
  expect(asked.at(-1)).toMatchObject({ "Upstash-Delay": "60s" });
});

it("answers 500 when work asks for another delivery and QStash won't take it, so it calls again", async () => {
  answer = status(503);
  handle(async () => {
    expect(await deliverSoon()).toBe(false);
  });
  await queue("a");
  const res = await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db,
    // It takes calls for HQ, but no messages from it.
    qstash: { ...getQStash()!, verify: async () => true },
    handlers,
  });
  expect(res.status).toBe(500);
  expect(mocks.background).toEqual([]);
});

it("hears it from a transaction inside the work too, and carries out what that queued", async () => {
  answer = status(503);
  handle(async ({ payload, db: inDelivery }) => {
    const { n } = payload as { n: string };
    done.push(n);
    if (n !== "first") return;
    await transactionThenDeliver(inDelivery, (tx) =>
      queueSideEffect(tx, { key: "next", kind: KIND, payload: { n: "next" } }),
    );
  });
  await queue("first");
  // It's on this server now, but QStash still didn't take it.
  expect(await deliverSoon()).toBe(false);
  await settled();
  expect(done).toEqual(["first", "next"]);
});

it("leaves the work to the app when a command asks for a delivery, and says QStash didn't take it", async () => {
  answer = status(503);
  await queue("a");
  expect(await deliverSoon(undefined, { here: false })).toBe(false);
  expect(mocks.background).toEqual([]);
  answer = back;
  expect(await deliverSoon(undefined, { here: false })).toBe(true);
});

it("hands over a job for later once QStash is back", async () => {
  answer = status(503);
  await scheduleJob(db, getQStash(), {
    key: "later",
    kind: KIND,
    payload: { n: "later" },
    timing: "reminder",
    due: new Date("2027-02-10T23:00:00Z"),
  });
  const handedOver = async () =>
    (
      await db.select().from(scheduledJob).where(eq(scheduledJob.key, "later"))
    )[0]!.handedOverAt;
  expect(await handedOver()).toBeNull();

  // The next thing anyone does. QStash is back by the time it's delivered.
  await queue("a");
  await deliverSoon();
  answer = back;
  await settled();
  expect(done).toEqual(["a"]);
  expect(asked.at(-1)).toMatchObject({ "Upstash-Delay": "60s" });
  await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db,
    qstash: { ...getQStash()!, verify: async () => true },
    handlers,
  });
  expect(asked.at(-1)).toMatchObject({ "Upstash-Delay": "10800s" });
  expect(await handedOver()).toEqual(NOW);
});

it("reports a refused token once, and again only after QStash took one", async () => {
  const save = async (n: string) => {
    await queue(n);
    await deliverSoon();
    await settled();
  };
  answer = status(401);
  await save("a");
  await save("b");
  expect(mocks.reported).toHaveBeenCalledTimes(1);
  expect(String(mocks.reported.mock.calls[0]![0])).toContain("QSTASH_TOKEN");
  // The work still went out.
  expect(done).toEqual(["a", "b"]);
  answer = back;
  await save("c");
  answer = status(401);
  await save("d");
  expect(mocks.reported).toHaveBeenCalledTimes(2);
  // The System page says so until QStash takes the token, which a delivery
  // asks by reading.
  expect(await stopsOf(db, ["jobs"])).toMatchObject([
    { reason: "token-refused", since: NOW },
  ]);
  const tried = () =>
    handleDeliver(qstashRequest("/api/jobs/deliver"), {
      db,
      qstash: createFakeQstash(),
      handlers,
    });
  await tried();
  expect(await stopsOf(db, ["jobs"])).toHaveLength(1);
  answer = back;
  await tried();
  expect(await stopsOf(db, ["jobs"])).toEqual([]);
  // Down isn't a wrong token.
  answer = status(503);
  await save("e");
  expect(mocks.reported).toHaveBeenCalledTimes(2);
});
