// Acceptance tests for ticket #28: outbox, scheduled jobs and the daily sweep.
// No screen, so these are Vitest integration tests (PGlite) with a fake QStash
// (28-fake-qstash.ts) at the edge. Project modules are loaded with load() so a
// missing module fails only the test that needs it.
//
// "Now" is pinned to 2027-02-10T20:00Z (noon in the chapter's time zone,
// America/Los_Angeles, UTC-8 in February). The daily sweep runs at 6:00 am
// chapter time = 14:00Z.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createFakeQstash,
  qstashRequest,
  type Published,
} from "./28-fake-qstash.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* reported by the test itself */
  }
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-02-10T20:00:00Z");
const DELIVER = "/api/jobs/deliver";
const SWEEP = "/api/jobs/sweep";

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const t = await createTestDb();
  open.push(t);
  const qstash = createFakeQstash();
  const rows = async (table: unknown) =>
    (await t.db.select().from(table as never)) as Record<string, unknown>[];
  return { ...t, s, clock, outbox, qstash, rows };
}

/** Queue one side effect in its own committed transaction. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function queueCommitted(w: any, key: string, kind = "email") {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await w.db.transaction(async (tx: any) => {
    await w.outbox.queueSideEffect(tx, { key, kind, payload: { key } });
  });
}

describe("Rollback (criterion 1)", () => {
  it("Confirm an action whose transaction rolls back leaves no outbox row and sends nothing", async () => {
    const w = await world();
    const { defineAction } = await load("@root/server/actions/define.ts");
    const admin = (
      await w.db
        .insert((await load("@root/server/db/schema.ts")).members)
        .values({ firstName: "A", lastName: "Admin", email: "a@example.test" })
        .returning()
    )[0];
    await w.db.insert(w.s.admins).values({ memberId: admin.id });

    const sent: unknown[] = [];
    const action = defineAction({
      name: "test.queue-then-fail",
      input: z.object({}),
      permission: "manage-groups-and-positions",
      run: async ({ tx }: { tx: unknown }) => {
        await w.outbox.queueSideEffect(tx, {
          key: "email:welcome:1",
          kind: "email",
          payload: { to: "x" },
        });
        throw new Error("The action failed after queueing");
      },
      audit: () => ({
        summary: "never saved",
        recordType: "x",
        recordId: "x",
        recordName: "x",
      }),
    });

    await expect(action(w.db, { memberId: admin.id }, {})).rejects.toThrow(
      "The action failed after queueing",
    );
    expect(await w.rows(w.s.outbox)).toEqual([]);

    const res = await w.outbox.processOutbox(w.db, {
      email: async () => {
        sent.push("sent");
      },
    });
    expect(sent).toEqual([]);
    expect(res).toMatchObject({ processed: 0 });
    expect(w.qstash.published).toEqual([]);
  });

  it("Confirm queueing the same key twice leaves one row, so a side effect is queued once", async () => {
    const w = await world();
    await queueCommitted(w, "email:welcome:1");
    await queueCommitted(w, "email:welcome:1");
    expect(await w.rows(w.s.outbox)).toHaveLength(1);
  });
});

describe("Delivery route (criteria 2 and 3)", () => {
  it("Confirm a signed delivery call processes every pending row, not only the one that triggered it", async () => {
    const w = await world();
    const { handleDeliver } = await load("@root/app/api/jobs/deliver/route.ts");
    await queueCommitted(w, "email:a");
    await queueCommitted(w, "email:b");
    await queueCommitted(w, "email:c");
    const seen: string[] = [];
    const handlers = {
      email: async ({ payload }: { payload: { key: string } }) => {
        seen.push(payload.key);
      },
    };

    // The call names only one row, as QStash's message for one action would.
    const res: Response = await handleDeliver(
      qstashRequest(DELIVER, { key: "email:a" }),
      { db: w.db, qstash: w.qstash, handlers },
    );
    expect(res.status).toBe(200);
    expect(seen.sort()).toEqual(["email:a", "email:b", "email:c"]);
  });

  it("Confirm a delivery call without a valid QStash signature is refused and the outbox is untouched", async () => {
    const w = await world();
    const { handleDeliver } = await load("@root/app/api/jobs/deliver/route.ts");
    await queueCommitted(w, "email:a");
    const before = JSON.stringify(await w.rows(w.s.outbox));
    let calls = 0;
    const handlers = {
      email: async () => {
        calls++;
      },
    };

    const unsigned: Response = await handleDeliver(
      qstashRequest(DELIVER, {}, false),
      { db: w.db, qstash: w.qstash, handlers },
    );
    const forged: Response = await handleDeliver(
      new Request(`https://hq.example.test${DELIVER}`, {
        method: "POST",
        headers: { "upstash-signature": "forged" },
        body: "{}",
      }),
      { db: w.db, qstash: w.qstash, handlers },
    );
    expect(unsigned.status).toBe(401);
    expect(forged.status).toBe(401);
    expect(calls).toBe(0);
    expect(JSON.stringify(await w.rows(w.s.outbox))).toBe(before);
  });
});

describe("Retries (criterion 4)", () => {
  it("Confirm a failed side effect is tried again on retry and a step that already succeeded isn't done twice", async () => {
    const w = await world();
    const { handleDeliver } = await load("@root/app/api/jobs/deliver/route.ts");
    await queueCommitted(w, "invite:1", "invite");
    const done: string[] = [];
    let calendarFails = true;
    const handlers = {
      invite: async ({
        step,
      }: {
        step: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
      }) => {
        await step("email", async () => {
          done.push("email");
        });
        await step("calendar", async () => {
          if (calendarFails) throw new Error("Google is down");
          done.push("calendar");
        });
      },
    };
    const deps = { db: w.db, qstash: w.qstash, handlers };

    // First delivery: non-2xx, so QStash retries.
    const first: Response = await handleDeliver(qstashRequest(DELIVER), deps);
    expect(first.status).toBeGreaterThanOrEqual(500);
    expect(done).toEqual(["email"]);

    // Retry after Google is back: only the unfinished step runs.
    calendarFails = false;
    const second: Response = await handleDeliver(qstashRequest(DELIVER), deps);
    expect(second.status).toBe(200);
    expect(done).toEqual(["email", "calendar"]);

    // Everything is finished: a further call does nothing.
    const third: Response = await handleDeliver(qstashRequest(DELIVER), deps);
    expect(third.status).toBe(200);
    expect(done).toEqual(["email", "calendar"]);
  });
});

describe("Slots and scheduling (criterion 5)", () => {
  it("Confirm slot rounding sends a reminder to the slot before and a deadline to the slot after", async () => {
    const { slotFor } = await load("@root/server/jobs/slots.ts");
    const at = (hhmm: string) => new Date(`2027-02-13T${hhmm}:00Z`);
    expect(slotFor("reminder", at("09:07"))).toEqual(at("09:00"));
    expect(slotFor("deadline", at("09:07"))).toEqual(at("09:15"));
    expect(slotFor("reminder", at("09:14"))).toEqual(at("09:00"));
    expect(slotFor("deadline", at("09:16"))).toEqual(at("09:30"));
    // Already on a slot: unchanged either way.
    expect(slotFor("reminder", at("09:30"))).toEqual(at("09:30"));
    expect(slotFor("deadline", at("09:30"))).toEqual(at("09:30"));
    // Rolls over the hour and the day.
    expect(slotFor("deadline", at("09:46"))).toEqual(at("10:00"));
    expect(slotFor("deadline", new Date("2027-02-13T23:50:00Z"))).toEqual(
      new Date("2027-02-14T00:00:00Z"),
    );
  });

  it("Confirm a reminder and a deadline due in 3 days go to QStash with their slot's delay, and a job due in 10 days waits for the sweep", async () => {
    const w = await world();
    const { scheduleJob } = await load("@root/server/jobs/schedule.ts");
    const due = new Date("2027-02-13T09:07:00Z"); // 3 days away
    const slot9 =
      (new Date("2027-02-13T09:00:00Z").getTime() - NOW.getTime()) / 1000;

    await scheduleJob(w.db, w.qstash, {
      key: "reminder:1",
      kind: "reminder-email",
      payload: { n: 1 },
      timing: "reminder",
      due,
    });
    await scheduleJob(w.db, w.qstash, {
      key: "deadline:1",
      kind: "hold-ends",
      payload: { n: 1 },
      timing: "deadline",
      due,
    });
    expect(w.qstash.published).toHaveLength(2);
    expect(
      w.qstash.published
        .map((p: Published) => p.delaySeconds)
        .sort((a: number, b: number) => a - b),
    ).toEqual([slot9, slot9 + 15 * 60]);
    for (const p of w.qstash.published as Published[])
      expect(p.url).toMatch(/\/api\/jobs\/deliver$/);

    await scheduleJob(w.db, w.qstash, {
      key: "reminder:2",
      kind: "reminder-email",
      payload: { n: 2 },
      timing: "reminder",
      due: new Date("2027-02-20T20:07:00Z"), // 10 days away
    });
    expect(w.qstash.published).toHaveLength(2); // nothing new sent
    expect(await w.rows(w.s.scheduledJob)).toHaveLength(3); // all three are saved
  });
});

describe("The daily sweep (criterion 6)", () => {
  it("Confirm the sweep hands over every job due before the next sweep and no other, and not twice", async () => {
    const w = await world();
    const { scheduleJob } = await load("@root/server/jobs/schedule.ts");
    const { handleSweep } = await load("@root/app/api/jobs/sweep/route.ts");
    const job = (key: string, due: string) =>
      scheduleJob(w.db, w.qstash, {
        key,
        kind: "reminder-email",
        payload: { key },
        timing: "reminder",
        due: new Date(due),
      });

    await job("soon", "2027-02-13T09:07:00Z"); // 3 days: sent to QStash now
    await job("due-tomorrow", "2027-02-18T20:00:00Z"); // 8 days: waits
    await job("due-after", "2027-02-19T20:00:00Z"); // 9 days: waits
    expect(w.qstash.published).toHaveLength(1);
    w.qstash.published.length = 0;

    // A week later, at 6:00 am chapter time. Next sweep: 2027-02-19T14:00Z.
    w.clock.pinClock(new Date("2027-02-18T14:00:00Z"));
    const res: Response = await handleSweep(qstashRequest(SWEEP), {
      db: w.db,
      qstash: w.qstash,
      handlers: {},
      tasks: [],
    });
    expect(res.status).toBe(200);
    expect(w.qstash.published).toHaveLength(1);
    expect(w.qstash.published[0].delaySeconds).toBe(6 * 3600); // 20:00Z slot

    // Running the sweep again hands nothing over twice.
    await handleSweep(qstashRequest(SWEEP), {
      db: w.db,
      qstash: w.qstash,
      handlers: {},
      tasks: [],
    });
    expect(w.qstash.published).toHaveLength(1);
  });

  it("Confirm the sweep retries outbox rows that were stuck and runs every daily task", async () => {
    const w = await world();
    const { handleSweep } = await load("@root/app/api/jobs/sweep/route.ts");
    await queueCommitted(w, "email:stuck");
    let fails = true;
    const sent: string[] = [];
    const handlers = {
      email: async ({ payload }: { payload: { key: string } }) => {
        if (fails) throw new Error("Gmail is down");
        sent.push(payload.key);
      },
    };
    // The delivery attempt fails and QStash gave up: the row is stuck.
    await w.outbox.processOutbox(w.db, handlers);
    expect(sent).toEqual([]);

    fails = false;
    const ran: string[] = [];
    const res: Response = await handleSweep(qstashRequest(SWEEP), {
      db: w.db,
      qstash: w.qstash,
      handlers,
      tasks: [
        async () => {
          ran.push("one");
        },
        async () => {
          ran.push("two");
        },
      ],
    });
    expect(res.status).toBe(200);
    expect(sent).toEqual(["email:stuck"]);
    expect(ran.sort()).toEqual(["one", "two"]);
  });

  it("Confirm a sweep call without a valid QStash signature is refused and does nothing", async () => {
    const w = await world();
    const { handleSweep } = await load("@root/app/api/jobs/sweep/route.ts");
    let ran = 0;
    const res: Response = await handleSweep(qstashRequest(SWEEP, {}, false), {
      db: w.db,
      qstash: w.qstash,
      handlers: {},
      tasks: [
        async () => {
          ran++;
        },
      ],
    });
    expect(res.status).toBe(401);
    expect(ran).toBe(0);
  });
});
