import { createHash, createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineAction } from "@/server/actions/define.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, members, outbox } from "@/server/db/schema.ts";
import {
  LeftUntil,
  processOutbox,
  queueSideEffect,
  Waiting,
} from "@/server/jobs/outbox.ts";
import { getQStash } from "@/server/jobs/qstash.ts";
import {
  handleDeliver,
  handleSweep,
  jobCallsToday,
} from "@/server/jobs/routes.ts";
import { scheduleJob } from "@/server/jobs/schedule.ts";
import { createFakeQstash, qstashRequest } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";

const NOW = new Date("2027-02-10T20:00:00Z");
const ORIGIN = "https://app.example.test";
const KEYS = { current: "current-signing-key", next: "next-signing-key" };

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
beforeEach(async () => {
  t = await createTestDb();
  pinClock(NOW);
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  actor = { memberId: member.id };
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await t.close();
});

function useRealQStash() {
  vi.stubEnv("QSTASH_URL", "https://qstash.example.test");
  vi.stubEnv("QSTASH_TOKEN", "token");
  vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", KEYS.current);
  vi.stubEnv("QSTASH_NEXT_SIGNING_KEY", KEYS.next);
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
}

const queueing = (fail = false) =>
  defineAction({
    name: "test.queue",
    input: z.object({ queue: z.boolean() }),
    permission: "manage-groups-and-positions",
    run: async ({ tx, input }) => {
      if (input.queue) {
        await queueSideEffect(tx, { key: "k", kind: "email", payload: {} });
      }
      if (fail) throw new Error("boom");
    },
    audit: () => ({
      summary: "Tested",
      recordType: "test",
      recordId: "1",
      recordName: "Test",
    }),
  });

it("asks QStash for one delivery after an action that queued work commits, and not otherwise", async () => {
  useRealQStash();
  const fetch = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetch);

  await queueing()(t.db, actor, { queue: false });
  expect(fetch).not.toHaveBeenCalled();

  expect(await queueing()(t.db, actor, { queue: true })).toMatchObject({
    ok: true,
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]).toMatchObject([
    `https://qstash.example.test/v2/publish/${ORIGIN}/api/jobs/deliver`,
    { method: "POST", headers: { Authorization: "Bearer token" } },
  ]);
});

// A QStash signature: an HS256 token over the route's address and the body.
function sign(url: string, body: string, key = KEYS.current) {
  const part = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  const seconds = Math.floor(Date.now() / 1000);
  const head = `${part({ alg: "HS256", typ: "JWT" })}.${part({
    iss: "Upstash",
    sub: url,
    iat: seconds,
    nbf: seconds,
    exp: seconds + 300,
    body: createHash("sha256").update(body).digest("base64url"),
  })}`;
  return `${head}.${createHmac("sha256", key).update(head).digest("base64url")}`;
}

it("accepts QStash's real signature only for this route and this body", async () => {
  useRealQStash();
  const qstash = getQStash()!;
  const url = `${ORIGIN}/api/jobs/deliver`;
  const request = (signature: string | null, body = "{}") =>
    new Request(url, {
      method: "POST",
      headers: signature ? { "upstash-signature": signature } : {},
      body,
    });

  expect(await qstash.verify(request(sign(url, "{}")))).toBe(true);
  // After the keys are rotated, the next key still works.
  expect(await qstash.verify(request(sign(url, "{}", KEYS.next)))).toBe(true);
  expect(await qstash.verify(request(null))).toBe(false);
  expect(await qstash.verify(request(sign(url, "{}", "wrong")))).toBe(false);
  expect(
    await qstash.verify(request(sign(`${ORIGIN}/api/jobs/sweep`, "{}"))),
  ).toBe(false);
  expect(await qstash.verify(request(sign(url, "{}"), '{"x":1}'))).toBe(false);
});

it("refuses every call where QStash isn't set up", async () => {
  expect(getQStash()).toBeNull();
  const res = await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db: t.db,
    qstash: null,
    handlers: {},
  });
  expect(res.status).toBe(401);
});

it("carries out a scheduled job once its slot comes, with the job's handler", async () => {
  const qstash = createFakeQstash();
  const ran: unknown[] = [];
  const handlers = {
    reminder: async ({ payload }: { payload: unknown }) => {
      ran.push(payload);
    },
  };
  await scheduleJob(t.db, qstash, {
    key: "reminder:1",
    kind: "reminder",
    payload: { eventId: "e1" },
    timing: "reminder",
    due: new Date("2027-02-10T21:07:00Z"),
  });

  await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db: t.db,
    qstash,
    handlers,
  });
  expect(ran).toEqual([]); // not due yet

  pinClock(new Date("2027-02-10T21:00:00Z"));
  await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db: t.db,
    qstash,
    handlers,
  });
  await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db: t.db,
    qstash,
    handlers,
  });
  expect(ran).toEqual([{ eventId: "e1" }]);
});

it("leaves a row that keeps failing to the sweep, so it can't fail every delivery", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const qstash = createFakeQstash();
  await queueSideEffect(t.db, { key: "k", kind: "email", payload: {} });
  let calls = 0;
  const handlers = {
    email: async () => {
      calls++;
      throw new Error("broken");
    },
  };
  const deliver = () =>
    handleDeliver(qstashRequest("/api/jobs/deliver"), {
      db: t.db,
      qstash,
      handlers,
    });

  for (let i = 0; i < 5; i++) expect((await deliver()).status).toBe(500);
  expect((await deliver()).status).toBe(200);
  expect(calls).toBe(5);

  await handleSweep(qstashRequest("/api/jobs/sweep"), {
    db: t.db,
    qstash,
    handlers,
    tasks: [],
  });
  expect(calls).toBe(6);
});

it("skips a row another delivery is working on", async () => {
  await queueSideEffect(t.db, { key: "k", kind: "email", payload: {} });
  await t.db
    .update(outbox)
    .set({ claimedUntil: new Date(NOW.getTime() + 60_000) })
    .where(eq(outbox.key, "k"));
  let calls = 0;
  const handlers = {
    email: async () => {
      calls++;
    },
  };

  expect(await processOutbox(t.db, handlers)).toEqual({
    processed: 0,
    failed: 0,
    heldUntil: new Date(NOW.getTime() + 60_000),
  });
  // Once the hold runs out (that delivery died), the row is taken over.
  pinClock(new Date(NOW.getTime() + 61_000));
  expect(await processOutbox(t.db, handlers)).toEqual({
    processed: 1,
    failed: 0,
  });
  expect(calls).toBe(1);
});

it("asks once for a delivery after the time work was left until, for each time there is", async () => {
  const qstash = createFakeQstash();
  const hour = 60 * 60_000;
  const at = (ms: number) => new Date(NOW.getTime() + ms);
  let tries = 0;
  const handlers = {
    // Two of the three are for the same 5 minutes.
    push: async ({ payload }: { payload: unknown }) => {
      tries++;
      throw new LeftUntil(at((payload as { ms: number }).ms), "Later.");
    },
  };
  for (const ms of [hour, hour + 1000, 2 * hour])
    await queueSideEffect(t.db, {
      key: `k${ms}`,
      kind: "push",
      payload: { ms },
    });
  const deliver = async () =>
    (
      await handleDeliver(qstashRequest("/api/jobs/deliver"), {
        db: t.db,
        qstash,
        handlers,
      })
    ).status;

  expect(await deliver()).toBe(200);
  const asked = () => qstash.published.map((m) => m.delaySeconds!);
  expect(asked()).toHaveLength(2);
  for (const [i, wait] of [hour, 2 * hour].entries()) {
    expect(asked()[i]).toBeGreaterThan(wait / 1000);
    expect(asked()[i]).toBeLessThanOrEqual((wait + 5 * 60_000) / 1000);
  }

  // Deliveries meanwhile leave them alone, and ask for nothing.
  pinClock(at(hour / 2));
  expect(await deliver()).toBe(200);
  expect(tries).toBe(3);
  expect(asked()).toHaveLength(2);
});

it("counts today's calls from QStash for the System page, and not refused ones", async () => {
  const qstash = createFakeQstash();
  const deps = { db: t.db, qstash, handlers: {} };
  await handleDeliver(qstashRequest("/api/jobs/deliver"), deps);
  await handleSweep(qstashRequest("/api/jobs/sweep"), { ...deps, tasks: [] });
  await handleDeliver(qstashRequest("/api/jobs/deliver", {}, false), deps);
  expect(await jobCallsToday(t.db)).toBe(2);

  pinClock(new Date("2027-02-11T00:00:00Z")); // QStash's day starts at UTC midnight
  expect(await jobCallsToday(t.db)).toBe(0);
});

it("reports a daily task that fails with a 500 and still runs the others", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const ran: string[] = [];
  const res = await handleSweep(qstashRequest("/api/jobs/sweep"), {
    db: t.db,
    qstash: createFakeQstash(),
    handlers: {},
    tasks: [
      async () => {
        throw new Error("Neon's usage API is down");
      },
      async () => {
        ran.push("second");
      },
    ],
  });
  expect(res.status).toBe(500);
  expect(ran).toEqual(["second"]);
});

it("runs a job when QStash calls a moment before its slot, since its clock and ours differ", async () => {
  const qstash = createFakeQstash();
  const ran: unknown[] = [];
  const handlers = {
    reminder: async ({ payload }: { payload: unknown }) => {
      ran.push(payload);
    },
  };
  await scheduleJob(t.db, qstash, {
    key: "reminder:1",
    kind: "reminder",
    payload: { eventId: "e1" },
    timing: "reminder",
    due: new Date("2027-02-10T21:07:00Z"),
  });

  // The job's own call, which names it, a second early.
  expect(qstash.published[0].body).toEqual({ job: "reminder:1" });
  pinClock(new Date("2027-02-10T20:59:59Z"));
  await handleDeliver(
    qstashRequest("/api/jobs/deliver", { job: "reminder:1" }),
    {
      db: t.db,
      qstash,
      handlers,
    },
  );
  expect(ran).toEqual([{ eventId: "e1" }]);
});

it("rounds a delay up to whole seconds, so QStash never calls before the slot", async () => {
  useRealQStash();
  const fetch = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetch);
  await getQStash()!.publish({
    url: `${ORIGIN}/x`,
    body: {},
    delaySeconds: 60.2,
  });
  expect(fetch.mock.calls[0]).toMatchObject([
    expect.any(String),
    { headers: { "Upstash-Delay": "61s" } },
  ]);
});

it("never runs a deadline early for a delivery that isn't its own", async () => {
  const qstash = createFakeQstash();
  const ran: unknown[] = [];
  const handlers = {
    "hold-ends": async ({ payload }: { payload: unknown }) => {
      ran.push(payload);
    },
  };
  await scheduleJob(t.db, qstash, {
    key: "hold:1",
    kind: "hold-ends",
    payload: { holdId: "h1" },
    timing: "deadline",
    due: new Date("2027-02-10T21:00:00Z"),
  });

  // Another action's delivery, half a minute before the slot.
  pinClock(new Date("2027-02-10T20:59:30Z"));
  await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db: t.db,
    qstash,
    handlers,
  });
  expect(ran).toEqual([]);
});

it("leaves work waiting for a reconnect pending without failing the delivery", async () => {
  await queueSideEffect(t.db, { key: "w", kind: "email", payload: {} });
  const res = await handleDeliver(qstashRequest("/api/jobs/deliver"), {
    db: t.db,
    qstash: createFakeQstash(),
    handlers: {
      email: async () => {
        throw new Waiting("Reconnect the account.");
      },
    },
  });
  // 200, so QStash doesn't spend retries on work only a reconnect can free.
  expect(res.status).toBe(200);
  const [row] = await t.db.select().from(outbox);
  expect(row).toMatchObject({ attempts: 0, doneAt: null });
  expect(row.lastError).toBe("Reconnect the account.");
});
