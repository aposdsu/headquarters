// Acceptance tests for the list of jobs that keep failing. Jobs are made to fail
// by running the real outbox with handlers that throw, so these are Vitest
// integration tests (PGlite). Project modules are loaded with load() so a
// missing module fails only the test that needs it.
import { afterEach, describe, expect, it } from "vitest";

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
/** Failed tries after which a job is left to the daily sweep. */
const LEFT_TO_SWEEP = 5;

type Fail = () => unknown;

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const t = await createTestDb();
  open.push(t);

  // What each job's handler does next, by kind: an error to throw, or nothing.
  const next: Record<string, Fail | undefined> = {};
  const tried: string[] = [];
  const handlers: Record<string, () => Promise<void>> = {};

  let queued = 0;
  async function queue(kind: string, fail?: Fail, payload: unknown = {}) {
    // Each job is queued a second after the last, so "oldest first" has one
    // answer.
    clock.pinClock(new Date(NOW.getTime() + ++queued * 1000));
    next[kind] = fail;
    handlers[kind] = async () => {
      tried.push(kind);
      const error = next[kind]?.();
      if (error) throw error;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await t.db.transaction(async (tx: any) => {
      await outbox.queueSideEffect(tx, {
        key: `${kind}:${tried.length}:${Math.random()}`,
        kind,
        payload,
      });
    });
  }
  /** A delivery, which leaves alone what has failed too often. */
  const deliver = (times = 1) =>
    repeat(times, () =>
      outbox.processOutbox(t.db, handlers, { maxAttempts: LEFT_TO_SWEEP }),
    );
  /** The daily sweep, which tries everything that isn't done. */
  const sweep = () => outbox.processOutbox(t.db, handlers);
  const list = async () =>
    (await load("@root/server/jobs/failed-jobs.ts")).failedJobs(t.db);
  const rows = async () =>
    (await t.db.select().from(s.outbox)) as {
      kind: string;
      createdAt: Date;
      doneAt: Date | null;
      lastError: string | null;
    }[];
  return {
    ...t,
    outbox,
    handlers,
    next,
    tried,
    queue,
    deliver,
    sweep,
    list,
    rows,
  };
}

async function repeat(times: number, work: () => Promise<unknown>) {
  for (let i = 0; i < times; i++) await work();
}

const answered = (status: number) => () =>
  new Error(`Google answered ${status}.`);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const kinds = (list: any) => list.jobs.map((j: { kind: string }) => j.kind);

describe("Jobs that keep failing", () => {
  it("Confirm a job left to the daily sweep is listed with its kind, when it was queued, how often it failed and its last error", async () => {
    const w = await world();
    await w.queue("invite-email", answered(503));

    await w.deliver(LEFT_TO_SWEEP - 1);
    expect(await w.list()).toEqual({ total: 0, jobs: [] });

    await w.deliver();
    const [row] = await w.rows();
    expect(await w.list()).toEqual({
      total: 1,
      jobs: [
        {
          id: expect.any(String),
          kind: "Invite email",
          queuedAt: row.createdAt,
          failures: LEFT_TO_SWEEP,
          error: "Google answered 503.",
        },
      ],
    });
  });

  it("Confirm jobs of any kind are listed the same way, oldest first, 50 at most with all of them counted", async () => {
    const w = await world();
    await w.queue("invite-email", answered(503));
    await w.queue("erase-chat-history", () => new TypeError("fetch failed"));
    await w.deliver(LEFT_TO_SWEEP);

    const two = await w.list();
    expect(kinds(two)).toEqual(["Invite email", "Erase chat history"]);
    expect(two.jobs[1].error).toBe("TypeError: fetch failed");

    // A refusal is left to the sweep at once, after one try.
    const refusal = () => new w.outbox.UntilSweep("Google answered 403.");
    for (let i = 0; i < 48; i++) await w.queue("invite-email", answered(500));
    await w.deliver(LEFT_TO_SWEEP);
    await w.queue("print-name-tags", refusal);
    await w.deliver();

    const many = await w.list();
    expect(many.total).toBe(51);
    expect(many.jobs).toHaveLength(50);
    expect(kinds(many).slice(0, 2)).toEqual([
      "Invite email",
      "Erase chat history",
    ]);
    expect(kinds(many)).not.toContain("Print name tags");
  });

  it("Confirm the daily sweep tries a listed job again, keeping its newest error if it fails and taking it off the list once it goes through", async () => {
    const w = await world();
    await w.queue("invite-email", answered(503));
    await w.deliver(LEFT_TO_SWEEP);

    w.next["invite-email"] = answered(502);
    w.tried.length = 0;
    await w.sweep();
    expect(w.tried).toEqual(["invite-email"]);
    expect(await w.list()).toMatchObject({
      total: 1,
      jobs: [{ failures: LEFT_TO_SWEEP + 1, error: "Google answered 502." }],
    });
    expect((await w.rows())[0].lastError).toContain("Google answered 502.");

    w.next["invite-email"] = undefined;
    await w.sweep();
    expect((await w.rows())[0].doneAt).not.toBeNull();
    expect(await w.list()).toEqual({ total: 0, jobs: [] });
  });

  it("Confirm a job that's only waiting isn't listed as failed, even one that failed before", async () => {
    const w = await world();
    const google = await load("@root/server/google/client.ts");
    expect(w.outbox.MoreTomorrow, "MoreTomorrow").toBeTypeOf("function");
    const later = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
    const waits: Record<string, Fail> = {
      "wait-for-reconnect": () => new w.outbox.Waiting("Reconnect Google."),
      "wait-until-later": () => new w.outbox.LeftUntil(later, "Asked to wait."),
      "wait-for-tomorrow": () =>
        new w.outbox.MoreTomorrow("The rest go tomorrow."),
      "wait-for-calendar": () => new google.GoogleCalendarLimit(403),
      "wait-for-gmail": () => new google.GoogleDailyLimit(429),
    };

    // These fail until they're left to the sweep, and only then wait.
    for (const kind of Object.keys(waits))
      await w.queue(`failed-then-${kind}`, answered(503));
    await w.deliver(LEFT_TO_SWEEP);
    expect((await w.list()).total).toBe(Object.keys(waits).length);

    // These only ever wait.
    for (const [kind, wait] of Object.entries(waits)) {
      await w.queue(kind, wait);
      w.next[`failed-then-${kind}`] = wait;
    }
    // A refusal is no wait: it's listed at once.
    await w.queue(
      "refused-job",
      () => new w.outbox.UntilSweep("Google answered 403."),
    );
    await repeat(LEFT_TO_SWEEP + 1, w.sweep);

    const list = await w.list();
    expect(kinds(list)).toEqual(["Refused job"]);
    expect(list.total).toBe(1);
    expect(list.jobs[0].error).toBe("Google answered 403.");
    expect(list.jobs[0].failures).toBeGreaterThanOrEqual(1);
  });

  it("Confirm the list leaves out addresses, names, links, codes, quoted text and anything the job holds", async () => {
    const w = await world();
    const errors: [kind: string, message: string, private_: string[]][] = [
      [
        "address-job",
        "Google answered 400 for jane.quill@example.test",
        ["jane.quill", "example.test"],
      ],
      [
        "name-job",
        "Google answered 404. Marisol Quintero",
        ["Marisol", "Quintero"],
      ],
      [
        "link-job",
        "Google answered 410 at https://hq.example.test/reset?token=zq81secret",
        ["https://", "hq.example", "zq81secret"],
      ],
      ["code-job", "Google answered 401 ya29.A0AfH6SMBx7", ["A0AfH6SMB"]],
      [
        "quote-job",
        'Google answered 422: "Bring the cooler on Friday"',
        ["cooler", "Friday"],
      ],
    ];
    for (const [kind, message] of errors)
      await w.queue(kind, () => new Error(message), {
        to: "pat.holder@example.test",
        body: "See you at the lake house",
      });
    await w.deliver(LEFT_TO_SWEEP);

    const list = await w.list();
    expect(list.total).toBe(errors.length);
    for (const [i, [, message, parts]] of errors.entries()) {
      const error = list.jobs[i].error as string;
      expect(error, message).toContain("Google answered");
      for (const part of parts) expect(error, message).not.toContain(part);
    }
    expect(JSON.stringify(list)).not.toMatch(
      /pat\.holder|lake house|outbox\.ts|\n\s+at /,
    );
  });

  it("Confirm a job with no saved error is listed without one", async () => {
    const w = await world();
    const clock = await load("@root/server/clock.ts");
    // Deliveries that die partway save no error, and each counts as a try.
    await w.queue("endless-job");
    let started = () => {};
    w.handlers["endless-job"] = () => {
      started();
      return new Promise<void>(() => {});
    };
    for (let i = 0; i <= LEFT_TO_SWEEP; i++) {
      clock.pinClock(new Date(NOW.getTime() + (i + 1) * 60 * 60 * 1000));
      const running = new Promise<void>((resolve) => (started = resolve));
      void w.sweep();
      await running;
    }

    expect(await w.list()).toMatchObject({
      total: 1,
      jobs: [{ kind: "Endless job", error: null }],
    });
  });
});
