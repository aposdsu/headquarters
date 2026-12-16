// Acceptance tests for the database-hours alert. No screen, so
// these are Vitest integration tests (PGlite). The fakes are the edges HQ
// doesn't own: Neon's project details API (below) and Gmail (fake-google.ts).
// Project modules are loaded with load() so a missing module fails only the
// test that needs it. The email has a set subject, first line, link to the
// System page and closing line; the run-out date and paid-plan cost are only
// looked for as a date and a dollar amount.
//
// The interface these tests build to:
//   server/database-hours.ts
//     checkDatabaseHours({ errors, fetch?, env? }): DailyTask
//       The daily task. Reads GET https://console.neon.tech/api/v2/projects/
//       <NEON_PROJECT_ID> with "Authorization: Bearer <NEON_API_KEY>" (both from
//       `env`, default process.env), answered as
//         { project: { compute_time_seconds, data_transfer_bytes,
//                      consumption_period_start } }
//       100 CU-hours = 360,000 CU-seconds; the month runs from
//       consumption_period_start (UTC) to the same time a calendar month later.
//       Sends (by queueing outbox work, never calling Gmail itself) one email
//       to each of: every account with is_system_admin, and the chapter setting
//       `advisorEmail` (chapter_settings row, name "advisorEmail"; skipped when
//       unset), when
//         - usage first reaches 50% of the month's hours, and again at 80%
//           (one email per level per month; a jump past both sends one), or
//         - usage is on pace to run out before the month ends (hours used so
//           far / time elapsed * month length > 100), even below 50%.
//       Levels already sent are remembered per month (in the database), so a new
//       consumption_period_start starts them again.
//       Email text carries the hours used, the date it is on pace to run out
//       and the cost of the paid plan ($0.106 per hour, as a dollar amount).
//       A Neon failure (non-2xx, network error, bad body) is passed to
//       errors.captureException once and the task RESOLVES (like the backup check), so the
//       sweep's other tasks run and QStash isn't made to repeat the sweep.
//     databaseHoursHandlers({ google?: GoogleDeps }): Handlers
//       The outbox handlers for the work the task queues, keyed by whatever
//       kind the code chose, so a test hands them to processOutbox(). They send
//       through server/email/send.ts sendEmails(), passing `google` as its deps.
//   server/jobs/handlers.ts wires both in: `handlers` includes
//   databaseHoursHandlers(...) and `dailyTasks` calls checkDatabaseHours(...).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";
import { expectAlertLayout, readMessage } from "./mail-reading.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const NEON_URL = "https://console.neon.tech/api/v2/projects/proj-test-123";
const SENDING = "notifications@example.test";
const ADMIN = "sysadmin@example.test";
const ADVISOR = "advisor@example.test";
const OTHER = "someone-else@example.test";
const CU_HOURS = (h: number) => h * 3600;
const FEB = "2027-02-01T00:00:00Z"; // 28 days
const MAR = "2027-03-01T00:00:00Z"; // 31 days

// --- the world ---------------------------------------------------------------

type Usage = { hours: number; periodStart: string; transferBytes?: number };

async function world(opts: { advisor?: string | null } = {}) {
  const clock = await load("@root/server/clock.ts");
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const mod = await load("@root/server/database-hours.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  const account = (id: string, email: string, isSystemAdmin: boolean) =>
    db
      .insert(s.accounts)
      .values({ id, name: id, email, emailVerified: true, isSystemAdmin });
  await account("a1", ADMIN, true);
  await account("a2", OTHER, false);
  await db
    .insert(s.chapterSettings)
    .values([
      { name: "sendingEmail", value: SENDING },
      { name: "contactEmail", value: "contact@example.test" },
      ...(opts.advisor === null
        ? []
        : [{ name: "advisorEmail", value: opts.advisor ?? ADVISOR }]),
    ]);

  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    NEON_API_KEY: "neon-key-abc",
    NEON_PROJECT_ID: "proj-test-123",
  };
  await tokens.saveGoogleConnection(
    db,
    {
      account: "sending",
      email: SENDING,
      refreshToken: "1//0g-refresh-token",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    env,
  );

  // Gmail: the real fake, recording each message it accepted.
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const accepted: string[] = [];
  const gmailFetch = (async (url: string, init?: RequestInit) => {
    const response = await google.fetch(url, init);
    if (url === SEND && response.ok) accepted.push(init!.body as string);
    return response;
  }) as typeof globalThis.fetch;

  // Neon: answers what the test set with usage() or failWith().
  const neonCalls: { url: string; auth: string | null }[] = [];
  let reply: () => Response | Promise<Response> = () => {
    throw new Error("the test set no Neon usage");
  };
  const neonFetch = (async (url: string, init?: RequestInit) => {
    neonCalls.push({
      url: String(url),
      auth: new Headers(init?.headers).get("authorization"),
    });
    return reply();
  }) as typeof globalThis.fetch;

  const reported: unknown[] = [];
  const errors = { captureException: (e: unknown) => void reported.push(e) };

  const task = mod.checkDatabaseHours({ errors, fetch: neonFetch, env });
  const handlers = mod.databaseHoursHandlers({
    google: { fetch: gmailFetch, sleep: async () => {}, env },
  });

  return {
    db,
    s,
    clock,
    reported,
    neonCalls,
    handlers,
    task,
    env,
    usage(u: Usage) {
      reply = () =>
        new Response(
          JSON.stringify({
            project: {
              id: "proj-test-123",
              compute_time_seconds: CU_HOURS(u.hours),
              data_transfer_bytes: u.transferBytes ?? 1_000_000,
              consumption_period_start: u.periodStart,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
    },
    failWith(r: Response | Error) {
      reply = () => {
        if (r instanceof Error) throw r;
        return r;
      };
    },
    /** The sweep at `at`: the daily task, then the outbox delivers what it queued. */
    async sweep(at: string) {
      clock.pinClock(new Date(at));
      await task({ db, qstash: null });
      await outbox.processOutbox(db, handlers);
    },
    sent: () => accepted.map(readMessage),
    sentTo: () => accepted.map((b) => readMessage(b).to).sort(),
  };
}

const BOTH = [ADMIN, ADVISOR].sort();

describe("Database-hours alert", () => {
  it("Confirm usage crossing 50% emails the system admin and the advisor once each, with the hours used, the run-out date and a dollar cost", async () => {
    const w = await world();
    // Feb 15 00:00: 14 of 28 days gone, 55 hours used. At 55/14 hours a day
    // the 100 hours run out after 25.45 days: Feb 26.
    w.usage({ hours: 55, periodStart: FEB });
    await w.sweep("2027-02-15T00:00:00Z");

    expect(w.neonCalls).toHaveLength(1);
    expect(w.neonCalls[0].url).toBe(NEON_URL);
    expect(w.neonCalls[0].auth).toBe("Bearer neon-key-abc");
    expect(w.sentTo()).toEqual(BOTH);
    for (const m of w.sent()) {
      expect(m.text).toMatch(/\b55(\.\d+)?\b/);
      expect(m.text).toMatch(/\$\s?\d/);
      expect(m.text).toMatch(/Feb(ruary)?\.?\s+26\b|\b26\s+Feb|2027-02-26/i);
    }
    expect(w.reported).toHaveLength(0);
  });

  it("Confirm the alert email has the used hours with the percent, the run-out date and cost, the Open the System page link and why they get it", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
    const w = await world();
    // Feb 15 00:00: 14 of 28 days gone, 80 hours used, so on pace to run out
    // on Feb 18.
    w.usage({ hours: 80, periodStart: FEB });
    await w.sweep("2027-02-15T00:00:00Z");

    expect(w.sent()).toHaveLength(2);
    for (const m of w.sent()) {
      expectAlertLayout(m, {
        subject: "HQ alert: database hours at 80%",
        firstLine: "Database hours: 80 of 100 hours used this month (80%).",
        systemPage: "https://hq.example.test/system",
      });
      expect(m.text).toMatch(/\$\s?\d/);
      expect(m.text).toMatch(/Feb(ruary)?\.?\s+18\b|\b18\s+Feb|2027-02-18/i);
    }
  });

  it("Confirm nobody who isn't the system admin or the advisor is emailed", async () => {
    const w = await world();
    w.usage({ hours: 55, periodStart: FEB });
    await w.sweep("2027-02-20T12:00:00Z");
    expect(w.sentTo()).not.toContain(OTHER);
  });

  it("Confirm only the system admin is emailed when no advisor email is set", async () => {
    const w = await world({ advisor: null });
    w.usage({ hours: 55, periodStart: FEB });
    await w.sweep("2027-02-20T12:00:00Z");
    expect(w.sentTo()).toEqual([ADMIN]);
  });

  it("Confirm the advisor's address comes from the chapter setting, not the code", async () => {
    const w = await world({ advisor: "someone.new@example.test" });
    w.usage({ hours: 55, periodStart: FEB });
    await w.sweep("2027-02-20T12:00:00Z");
    expect(w.sentTo()).toEqual([ADMIN, "someone.new@example.test"].sort());
  });

  it("Confirm no second email goes out while usage stays under 80% after the 50% email", async () => {
    const w = await world();
    // Feb 20 12:00 = day 19.5 of 28: 55 hours is a pace of 79, under 100.
    w.usage({ hours: 55, periodStart: FEB });
    await w.sweep("2027-02-20T12:00:00Z");
    expect(w.sent()).toHaveLength(2);

    // Next day: 60 hours, pace 82. Under 80%, not on pace to run out.
    w.usage({ hours: 60, periodStart: FEB });
    await w.sweep("2027-02-21T12:00:00Z");
    // And the same numbers again.
    await w.sweep("2027-02-21T12:00:00Z");
    expect(w.sent()).toHaveLength(2);
  });

  it("Confirm crossing 80% sends one more email to each, and not again the next day", async () => {
    const w = await world();
    w.usage({ hours: 55, periodStart: FEB });
    await w.sweep("2027-02-20T12:00:00Z");
    expect(w.sent()).toHaveLength(2);

    // Feb 25 12:00 = day 24.5: 85 hours, pace 97, under 100.
    w.usage({ hours: 85, periodStart: FEB });
    await w.sweep("2027-02-25T12:00:00Z");
    expect(w.sent()).toHaveLength(4);
    for (const m of w.sent().slice(2)) expect(m.text).toMatch(/\b85(\.\d+)?\b/);

    // Feb 26 12:00 = day 25.5: 86 hours, pace 94.
    w.usage({ hours: 86, periodStart: FEB });
    await w.sweep("2027-02-26T12:00:00Z");
    expect(w.sent()).toHaveLength(4);
  });

  it("Confirm a first sweep already past 80% sends one email to each, not one per level", async () => {
    const w = await world();
    // Feb 27 12:00 = day 26.5: 85 hours, pace 90, under 100.
    w.usage({ hours: 85, periodStart: FEB });
    await w.sweep("2027-02-27T12:00:00Z");
    expect(w.sentTo()).toEqual(BOTH);
  });

  it("Confirm being on pace to run out before the month ends sends the email even below 50%", async () => {
    const w = await world();
    // Feb 10 00:00: 9 days gone, 40 hours used. 40/9 hours a day runs out
    // after 22.5 days: Feb 23. That's 40%, under the 50% level.
    w.usage({ hours: 40, periodStart: FEB });
    await w.sweep("2027-02-10T00:00:00Z");
    expect(w.sentTo()).toEqual(BOTH);
    for (const m of w.sent()) {
      expect(m.text).toMatch(/\b40(\.\d+)?\b/);
      expect(m.text).toMatch(/\$\s?\d/);
      expect(m.text).toMatch(/Feb(ruary)?\.?\s+23\b|\b23\s+Feb|2027-02-23/i);
    }
  });

  it("Confirm below 50% and not on pace to run out sends nothing", async () => {
    const w = await world();
    // Feb 10 00:00: 20 hours in 9 days is a pace of 62.
    w.usage({ hours: 20, periodStart: FEB });
    await w.sweep("2027-02-10T00:00:00Z");
    expect(w.sent()).toHaveLength(0);
    expect(w.reported).toHaveLength(0);
  });

  it("Confirm a new month with usage under 50% sends nothing, and the levels start again", async () => {
    const w = await world();
    w.usage({ hours: 85, periodStart: FEB });
    await w.sweep("2027-02-27T12:00:00Z");
    expect(w.sent()).toHaveLength(2);

    // March 3 12:00: Neon's period has restarted and 5 hours are used.
    w.usage({ hours: 5, periodStart: MAR });
    await w.sweep("2027-03-03T12:00:00Z");
    expect(w.sent()).toHaveLength(2);

    // March 20 12:00 = day 19.5 of 31: 55 hours (pace 87). February's 50% and
    // 80% emails don't stop this month's 50% email.
    w.usage({ hours: 55, periodStart: MAR });
    await w.sweep("2027-03-20T12:00:00Z");
    expect(w.sentTo()).toEqual([...BOTH, ...BOTH].sort());
  });

  it("Confirm each kind of Neon failure is reported once and the task still resolves", async () => {
    for (const failure of [
      new Response("Bad gateway", { status: 502 }),
      new Response("Forbidden", { status: 403 }),
      new Response("not json", { status: 200 }),
      new Error("connect ETIMEDOUT"),
    ]) {
      const w = await world();
      w.clock.pinClock(new Date("2027-02-20T12:00:00Z"));
      w.failWith(failure);
      await expect(w.task({ db: w.db, qstash: null })).resolves.toBeUndefined();
      expect(w.reported).toHaveLength(1);
      expect(w.sent()).toHaveLength(0);
    }
  });

  it("Confirm the sweep still runs its other tasks and answers 200 when Neon fails", async () => {
    const w = await world();
    const { handleSweep } = await load("@root/app/api/jobs/sweep/route.ts");
    w.clock.pinClock(new Date("2027-02-20T12:00:00Z"));
    w.failWith(new Response("Bad gateway", { status: 502 }));
    const ran: string[] = [];
    const res: Response = await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: w.db,
      qstash: createFakeQstash(),
      handlers: w.handlers,
      tasks: [
        async () => void ran.push("before"),
        w.task,
        async () => void ran.push("after"),
      ],
    });
    expect(res.status).toBe(200);
    expect(ran).toEqual(["before", "after"]);
    expect(w.reported).toHaveLength(1);
  });

  it("Confirm the real daily sweep is wired to the check and its email handlers", async () => {
    const { dailyTasks, handlers } = await load(
      "@root/server/jobs/handlers.ts",
    );
    expect(dailyTasks.length).toBeGreaterThan(0);
    expect(Object.keys(handlers).length).toBeGreaterThan(0);
    const src = readFileSync(
      new URL("../../server/jobs/handlers.ts", import.meta.url),
      "utf8",
    );
    expect(src).toMatch(/checkDatabaseHours\s*\(/);
    expect(src).toMatch(/databaseHoursHandlers\s*\(/);
  });
});
