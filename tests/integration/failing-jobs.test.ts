import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { outbox } from "@/server/db/schema.ts";
import { failedJobs } from "@/server/jobs/failed-jobs.ts";
import {
  DELIVERY_MAX_ATTEMPTS,
  LeftUntil,
  processOutbox,
  queueSideEffect,
} from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

const NOW = new Date("2027-02-10T20:00:00Z");
const HOUR_MS = 60 * 60 * 1000;

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  pinClock(NOW);
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

const queue = (kind: string) =>
  queueSideEffect(t.db, { key: kind, kind, payload: {} });

it("doesn't count the waits a service asked for as failures", async () => {
  await queue("push");
  let at = NOW.getTime();
  const handlers = {
    push: async () => {
      throw new LeftUntil(new Date(at + HOUR_MS), "Later.");
    },
  };
  for (let i = 0; i <= DELIVERY_MAX_ATTEMPTS; i++) {
    await processOutbox(t.db, handlers);
    at += 2 * HOUR_MS;
    pinClock(new Date(at));
  }
  const [row] = await t.db.select().from(outbox);
  expect(row).toMatchObject({
    attempts: DELIVERY_MAX_ATTEMPTS,
    failures: 0,
    waiting: true,
  });
  expect((await failedJobs(t.db)).total).toBe(0);
});

it("keeps listing jobs that a sweep out of time gave their tries back", async () => {
  const fail = async () => {
    throw new Error("Google answered 503.");
  };
  await queue("first");
  await queue("second");
  for (let i = 0; i < DELIVERY_MAX_ATTEMPTS; i++) {
    await processOutbox(t.db, { first: fail, second: fail });
  }
  await processOutbox(
    t.db,
    {
      first: async () => {
        pinClock(new Date(NOW.getTime() + HOUR_MS));
      },
      second: fail,
    },
    { limitMs: 1000 },
  );
  const rows = await t.db.select().from(outbox);
  expect(rows.find((r) => r.kind === "second")!.attempts).toBe(0);
  expect(await failedJobs(t.db)).toMatchObject({
    total: 1,
    jobs: [{ kind: "Second", failures: DELIVERY_MAX_ATTEMPTS }],
  });
});
